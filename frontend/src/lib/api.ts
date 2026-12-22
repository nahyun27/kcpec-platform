import axios, { AxiosError, type AxiosRequestConfig } from "axios";
import type {
  CourseCategory,
  CourseDetail,
  CourseListItem,
  EnrollmentStatus,
  LectureProgressUpdate,
  PaginatedCourseReviews,
  QuizDetail,
  QuizResult,
  StreamUrlResponse,
} from "@/types/course";
import type {
  BundleCreateResponse,
  DocumentResponse,
  LawyerPartnerPortalInfo,
  LawyerPartnerPublic,
  LawyerPartnerStatus,
  OrderResponse,
  PaymentMethod,
  RefundAccountInput,
  RefundCheck,
  BundleRefundCheck,
} from "@/types/order";
import type {
  AdminDetentionRow,
  DetentionApplyPayload,
  DetentionInfo,
  DetentionMineRow,
  DetentionStatus,
} from "@/types/detention";
import type {
  CounselingOrderItem,
  CounselingPurchaseResponse,
  CounselingType,
  EnrollmentWithProgress,
  SurveyDetail,
  SurveyResponse,
  SurveyStatusResponse,
} from "@/types/counseling";
import type {
  AdminLegalLetterRow,
  LegalLetterInfo,
  LegalLetterStatus,
  LegalLetterSubmitPayload,
  LegalLetterSubmission,
  LegalLetterType,
} from "@/types/legalLetter";
import type {
  AdminCourseCreate,
  AdminCoursePatch,
  AdminLectureCreate,
  AdminLectureFull,
  AdminLecturePatch,
  AdminLawyerPartnerRow,
  AdminOrderBundleSibling,
  AdminOrdersResponse,
  AdminQuizQuestion,
  AdminQuizRead,
  AdminStats,
  SalesStats,
  VisitorStats,
  AdminSurveyDetail,
  AdminSurveyRow,
  AdminOrderRow,
  AdminUser,
  AdminUserEnrollmentRow,
  AdminUsersResponse,
  CourseEnrollmentCount,
  HealthResponse,
  NoticePatch,
  PostPatch,
  AdminRefundRequestRow,
  RefundRequestStatus,
  AdSpendMonthRow,
  AdSpendUploadResult,
} from "@/types/admin";
import type {
  Faq,
  FaqCategory,
  FaqCreate,
  FaqPatch,
  NoticeCategory,
  NoticeCreate,
  NoticeDetail,
  PaginatedNotices,
  PaginatedPosts,
  PaginatedReviews,
  ReviewPromptState,
  ReviewSummary,
  PostCategory,
  PostCreate,
  PostDetail,
  PostUpdate,
} from "@/types/community";

export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000/api/v1";

// 백엔드 origin (예: http://localhost:8000) — /static/... 같은 절대경로
// 정적 자원을 프런트(:3000) 가 아닌 백엔드(:8000) 에서 받기 위함.
function _backendOrigin(): string {
  try {
    return new URL(API_BASE_URL).origin;
  } catch {
    return "http://localhost:8000";
  }
}

/**
 * 백엔드가 내려준 정적 경로(`/static/...` 등) 를 브라우저에서 바로 열 수 있는
 * 절대 URL 로 변환한다. 이미 http(s) 절대 URL 이면 그대로 반환.
 */
export function absUrl(path: string | null | undefined): string {
  if (!path) return "";
  if (/^https?:\/\//i.test(path)) return path;
  if (path.startsWith("/")) return `${_backendOrigin()}${path}`;
  return path;
}

// 실제 로그인 토큰은 httpOnly 쿠키(서버가 Set-Cookie 로 발급)로만 존재한다 —
// JS 에서는 절대 읽을 수 없어 XSS 로 토큰이 그대로 털리는 경로를 막는다.
// 아래 마커는 오직 "지금 로그인된 상태인가?" 를 화면에 표시하기 위한
// 참고용 플래그일 뿐, 이것만으로는 어떤 API 도 호출할 수 없다.
const AUTHED_MARKER_KEY = "kcpec_authed";

// 과거(localStorage 에 JWT 를 직접 저장하던 시절) 키 — 남아있으면 지운다.
const LEGACY_TOKEN_KEYS = ["kcpec_access_token", "kcpec_refresh_token", "access_token", "token", "refresh_token"];

function clearLegacyTokenKeys() {
  if (typeof window === "undefined") return;
  for (const k of LEGACY_TOKEN_KEYS) {
    window.localStorage.removeItem(k);
  }
}

export const tokenStorage = {
  getAccess(): string | null {
    if (typeof window === "undefined") return null;
    clearLegacyTokenKeys();
    return window.localStorage.getItem(AUTHED_MARKER_KEY);
  },
  set() {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(AUTHED_MARKER_KEY, "1");
    clearLegacyTokenKeys();
  },
  clear() {
    if (typeof window === "undefined") return;
    window.localStorage.removeItem(AUTHED_MARKER_KEY);
    clearLegacyTokenKeys();
  },
};

export const api = axios.create({
  baseURL: API_BASE_URL,
  headers: { "Content-Type": "application/json" },
  // 쿠키(로그인 세션)를 실어 보내고 Set-Cookie 를 받으려면 필수.
  withCredentials: true,
});

type RetryConfig = AxiosRequestConfig & { _retry?: boolean };

let refreshPromise: Promise<void> | null = null;

async function refreshAccessToken(): Promise<void> {
  await axios.post(`${API_BASE_URL}/auth/refresh`, null, { withCredentials: true });
}

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const original = error.config as RetryConfig | undefined;
    const isUnauthorized = error.response?.status === 401;
    // /auth/refresh 자체의 401은 당연히 재시도 대상이 아니고, /auth/login 의
    // 401은 "세션 만료"가 아니라 "아이디/비밀번호 불일치"이므로 재시도하면
    // 안 된다 — 재시도하면 (로그인 자체가 안 된 상태라 리프레시 쿠키도 없어)
    // 리프레시가 곧바로 실패하고, 그 리프레시 실패 메시지("유효하지 않은
    // 리프레시 토큰입니다")가 실제 로그인 실패 메시지를 덮어써 버렸다.
    const isAuthEndpoint =
      original?.url?.includes("/auth/refresh") || original?.url?.includes("/auth/login");

    if (!isUnauthorized || !original || original._retry || isAuthEndpoint) {
      return Promise.reject(error);
    }
    original._retry = true;

    try {
      refreshPromise ??= refreshAccessToken().finally(() => {
        refreshPromise = null;
      });
      await refreshPromise;
      // 갱신된 쿠키는 브라우저가 재요청에 자동으로 실어 보낸다.
      return api.request(original);
    } catch (refreshError) {
      tokenStorage.clear();
      return Promise.reject(refreshError);
    }
  },
);

export type SignupPayload = {
  username: string;
  password: string;
  email: string;
  birth_date: string; // YYYY-MM-DD
  lawyer_referral_code?: string | null;
  marketing_consent?: boolean;
};

export type LoginPayload = {
  username: string;
  password: string;
  lawyer_referral_code?: string | null;
};

export type UserResponse = {
  id: number;
  username: string;
  email: string;
  birth_date: string | null;
  social_provider: string | null;
  is_active: boolean;
  is_admin: boolean;
  is_verified: boolean;
  // null = 아직 묻지 않음(소셜 가입 직후 한 번 묻는다)
  marketing_consent: boolean | null;
  created_at: string;
};

export async function signup(payload: SignupPayload): Promise<UserResponse> {
  const { data } = await api.post<UserResponse>("/auth/signup", payload);
  tokenStorage.set();
  return data;
}

export async function login(payload: LoginPayload): Promise<UserResponse> {
  const { data } = await api.post<UserResponse>("/auth/login", payload);
  tokenStorage.set();
  return data;
}

export async function getMe(): Promise<UserResponse> {
  const { data } = await api.get<UserResponse>("/auth/me");
  return data;
}

export async function forgotPassword(email: string): Promise<{ detail: string }> {
  const { data } = await api.post<{ detail: string }>("/auth/forgot-password", { email });
  return data;
}

export async function findUsername(email: string): Promise<{ detail: string }> {
  const { data } = await api.post<{ detail: string }>("/auth/find-username", { email });
  return data;
}

export async function resetPassword(
  token: string,
  newPassword: string,
): Promise<{ detail: string }> {
  const { data } = await api.post<{ detail: string }>("/auth/reset-password", {
    token,
    new_password: newPassword,
  });
  return data;
}

export async function deleteMe(password?: string): Promise<void> {
  await api.delete("/auth/me", { data: { password: password ?? null } });
  tokenStorage.clear();
}

export type ProfileUpdatePayload = {
  email?: string;
  current_password?: string;
  new_password?: string;
  marketing_consent?: boolean;
};

export async function updateMe(payload: ProfileUpdatePayload): Promise<UserResponse> {
  const { data } = await api.patch<UserResponse>("/auth/me", payload);
  return data;
}

export function logout(): void {
  tokenStorage.clear();
  // 서버 쿠키도 지워야 한다 — fire-and-forget (실패해도 클라이언트는 이미 로그아웃 처리).
  api.post("/auth/logout").catch(() => {});
}

// ---------- courses ---------------------------------------------------------

// 맞춤 강의 찾기 「○○○명 신청」 딱지용(2026-11) — 결제 완료 고유 회원 수.
export async function getApplicantCounts(): Promise<{ law: number; counseling: number }> {
  const { data } = await api.get<{ law: number; counseling: number }>("/courses/applicant-counts");
  return data;
}

// 맞춤 강의 찾기 2단계 「○○ 신청자의 NN%가 함께 신청」(2026-11) — 기준(리뉴얼 이후,
// 메인 30명·30% 이상)을 넘는 실제 조합만 온다.
export type CoPurchaseRate = { main: string; addon: string; rate: number };
export async function getCoPurchaseRates(): Promise<CoPurchaseRate[]> {
  const { data } = await api.get<CoPurchaseRate[]>("/courses/co-purchase-rates");
  return data;
}

export async function getCourses(category?: CourseCategory): Promise<CourseListItem[]> {
  const { data } = await api.get<CourseListItem[]>("/courses", {
    params: category ? { category } : undefined,
  });
  return data;
}

// 심리상담 상품(기본 프로그램/전화 심화상담 등)은 category="심리상담" 로 별도
// 조회해야 한다 — CourseCategory 타입엔 일반 강의 6개만 있어(counseling 페이지
// 별도 노출 목적) 여기선 위 getCourses 시그니처를 그대로 못 씀.
export async function getCounselingCourses(): Promise<CourseListItem[]> {
  const { data } = await api.get<CourseListItem[]>("/courses", {
    params: { category: "심리상담" },
  });
  return data;
}

export async function getCourseDetail(courseId: number): Promise<CourseDetail> {
  const { data } = await api.get<CourseDetail>(`/courses/${courseId}`);
  return data;
}

export async function getCourseReviews(
  courseId: number,
  page = 1,
  size = 10,
): Promise<PaginatedCourseReviews> {
  const { data } = await api.get<PaginatedCourseReviews>(`/courses/${courseId}/reviews`, {
    params: { page, size },
  });
  return data;
}

export async function getCourseProgress(courseId: number): Promise<EnrollmentStatus> {
  const { data } = await api.get<EnrollmentStatus>(`/courses/${courseId}/progress`);
  return data;
}

export async function updateLectureProgress(
  lectureId: number,
  payload: LectureProgressUpdate,
): Promise<EnrollmentStatus> {
  const { data } = await api.patch<EnrollmentStatus>(
    `/lectures/${lectureId}/progress`,
    payload,
  );
  return data;
}

export async function getStreamUrl(lectureId: number): Promise<StreamUrlResponse> {
  const { data } = await api.get<StreamUrlResponse>(`/lectures/${lectureId}/stream-url`);
  return data;
}

export async function getQuiz(courseId: number): Promise<QuizDetail> {
  const { data } = await api.get<QuizDetail>(`/courses/${courseId}/quiz`);
  return data;
}

export async function submitQuiz(
  courseId: number,
  answers: Record<number, number>,
): Promise<QuizResult> {
  const { data } = await api.post<QuizResult>(`/courses/${courseId}/quiz/submit`, {
    answers,
  });
  return data;
}

// ---------- orders / documents -----------------------------------

// 강의 단건결제에서 카카오페이·네이버페이·토스페이를 보여줄지(강의 전용 상점 사용 중일 때만).
export async function getPaymentOptions(): Promise<{ easy_pay: boolean }> {
  const { data } = await api.get<{ easy_pay: boolean }>("/orders/payment-options");
  return data;
}

export async function createOrder(payload: {
  course_id: number;
  payment_method: PaymentMethod;
  amount: number;
}): Promise<OrderResponse> {
  const { data } = await api.post<OrderResponse>("/orders", payload);
  return data;
}

export async function confirmTossPayment(payload: {
  order_id: number;
  payment_key: string;
  amount: number;
}): Promise<OrderResponse> {
  const { data } = await api.post<OrderResponse>("/orders/toss/confirm", payload);
  return data;
}

export async function createOrderBundle(payload: {
  course_ids: number[];
  payment_method: PaymentMethod;
  legal_letters?: LegalLetterType[];
  lawyer_referral_code?: string | null;
}): Promise<BundleCreateResponse> {
  const { data } = await api.post<BundleCreateResponse>("/orders/bundle", payload);
  return data;
}

// 추천 코드 확인 — 유효하지 않으면 404. 전체 목록 조회는 없다(코드를
// 아는 사람만 자기 사무실 이름을 확인할 수 있게, 2026-10).
export async function verifyLawyerReferralCode(code: string): Promise<LawyerPartnerPublic> {
  const { data } = await api.get<LawyerPartnerPublic>("/orders/lawyer-partners/verify", {
    params: { code },
  });
  return data;
}

export type MyLawyerReferral = {
  referral_code: string;
  law_firm_name: string;
  lawyer_name: string;
};

// 로그인한 계정에 연결된 추천인 — 변호사 전용 링크(/r/코드)로 가입·로그인한
// 적이 있으면 결제 화면에서 코드를 다시 입력하지 않아도 이걸로 자동 채운다.
// 연결이 없으면 404 → null.
export async function getMyLawyerPartner(): Promise<MyLawyerReferral | null> {
  try {
    const { data } = await api.get<MyLawyerReferral>("/orders/lawyer-partners/mine");
    return data;
  } catch (err) {
    if (axios.isAxiosError(err) && err.response?.status === 404) return null;
    throw err;
  }
}

export async function confirmBundleTossPayment(payload: {
  bundle_id: string;
  payment_key: string;
  amount: number;
}): Promise<OrderResponse[]> {
  const { data } = await api.post<OrderResponse[]>(
    "/orders/bundle/toss/confirm",
    payload,
  );
  return data;
}

export async function getMyOrders(): Promise<OrderResponse[]> {
  const { data } = await api.get<OrderResponse[]>("/orders/my");
  return data;
}

export async function cancelMyOrder(orderId: number): Promise<OrderResponse> {
  const { data } = await api.post<OrderResponse>(`/orders/${orderId}/cancel`);
  return data;
}

export async function issueDocument(
  orderId: number,
  payload: { recipient_name: string; recipient_birth: string },
): Promise<DocumentResponse> {
  const { data } = await api.post<DocumentResponse>(
    `/orders/${orderId}/issue`,
    payload,
  );
  return data;
}

export async function getOrderDocuments(orderId: number): Promise<DocumentResponse[]> {
  const { data } = await api.get<DocumentResponse[]>(`/orders/${orderId}/documents`);
  return data;
}

export async function markDocumentDownloaded(
  orderId: number,
  documentId: number,
): Promise<void> {
  // 다운로드 버튼이 target="_blank" 로 새 탭을 열기 때문에, 탭이 열리는
  // 순간 현재 페이지 컨텍스트가 넘어가면서 일반 axios 요청이 전송되기
  // 전에 취소되는 경우가 있었다(특히 iOS Safari) — 실제로는 파일이 정상
  // 다운로드됐는데도 서버에는 기록 요청이 아예 도착하지 않아 마이페이지/
  // 관리자 페이지에 "미다운로드"로 잘못 표시됨(2026-09, nginx 접근로그
  // 대조로 확인 — PDF GET은 있는데 downloaded POST가 없었음). keepalive
  // 옵션을 쓰면 페이지가 넘어가도 브라우저가 요청 전송을 보장해준다.
  await fetch(
    `${API_BASE_URL}/orders/${orderId}/documents/${documentId}/downloaded`,
    { method: "POST", credentials: "include", keepalive: true },
  );
}

// ---------- counseling + my -------------------------------------------------

export async function getMyEnrollments(): Promise<EnrollmentWithProgress[]> {
  const { data } = await api.get<EnrollmentWithProgress[]>("/courses/my-enrollments");
  return data;
}

export async function submitSurvey(
  orderId: number,
  // personal 같은 nested object 허용 (구조화 인적사항)
  responses: Record<string, unknown>,
): Promise<SurveyResponse> {
  const { data } = await api.post<SurveyResponse>(`/orders/${orderId}/survey`, {
    responses,
  });
  return data;
}

export async function getSurveyStatus(
  orderId: number,
): Promise<SurveyStatusResponse | null> {
  // 백엔드는 설문 미제출 시 200 + null 반환 (404 아님).
  const { data } = await api.get<SurveyStatusResponse | null>(
    `/orders/${orderId}/survey`,
  );
  return data;
}

export async function getMySurvey(surveyId: number): Promise<SurveyDetail> {
  const { data } = await api.get<SurveyDetail>(`/counseling/surveys/${surveyId}`);
  return data;
}

export async function updateMySurvey(
  surveyId: number,
  responses: Record<string, unknown>,
): Promise<SurveyDetail> {
  const { data } = await api.put<SurveyDetail>(
    `/counseling/surveys/${surveyId}`,
    { responses },
  );
  return data;
}

// ---------- counseling 독립 구매 ----------------------------------------------

export async function purchaseCounseling(
  counseling_type: CounselingType,
  legal_letters: LegalLetterType[] = [],
): Promise<CounselingPurchaseResponse> {
  const { data } = await api.post<CounselingPurchaseResponse>(
    "/counseling/purchase",
    { counseling_type, legal_letters },
  );
  return data;
}

// ---------- 반성문·탄원서 ----------------------------------------------------

export async function getLegalLetterInfo(): Promise<LegalLetterInfo> {
  const { data } = await api.get<LegalLetterInfo>("/legal-letters/info");
  return data;
}

export async function getLegalLetterStatus(orderId: number): Promise<LegalLetterStatus> {
  const { data } = await api.get<LegalLetterStatus>(`/legal-letters/${orderId}`);
  return data;
}

export async function getLegalLetterSubmission(orderId: number): Promise<LegalLetterSubmission> {
  const { data } = await api.get<LegalLetterSubmission>(`/legal-letters/${orderId}/submission`);
  return data;
}

// 최종본이 발급되기 전까지 제출 내용을 고쳐 다시 낸다(초안을 새로 작성).
export async function resubmitLegalLetter(
  orderId: number,
  payload: LegalLetterSubmitPayload,
): Promise<LegalLetterStatus> {
  const { data } = await api.put<LegalLetterStatus>(`/legal-letters/${orderId}/submit`, payload);
  return data;
}

export async function submitLegalLetter(
  orderId: number,
  payload: LegalLetterSubmitPayload,
): Promise<LegalLetterStatus> {
  const { data } = await api.post<LegalLetterStatus>(
    `/legal-letters/${orderId}/submit`,
    payload,
  );
  return data;
}

// ---------- 반성문·탄원서 (관리자) --------------------------------------------

export async function getAdminLegalLetters(pendingOnly = false): Promise<AdminLegalLetterRow[]> {
  const { data } = await api.get<AdminLegalLetterRow[]>("/admin/legal-letters", {
    params: pendingOnly ? { pending_only: true } : undefined,
  });
  return data;
}

export async function regenerateAdminLegalLetter(
  id: number,
  extraInstructions: string = "",
): Promise<AdminLegalLetterRow> {
  const { data } = await api.post<AdminLegalLetterRow>(`/admin/legal-letters/${id}/regenerate`, {
    extra_instructions: extraInstructions,
  });
  return data;
}

export async function editAdminLegalLetter(
  id: number,
  content: string,
): Promise<AdminLegalLetterRow> {
  const { data } = await api.patch<AdminLegalLetterRow>(`/admin/legal-letters/${id}`, { content });
  return data;
}

export async function previewAdminLegalLetter(id: number): Promise<{ pdf_url: string }> {
  const { data } = await api.post<{ pdf_url: string }>(`/admin/legal-letters/${id}/preview`);
  return data;
}

// 서식을 채운 워드(또는 빠른 확인용 PDF) 다운로드 — 심리상담 의견서
// exportCounselingDoc 과 동일하게 blob 으로 받아 트리거. 여기서 받는 파일이
// 그대로 발급되는 게 아니라, 관리자가 필요하면 다듬은 뒤 uploadFinalLegalLetterPdf
// 로 최종 PDF 를 직접 올려야 고객에게 공개된다.
export async function exportAdminLegalLetter(
  id: number,
  format: "docx" | "pdf",
): Promise<Blob> {
  const { data } = await api.post<Blob>(
    `/admin/legal-letters/${id}/export`,
    { format },
    { responseType: "blob" },
  );
  return data;
}

export async function uploadFinalLegalLetterPdf(
  id: number,
  file: File,
): Promise<AdminLegalLetterRow> {
  const fd = new FormData();
  fd.append("file", file);
  const { data } = await api.post<AdminLegalLetterRow>(
    `/admin/legal-letters/${id}/upload-final`,
    fd,
    { headers: { "Content-Type": "multipart/form-data" } },
  );
  return data;
}

export async function getMyCounselingOrders(): Promise<CounselingOrderItem[]> {
  const { data } = await api.get<CounselingOrderItem[]>("/counseling/my-orders");
  return data;
}

// ---------- admin ----------------------------------------------------------

export async function getAdminStats(): Promise<AdminStats> {
  const { data } = await api.get<AdminStats>("/admin/stats");
  return data;
}

// ---------- 광고비(2026-11) ----------
export async function getAdminAdSpend(): Promise<AdSpendMonthRow[]> {
  const { data } = await api.get<AdSpendMonthRow[]>("/admin/ad-spend");
  return data;
}

export async function uploadAdminAdSpendReport(file: File): Promise<AdSpendUploadResult> {
  const form = new FormData();
  form.append("file", file);
  const { data } = await api.post<AdSpendUploadResult>("/admin/ad-spend/upload", form, {
    headers: { "Content-Type": "multipart/form-data" },
  });
  return data;
}

export async function setAdminAdSpendMonth(
  month: string,
  channel: string,
  cost: number,
): Promise<AdSpendMonthRow[]> {
  const { data } = await api.put<AdSpendMonthRow[]>("/admin/ad-spend/month", { month, channel, cost });
  return data;
}

export async function getAdminSalesStats(
  days: number = 30,
  courseDays?: number,
): Promise<SalesStats> {
  const { data } = await api.get<SalesStats>("/admin/statistics/sales", {
    params: { days, course_days: courseDays },
  });
  return data;
}

export async function getAdminVisitorStats(days: number = 30): Promise<VisitorStats> {
  const { data } = await api.get<VisitorStats>("/admin/statistics/visitors", {
    params: { days },
  });
  return data;
}

export async function getAdminUsers(
  page = 1,
  size = 20,
  courseId?: number,
  search?: string,
  sort?: string,
  memberType?: "withdrawn" | "legacy" | "new",
): Promise<AdminUsersResponse> {
  const { data } = await api.get<AdminUsersResponse>("/admin/users", {
    params: {
      page,
      size,
      course_id: courseId,
      search: search || undefined,
      sort,
      member_type: memberType,
    },
  });
  return data;
}

// 1:1 문의 답변 화면용 — 문의한 회원과 그 회원의 주문(상태 포함).
export async function getPostAuthorOrders(
  postId: number,
): Promise<{ user: AdminUser | null; orders: AdminOrderRow[] }> {
  const { data } = await api.get<{ user: AdminUser | null; orders: AdminOrderRow[] }>(
    `/admin/posts/${postId}/author-orders`,
  );
  return data;
}

export async function getAdminOrders(
  filter: { status?: string; page?: number; size?: number; user_id?: number } = {},
): Promise<AdminOrdersResponse> {
  const { data } = await api.get<AdminOrdersResponse>("/admin/orders", { params: filter });
  return data;
}

export async function createCourse(payload: AdminCourseCreate): Promise<CourseListItem> {
  const { data } = await api.post<CourseListItem>("/admin/courses", payload);
  return data;
}

export async function addLecture(
  courseId: number,
  payload: AdminLectureCreate,
): Promise<{ id: number; title: string }> {
  const { data } = await api.post<{ id: number; title: string }>(
    `/admin/courses/${courseId}/lectures`,
    payload,
  );
  return data;
}

export async function setQuiz(
  courseId: number,
  questions: AdminQuizQuestion[],
): Promise<{ ok: true }> {
  const { data } = await api.post<{ ok: true }>(
    `/admin/courses/${courseId}/quiz`,
    { questions },
  );
  return data;
}

export async function getAdminCourseQuiz(courseId: number): Promise<AdminQuizRead> {
  const { data } = await api.get<AdminQuizRead>(`/admin/courses/${courseId}/quiz`);
  return data;
}

export async function confirmBankOrder(orderId: number): Promise<OrderResponse> {
  // 주의: /admin/orders/bank/confirm/{id} 가 아니라 /orders/bank/confirm/{id} 다.
  // 예전엔 admin.py 에 이름이 같은 별도 엔드포인트가 하나 더 있었는데(지금은 삭제),
  // 그쪽은 _ensure_enrollment 호출이 빠져 있어서 관리자가 "입금 확인"을 눌러도
  // 결제 상태만 paid 로 바뀌고 실제 수강 등록은 되지 않는 버그가 있었다
  // (2026-09 발견·수정) — 반드시 이 경로(정상 구현)를 사용해야 함.
  const { data } = await api.post<OrderResponse>(
    `/orders/bank/confirm/${orderId}`,
  );
  return data;
}

export async function cancelAdminOrder(orderId: number): Promise<void> {
  await api.post(`/admin/orders/${orderId}/cancel`);
}

export async function getAdminRefundPreview(
  orderId: number,
): Promise<{ refund_amount: number; forfeited_discount: number }> {
  const { data } = await api.get<{ refund_amount: number; forfeited_discount: number }>(
    `/admin/orders/${orderId}/refund-preview`,
  );
  return data;
}

export async function refundAdminOrder(
  orderId: number,
  refundAccount?: RefundAccountInput,
): Promise<void> {
  await api.post(
    `/admin/orders/${orderId}/refund`,
    refundAccount ? { refund_account: refundAccount } : undefined,
  );
}

// ---------- 고객 환불 신청(2026-11) ----------
export async function getAdminBundleRefundPreview(bundleId: string): Promise<{
  items: { order_id: number; course_title: string; amount: number }[];
  total: number;
  is_virtual_account: boolean;
}> {
  const { data } = await api.get(`/admin/orders/bundle/${encodeURIComponent(bundleId)}/refund-preview`);
  return data;
}

export async function refundAdminBundle(
  bundleId: string,
  refundAccount?: RefundAccountInput,
): Promise<void> {
  await api.post(
    `/admin/orders/bundle/${encodeURIComponent(bundleId)}/refund`,
    refundAccount ? { refund_account: refundAccount } : undefined,
  );
}

export async function getBundleRefundCheck(bundleId: string): Promise<BundleRefundCheck> {
  const { data } = await api.get<BundleRefundCheck>(
    `/orders/bundle/${encodeURIComponent(bundleId)}/refund-check`,
  );
  return data;
}

export async function createBundleRefundRequest(
  bundleId: string,
  body: { reason?: string; refund_account?: RefundAccountInput },
): Promise<{ order_id: number }[]> {
  const { data } = await api.post<{ order_id: number }[]>(
    `/orders/bundle/${encodeURIComponent(bundleId)}/refund-request`,
    body,
  );
  return data;
}

export async function getRefundCheck(orderId: number): Promise<RefundCheck> {
  const { data } = await api.get<RefundCheck>(`/orders/${orderId}/refund-check`);
  return data;
}

export async function createRefundRequest(
  orderId: number,
  body: { reason?: string; refund_account?: RefundAccountInput },
): Promise<void> {
  await api.post(`/orders/${orderId}/refund-request`, body);
}

export async function cancelRefundRequest(orderId: number): Promise<void> {
  await api.post(`/orders/${orderId}/refund-request/cancel`);
}

export async function getAdminRefundRequests(
  status?: RefundRequestStatus,
): Promise<AdminRefundRequestRow[]> {
  const { data } = await api.get<AdminRefundRequestRow[]>("/admin/refund-requests", {
    params: status ? { status } : undefined,
  });
  return data;
}

export async function approveAdminRefundRequest(id: number, force = false): Promise<void> {
  await api.post(`/admin/refund-requests/${id}/approve`, { force });
}

export async function rejectAdminRefundRequest(id: number, reason: string): Promise<void> {
  await api.post(`/admin/refund-requests/${id}/reject`, { reason });
}

export async function getAdminOrderBundleSiblings(
  bundleId: string,
): Promise<AdminOrderBundleSibling[]> {
  const { data } = await api.get<AdminOrderBundleSibling[]>(
    `/admin/orders/bundle/${bundleId}`,
  );
  return data;
}

export async function getAdminSurveys(): Promise<AdminSurveyRow[]> {
  const { data } = await api.get<AdminSurveyRow[]>("/admin/surveys");
  return data;
}

export async function getAdminSurveyDetail(id: number): Promise<AdminSurveyDetail> {
  const { data } = await api.get<AdminSurveyDetail>(`/admin/surveys/${id}`);
  return data;
}

export async function uploadFinalPdf(
  surveyId: number,
  file: File,
): Promise<AdminSurveyRow> {
  const fd = new FormData();
  fd.append("file", file);
  const { data } = await api.post<AdminSurveyRow>(
    `/admin/surveys/${surveyId}/upload-final`,
    fd,
    { headers: { "Content-Type": "multipart/form-data" } },
  );
  return data;
}

// 의견서 양식 자동 채우기 + DOCX/PDF 다운로드.
// 백엔드는 FileResponse 로 바이너리 반환 — blob 으로 받아 트리거.
export async function exportCounselingDoc(
  surveyId: number,
  draftText: string,
  format: "docx" | "pdf",
): Promise<Blob> {
  const { data } = await api.post<Blob>(
    `/admin/surveys/${surveyId}/export`,
    { draft_text: draftText, format },
    { responseType: "blob" },
  );
  return data;
}

// LLM(Gemini) 으로 초안 재생성 — 추가 지시사항 옵션.
export type RegenerateDraftResponse = {
  draft_text: string;
  draft_url: string;
  is_dummy: boolean;
  is_transient_overload: boolean;
  is_content_blocked?: boolean;
  is_narrative_omitted?: boolean;
};

export async function regenerateCounselingDraft(
  surveyId: number,
  extraInstructions: string = "",
): Promise<RegenerateDraftResponse> {
  const { data } = await api.post<RegenerateDraftResponse>(
    `/admin/surveys/${surveyId}/regenerate-draft`,
    { extra_instructions: extraInstructions },
  );
  return data;
}

// 전화 심화상담(15분 x 3회) 전용 — 회차별 통화 메모 저장. 저장만 하고 초안을
// 다시 만들진 않는다 — 통화 하나 끝날 때마다 바로 메모만 남겨두고, 3회
// 다 끝난 뒤(또는 중간에) regenerateCounselingDraft 를 눌러야 반영된 초안이
// 나온다.
export async function updateSurveyCallNotes(
  surveyId: number,
  notes: {
    call_note_1: string | null;
    call_note_2: string | null;
    call_note_3: string | null;
    call_date_1: string | null;
    call_date_2: string | null;
    call_date_3: string | null;
  },
): Promise<AdminSurveyDetail> {
  const { data } = await api.patch<AdminSurveyDetail>(
    `/admin/surveys/${surveyId}/call-notes`,
    notes,
  );
  return data;
}

export async function getCourseEnrollmentCounts(): Promise<CourseEnrollmentCount[]> {
  const { data } = await api.get<CourseEnrollmentCount[]>(
    "/admin/courses/enrollment-counts",
  );
  return data;
}

export async function getAdminUser(userId: number): Promise<AdminUser> {
  const { data } = await api.get<AdminUser>(`/admin/users/${userId}`);
  return data;
}

// 고객 요청 탈퇴를 관리자가 대신 처리(본인 탈퇴와 같은 익명화). 갱신된 회원 정보를 돌려준다.
export async function withdrawAdminUser(userId: number): Promise<AdminUser> {
  const { data } = await api.post<AdminUser>(`/admin/users/${userId}/withdraw`);
  return data;
}

export async function getAdminUserEnrollments(
  userId: number,
): Promise<AdminUserEnrollmentRow[]> {
  const { data } = await api.get<AdminUserEnrollmentRow[]>(
    `/admin/users/${userId}/enrollments`,
  );
  return data;
}

// 수강기간 만료로 강의를 못 보게 된 사용자를 위한 연장(오늘부터 다시 30일).
export async function extendEnrollmentAccess(
  enrollmentId: number,
): Promise<AdminUserEnrollmentRow> {
  const { data } = await api.post<AdminUserEnrollmentRow>(
    `/admin/enrollments/${enrollmentId}/extend-access`,
  );
  return data;
}

// ---------- 어드민 강의/영상 관리 -----------------------------------------------

export async function getAdminCourses(): Promise<CourseListItem[]> {
  const { data } = await api.get<CourseListItem[]>("/admin/courses");
  return data;
}

export async function patchCourse(
  courseId: number,
  payload: AdminCoursePatch,
): Promise<CourseListItem> {
  const { data } = await api.patch<CourseListItem>(
    `/admin/courses/${courseId}`,
    payload,
  );
  return data;
}

export async function getAdminCourseLectures(
  courseId: number,
): Promise<AdminLectureFull[]> {
  const { data } = await api.get<AdminLectureFull[]>(
    `/admin/courses/${courseId}/lectures`,
  );
  return data;
}

export async function patchAdminLecture(
  lectureId: number,
  payload: AdminLecturePatch,
): Promise<AdminLectureFull> {
  const { data } = await api.patch<AdminLectureFull>(
    `/admin/lectures/${lectureId}`,
    payload,
  );
  return data;
}

export async function deleteAdminLecture(lectureId: number): Promise<void> {
  await api.delete(`/admin/lectures/${lectureId}`);
}

// 학생용 getStreamUrl 은 수강 등록이 있어야 발급된다 — 관리자가 방금 등록한
// 영상의 길이를 자동 감지할 때는 수강 중이 아닐 수 있어 별도 관리자용
// 엔드포인트를 쓴다(2026-09, 버그 감사 중 발견: video_url 을 <video src>에
// 그대로 넣으면 운영 환경(S3 키)에서는 재생이 안 돼 길이 자동 감지가 항상
// 조용히 실패하고 있었음).
export async function getAdminStreamUrl(lectureId: number): Promise<StreamUrlResponse> {
  const { data } = await api.get<StreamUrlResponse>(`/admin/lectures/${lectureId}/stream-url`);
  return data;
}

export async function getAdminOrderDocuments(orderId: number): Promise<DocumentResponse[]> {
  const { data } = await api.get<DocumentResponse[]>(
    `/admin/orders/${orderId}/documents`,
  );
  return data;
}

// 발급 후 수령인 이름·생년월일 오타 정정 — 수강생 본인은 고칠 수 없고
// 관리자만 가능. 여기서 고친 값은 다음 exportAdminCertificate 부터
// 반영되고, 이미 공개된 PDF 자체는 uploadFinalCertificate 로 따로
// 교체해야 고객에게 반영된다.
export async function correctAdminCertificate(
  documentId: number,
  payload: { recipient_name: string; recipient_birth: string },
): Promise<DocumentResponse> {
  const { data } = await api.patch<DocumentResponse>(
    `/admin/certificates/${documentId}`,
    payload,
  );
  return data;
}

// 수료증은 반성문·탄원서와 달리 원본이 워드가 아니라 과정별 전용 PPTX
// 템플릿이라, 여기서 받는 파일은 파워포인트(.pptx)다. 그대로 발급되는 게
// 아니라, 관리자가 필요하면 다듬은 뒤 uploadFinalCertificate 로 최종 PDF를
// 직접 올려야 고객에게 공개된다.
export async function exportAdminCertificate(
  documentId: number,
  target: "certificate" | "pledge",
): Promise<Blob> {
  const { data } = await api.post<Blob>(
    `/admin/certificates/${documentId}/export`,
    { target },
    { responseType: "blob" },
  );
  return data;
}

export async function uploadFinalCertificate(
  documentId: number,
  target: "certificate" | "pledge",
  file: File,
): Promise<DocumentResponse> {
  const fd = new FormData();
  fd.append("target", target);
  fd.append("file", file);
  const { data } = await api.post<DocumentResponse>(
    `/admin/certificates/${documentId}/upload-final`,
    fd,
    { headers: { "Content-Type": "multipart/form-data" } },
  );
  return data;
}

export async function patchAdminNotice(
  noticeId: number,
  payload: NoticePatch,
): Promise<NoticeDetail> {
  const { data } = await api.patch<NoticeDetail>(
    `/admin/notices/${noticeId}`,
    payload,
  );
  return data;
}

export async function deleteAdminNotice(noticeId: number): Promise<void> {
  await api.delete(`/admin/notices/${noticeId}`);
}

export async function patchAdminPost(
  postId: number,
  payload: PostPatch,
): Promise<PostDetail> {
  const { data } = await api.patch<PostDetail>(`/admin/posts/${postId}`, payload);
  return data;
}

export async function deleteAdminPost(postId: number): Promise<void> {
  await api.delete(`/admin/posts/${postId}`);
}

export async function aiDraftAdminPostReply(
  postId: number,
): Promise<{ draft: string; todo: string; notes: string }> {
  const { data } = await api.post<{ draft: string; todo: string; notes: string }>(
    `/admin/posts/${postId}/ai-draft`,
    undefined,
    { timeout: 90_000 },
  );
  return data;
}

export async function patchAdminPostReply(
  postId: number,
  reply: string,
): Promise<PostDetail> {
  const { data } = await api.patch<PostDetail>(
    `/admin/posts/${postId}/reply`,
    { reply },
  );
  return data;
}

// ---------- community ------------------------------------------------------

export async function getNotices(
  category?: NoticeCategory,
  page = 1,
  size = 20,
): Promise<PaginatedNotices> {
  const { data } = await api.get<PaginatedNotices>("/notices", {
    params: { category, page, size },
  });
  return data;
}

export async function getNotice(
  id: number,
  options?: { countView?: boolean },
): Promise<NoticeDetail> {
  const { data } = await api.get<NoticeDetail>(`/notices/${id}`, {
    params: { count_view: options?.countView ?? true },
  });
  return data;
}

export async function createNotice(payload: NoticeCreate): Promise<NoticeDetail> {
  const { data } = await api.post<NoticeDetail>("/notices", payload);
  return data;
}

export async function uploadNoticeAttachment(
  file: File,
): Promise<{ file_url: string; file_name: string }> {
  const form = new FormData();
  form.append("file", file);
  const { data } = await api.post<{ file_url: string; file_name: string }>(
    "/admin/notices/upload-attachment",
    form,
    { headers: { "Content-Type": "multipart/form-data" } },
  );
  return data;
}

export async function getReviewSummary(): Promise<ReviewSummary> {
  const { data } = await api.get<ReviewSummary>("/reviews/summary");
  return data;
}

export async function getReviews(params: {
  category?: string | null;
  course_id?: number | null;
  page?: number;
  size?: number;
}): Promise<PaginatedReviews> {
  const { data } = await api.get<PaginatedReviews>("/reviews", {
    params: {
      category: params.category || undefined,
      course_id: params.course_id ?? undefined,
      page: params.page ?? 1,
      size: params.size ?? 10,
    },
  });
  return data;
}

export async function getReviewPrompt(orderId: number): Promise<ReviewPromptState> {
  const { data } = await api.get<ReviewPromptState>("/reviews/prompt", {
    params: { order_id: orderId },
  });
  return data;
}

export async function dismissReviewPrompt(): Promise<void> {
  await api.post("/reviews/prompt/dismiss");
}

export async function getPosts(
  category?: PostCategory,
  page = 1,
  size = 20,
): Promise<PaginatedPosts> {
  const { data } = await api.get<PaginatedPosts>("/posts", {
    params: { category, page, size },
  });
  return data;
}

// ---------- faq --------------------------------------------------------------

export async function getFaqs(category?: FaqCategory): Promise<Faq[]> {
  const { data } = await api.get<Faq[]>("/faq", { params: { category } });
  return data;
}

export async function getAdminFaqs(): Promise<Faq[]> {
  const { data } = await api.get<Faq[]>("/admin/faq");
  return data;
}

export async function getSystemHealth(): Promise<HealthResponse> {
  const { data } = await api.get<HealthResponse>("/admin/health");
  return data;
}

export async function createFaq(payload: FaqCreate): Promise<Faq> {
  const { data } = await api.post<Faq>("/admin/faq", payload);
  return data;
}

export async function patchFaq(faqId: number, payload: FaqPatch): Promise<Faq> {
  const { data } = await api.patch<Faq>(`/admin/faq/${faqId}`, payload);
  return data;
}

export async function deleteFaq(faqId: number): Promise<void> {
  await api.delete(`/admin/faq/${faqId}`);
}

export async function getAdminLawyerPartners(): Promise<AdminLawyerPartnerRow[]> {
  const { data } = await api.get<AdminLawyerPartnerRow[]>("/admin/lawyer-partners");
  return data;
}

export async function createLawyerPartner(payload: {
  law_firm_name: string;
  lawyer_name: string;
  email: string;
  phone?: string | null;
}): Promise<AdminLawyerPartnerRow> {
  const { data } = await api.post<AdminLawyerPartnerRow>("/admin/lawyer-partners", payload);
  return data;
}

export async function patchLawyerPartner(
  partnerId: number,
  payload: {
    law_firm_name?: string;
    lawyer_name?: string;
    email?: string | null;
    phone?: string | null;
    status?: LawyerPartnerStatus;
  },
): Promise<AdminLawyerPartnerRow> {
  const { data } = await api.patch<AdminLawyerPartnerRow>(
    `/admin/lawyer-partners/${partnerId}`,
    payload,
  );
  return data;
}

export async function deleteLawyerPartner(partnerId: number): Promise<void> {
  await api.delete(`/admin/lawyer-partners/${partnerId}`);
}

export async function approveLawyerPartner(partnerId: number): Promise<AdminLawyerPartnerRow> {
  const { data } = await api.post<AdminLawyerPartnerRow>(
    `/admin/lawyer-partners/${partnerId}/approve`,
  );
  return data;
}

export async function rejectLawyerPartner(partnerId: number): Promise<AdminLawyerPartnerRow> {
  const { data } = await api.post<AdminLawyerPartnerRow>(
    `/admin/lawyer-partners/${partnerId}/reject`,
  );
  return data;
}

export async function sendLawyerPartnerPortalEmail(partnerId: number): Promise<void> {
  await api.post(`/admin/lawyer-partners/${partnerId}/send-portal-email`);
}

// 코드 유출이 의심될 때 쓰는 재발급 — 기존 코드는 즉시 무효화되고, 새 코드는
// 관리자가 직접 변호사에게 다시 전달해야 한다(이메일 자동 발송 없음).
export async function regenerateLawyerPartnerCode(
  partnerId: number,
): Promise<AdminLawyerPartnerRow> {
  const { data } = await api.post<AdminLawyerPartnerRow>(
    `/admin/lawyer-partners/${partnerId}/regenerate-code`,
  );
  return data;
}

export async function applyLawyerPartner(payload: {
  law_firm_name: string;
  lawyer_name: string;
  email: string;
  phone: string;
}): Promise<void> {
  await api.post("/orders/lawyer-partners/apply", payload);
}

export async function getLawyerPartnerPortal(token: string): Promise<LawyerPartnerPortalInfo> {
  const { data } = await api.get<LawyerPartnerPortalInfo>(
    `/orders/lawyer-partners/portal/${token}`,
  );
  return data;
}

// 추천 코드가 담긴 /sentencing 링크를 인코딩한 QR PNG — 이미지 응답이라
// <img src> 로 바로 쓴다(axios json 호출 아님).
export function lawyerPartnerPortalQrUrl(token: string): string {
  return `${API_BASE_URL}/orders/lawyer-partners/portal/${token}/qr`;
}

export async function getPost(
  id: number,
  options?: { countView?: boolean },
): Promise<PostDetail> {
  const { data } = await api.get<PostDetail>(`/posts/${id}`, {
    params: { count_view: options?.countView ?? true },
  });
  return data;
}

// 1:1 문의 첨부 사진(2026-12). 사진은 로그인한 작성자·관리자만 받을 수 있어
// <img src> 로 직접 못 걸고, 인증된 요청으로 받아 blob 주소로 보여준다.
export async function listPostImages(postId: number): Promise<{ id: number }[]> {
  const { data } = await api.get<{ id: number }[]>(`/posts/${postId}/images`);
  return data;
}

export async function uploadPostImage(postId: number, file: File): Promise<{ id: number }> {
  const form = new FormData();
  form.append("file", file);
  const { data } = await api.post<{ id: number }>(`/posts/${postId}/images`, form, {
    headers: { "Content-Type": "multipart/form-data" },
  });
  return data;
}

export async function deletePostImage(postId: number, imageId: number): Promise<void> {
  await api.delete(`/posts/${postId}/images/${imageId}`);
}

export async function fetchPostImageUrl(postId: number, imageId: number): Promise<string> {
  const { data } = await api.get<Blob>(`/posts/${postId}/images/${imageId}`, { responseType: "blob" });
  return URL.createObjectURL(data);
}

export async function createPost(payload: PostCreate): Promise<PostDetail> {
  const { data } = await api.post<PostDetail>("/posts", payload);
  return data;
}

export async function updatePost(
  id: number,
  payload: PostUpdate,
): Promise<PostDetail> {
  const { data } = await api.patch<PostDetail>(`/posts/${id}`, payload);
  return data;
}

// ---------- 구속수용자 교육 -------------------------------------------------

export async function getDetentionInfo(): Promise<DetentionInfo> {
  const { data } = await api.get<DetentionInfo>("/detention/info");
  return data;
}

export async function applyDetention(
  payload: DetentionApplyPayload,
): Promise<BundleCreateResponse> {
  const { data } = await api.post<BundleCreateResponse>("/detention/apply", payload);
  return data;
}

export async function getMyDetention(): Promise<DetentionMineRow[]> {
  const { data } = await api.get<DetentionMineRow[]>("/detention/my");
  return data;
}

export async function confirmDetentionLearning(id: number): Promise<DetentionMineRow> {
  const { data } = await api.post<DetentionMineRow>(`/detention/${id}/confirm-learning`);
  return data;
}

export async function getAdminDetentionList(): Promise<AdminDetentionRow[]> {
  const { data } = await api.get<AdminDetentionRow[]>("/admin/detention");
  return data;
}

export async function patchAdminDetention(
  id: number,
  payload: { status?: DetentionStatus; tracking_number?: string | null; admin_memo?: string | null },
): Promise<AdminDetentionRow> {
  const { data } = await api.patch<AdminDetentionRow>(`/admin/detention/${id}`, payload);
  return data;
}

// 보호자 대신 관리자가 학습 완료 확인(7일 대기 생략) — 급하게 수료증이 필요할 때.
export async function adminConfirmDetentionLearning(id: number): Promise<AdminDetentionRow> {
  const { data } = await api.post<AdminDetentionRow>(`/admin/detention/${id}/confirm-learning`);
  return data;
}

// 수료증 PDF 변환이 과정당 수~십수 초 걸려 타임아웃을 넉넉히 둔다.
export async function issueDetentionCertificate(
  id: number,
  orderId: number,
): Promise<AdminDetentionRow> {
  const { data } = await api.post<AdminDetentionRow>(
    `/admin/detention/${id}/orders/${orderId}/issue`,
    null,
    { timeout: 120_000 },
  );
  return data;
}

export async function sendDetentionCertificates(id: number): Promise<{ emailed: boolean }> {
  const { data } = await api.post<{ emailed: boolean }>(`/admin/detention/${id}/send-certificates`);
  return data;
}
