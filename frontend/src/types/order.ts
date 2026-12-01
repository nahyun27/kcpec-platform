export type PaymentMethod =
  | "card"
  | "kakaopay"
  | "naverpay"
  | "tosspay"
  | "payco"
  | "lpay"
  | "ssgpay"
  | "samsungpay"
  | "mobile_phone"
  | "transfer"
  | "bank_transfer"
  // 직접 무통장입금 — 회사 통장으로 입금, 관리자가 입금 확인(2026-12).
  | "deposit";

export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  card: "신용/체크카드",
  kakaopay: "카카오페이",
  naverpay: "네이버페이",
  tosspay: "토스페이",
  payco: "페이코",
  lpay: "엘페이",
  ssgpay: "SSG페이",
  samsungpay: "삼성페이",
  mobile_phone: "휴대폰 결제",
  transfer: "실시간 계좌이체",
  bank_transfer: "가상계좌",
  deposit: "무통장입금",
};

// 직접 무통장입금 계좌(/orders/payment-options). null 이면 무통장입금 버튼을 숨긴다.
export type DepositAccount = {
  bank: string;
  account_number: string;
  holder: string;
  due_days: number;
};

export type OrderStatus = "pending" | "paid" | "cancelled" | "refunded";
export type OrderType = "course" | "counseling";

export type OrderResponse = {
  id: number;
  course_id: number;
  order_type: OrderType;
  status: OrderStatus;
  amount: number;
  payment_method: PaymentMethod;
  created_at: string;
  paid_at: string | null;
  // 카드 헤더 표시용 — /orders/my 응답에서만 채워짐.
  course_title?: string | null;
  // 맞춤강의찾기 묶음결제로 같이 생성된 주문끼리 공유하는 값.
  bundle_id?: string | null;
  // 구속수용자 교육(우편 자료) 수용자용 주문 — 온라인 수강 대상이 아님.
  detention_inmate?: boolean;
  // 무통장입금(토스 가상계좌) 발급 정보 — 입금 대기 중일 때만 값이 있음.
  va_account_number?: string | null;
  va_bank_code?: string | null;
  va_customer_name?: string | null;
  va_due_date?: string | null;
  // 직접 무통장입금 — 입금자명·입금 기한.
  depositor_name?: string | null;
  deposit_due_at?: string | null;
  // 결제 시 쓸 토스 클라이언트 키(강의 전용 상점). null 이면 기본 키.
  toss_client_key?: string | null;
  // 고객 환불 신청(2026-11)
  refund_eligible?: boolean;
  refund_request_status?: "pending" | "approved" | "rejected" | "cancelled" | null;
  refund_reject_reason?: string | null;
};

export type RefundAccountInput = {
  bank_code: string;
  account_number: string;
  holder_name: string;
};

export type RefundCheck = {
  eligible: boolean;
  reason: string | null;
  refund_amount: number;
  forfeited_discount: number;
  needs_account: boolean;
  banks: Record<string, string>;
};

// 묶음 전체 환불 신청(2026-11) — 신청 가능한 항목과 빠지는 항목.
export type BundleRefundCheck = {
  items: { order_id: number; course_title: string; amount: number }[];
  excluded: { course_title: string; reason: string }[];
  total: number;
  forfeited_discount: number;
  needs_account: boolean;
  banks: Record<string, string>;
};

export type BundleItem = {
  order_id: number;
  course_id: number;
  course_title: string;
  amount: number;
};

export type BundleCreateResponse = {
  bundle_id: string;
  subtotal: number;
  discount: number;
  lawyer_discount: number;
  total: number;
  payment_method: PaymentMethod;
  items: BundleItem[];
  // 결제 시 쓸 토스 클라이언트 키(강의 전용 상점). null 이면 기본 키.
  toss_client_key?: string | null;
};

// 추천 코드 확인(검증) 응답용 — 코드를 정확히 아는 사람에게만 보여주는
// 최소 정보. 전체 목록 조회는 없다(2026-10, 목록 노출로 아무나 할인받을
// 수 있던 허점 수정).
export type LawyerPartnerPublic = {
  id: number;
  law_firm_name: string;
  lawyer_name: string;
};

export type LawyerPartnerStatus = "pending" | "active" | "inactive" | "rejected";

// 변호사 전용 "마이페이지"(portal_token 으로만 조회) 응답.
export type LawyerPartnerPortalInfo = {
  law_firm_name: string;
  lawyer_name: string;
  referral_code: string;
  status: LawyerPartnerStatus;
  referral_order_count: number;
};

export type IssuedDocumentType = "certificate" | "guide" | "cbt" | "counseling";
export type IssuedDocumentStatus = "pending" | "ready" | "revoked";

export type DocumentResponse = {
  id: number;
  document_type: IssuedDocumentType;
  issue_number: string;
  status: IssuedDocumentStatus;
  pdf_url: string | null;
  pledge_pdf_url: string | null;
  recipient_name: string;
  recipient_birth: string;
  issued_at: string | null;
  downloaded_at: string | null;
};
