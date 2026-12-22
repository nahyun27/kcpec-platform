"use client";

import { useReviewPrompt } from "@/components/reviews/ReviewPrompt";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { isAxiosError } from "axios";
import {
  absUrl,
  cancelMyOrder,
  createPost,
  deleteMe,
  getMe,
  getMyCounselingOrders,
  getMyEnrollments,
  getMyDetention,
  getMyOrders,
  getMySurvey,
  getOrderDocuments,
  getPosts,
  getLegalLetterStatus,
  getSurveyStatus,
  markDocumentDownloaded,
  tokenStorage,
  updateMe,
  updatePost,
  uploadPostImage,
  type UserResponse,
} from "@/lib/api";
import type { PostListItem } from "@/types/community";
import { LEGAL_LETTER_LABEL, legalLetterTypeFromCourseTitle } from "@/types/legalLetter";
import { ReviewWriteForm } from "@/components/features/ReviewWriteForm";
import type {
  CounselingOrderItem,
  CounselingStatus,
  EnrollmentWithProgress,
  SurveyDetail,
  SurveyStatusResponse,
} from "@/types/counseling";
import {
  COUNSELING_PROGRAM_LABEL,
  COUNSELING_STATUS_LABEL,
  counselingDisplayTitle,
} from "@/types/counseling";
import {
  PAYMENT_METHOD_LABEL,
  type DocumentResponse,
  type OrderResponse,
} from "@/types/order";
import { BookOpen, Clock, CreditCard, Download, FileSignature, FileText, Phone, User, ChevronRight, PlayCircle, Loader2, MessageSquare, Edit3, AlertCircle, Star } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { MAX_POST_IMAGES, PostImageGallery, PostImagePicker } from "@/components/features/PostImages";
import { CourseThumbnail } from "@/components/CourseThumbnail";
import { useDialog } from "@/components/ui/DialogProvider";
import { VirtualAccountNotice } from "@/components/features/VirtualAccountNotice";
import { DetentionCertificates } from "@/components/features/DetentionCertificates";
import { BundleRefundControl, RefundRequestControl } from "@/components/features/RefundRequestControl";
import { buildOverview, COUNSELING_BONUS_MATERIALS, DocumentsTab, OverviewStrip } from "./_documents";
import type { LegalLetterStatus } from "@/types/legalLetter";
import type { DetentionMineRow } from "@/types/detention";

type OrderWithExtras = OrderResponse & {
  documents: DocumentResponse[];
  survey?: SurveyStatusResponse | null;
};


// 설문 상태 라벨 — "검토 중"(관리자에게 전달돼 대기 중) 상태에만 이모지
// 대신 시계 아이콘을 붙여준다.
function CounselingStatusText({ status }: { status: CounselingStatus }) {
  return (
    <span className="inline-flex items-center gap-1">
      {COUNSELING_STATUS_LABEL[status]}
      {status === "sent_to_staff" ? <Clock className="h-3.5 w-3.5" /> : null}
    </span>
  );
}

type TabKey = "courses" | "documents" | "counseling" | "orders" | "inquiry";

// short: 모바일에서 탭 5개가 한 줄에 다 보이도록 쓰는 짧은 이름(2026-11).
const TABS: { key: TabKey; label: string; short: string; icon: React.ReactNode }[] = [
  { key: "courses", label: "내 강의실", short: "강의실", icon: <BookOpen className="h-4 w-4" /> },
  { key: "documents", label: "내 서류", short: "내 서류", icon: <Download className="h-4 w-4" /> },
  { key: "counseling", label: "심리상담", short: "심리상담", icon: <FileText className="h-4 w-4" /> },
  { key: "orders", label: "결제 내역", short: "결제", icon: <CreditCard className="h-4 w-4" /> },
  { key: "inquiry", label: "1:1 문의", short: "문의", icon: <MessageSquare className="h-4 w-4" /> },
];

function isTabKey(s: string | null): s is TabKey {
  return TABS.some((t) => t.key === s);
}

export default function MyPageClient() {
  const dialog = useDialog();
  const router = useRouter();
  const search = useSearchParams();
  // 탭 전환을 URL(useSearchParams) 에 반응형으로 의존시켰더니 라우터 상태에
  // 따라 클릭해도 탭이 안 바뀌는 문제가 있었다 — 실제 렌더링에 쓰는 값은
  // 로컬 state 로 분리해 클릭이 항상 즉시 반영되도록 하고, URL 은 공유용
  // best-effort 로만 맞춰준다(뒤로가기 등에서 완벽히 동기화되진 않음).
  const [detentionBundles, setDetentionBundles] = useState<Set<string>>(new Set());
  const [detentionRows, setDetentionRows] = useState<DetentionMineRow[]>([]);
  useEffect(() => {
    if (!tokenStorage.getAccess()) return;
    getMyDetention()
      .then((rows) => {
        setDetentionBundles(new Set(rows.map((r) => r.bundle_id)));
        setDetentionRows(rows);
      })
      .catch(() => {});
  }, []);
  const [tab, setTabState] = useState<TabKey>(() => {
    const initial = search.get("tab");
    return isTabKey(initial) ? initial : "courses";
  });
  function setTab(next: TabKey) {
    setTabState(next);
    const params = new URLSearchParams(search.toString());
    params.set("tab", next);
    router.replace(`/mypage?${params.toString()}`, { scroll: false });
  }
  const [me, setMe] = useState<UserResponse | null>(null);
  const [enrollments, setEnrollments] = useState<EnrollmentWithProgress[]>([]);
  // 만료된 수강은 목록 맨 아래로 — 그 외 순서는 유지 (stable sort).
  // 심리상담은 결제 시 다른 강의와 동일하게 enrollment 가 생성되지만
  // (진도 추적용 lecture 가 없는 상담 "상품"이라) 여기 강의실 목록에
  // 뜨면 진도율 0%/이어보기 같은 의미 없는 UI가 나온다 — 제외하고
  // "전문가 심리상담" 탭에서만 상태를 보여준다.
  const sortedEnrollments = useMemo(
    () =>
      [...enrollments]
        .filter((e) => e.category !== "심리상담")
        .sort((a, b) => {
          const aExpired = expiryBadge(a.expires_at)?.label === "수강기간 만료";
          const bExpired = expiryBadge(b.expires_at)?.label === "수강기간 만료";
          return aExpired === bExpired ? 0 : aExpired ? 1 : -1;
        }),
    [enrollments],
  );
  const [orders, setOrders] = useState<OrderWithExtras[]>([]);
  // 무통장입금 중 실제로 계좌가 발급된(입금을 실제로 기다리는) 것만 노출하고,
  // 카드/카카오페이/네이버페이로 결제 시도했다가 중단·실패한 주문이나,
  // 무통장입금이어도 토스 결제창만 열었다 닫아 계좌 발급 전에 중단된 주문은
  // 목록에서 숨긴다 — 결제 시도할 때마다 빈 "대기중" 카드가 계속 쌓이는 걸
  // 막기 위함(2026-09, 실사용 중 발견). 재시도 자체는 코스 상세 페이지에서
  // 바로 다시 결제하면 되므로(중복 방지 가드가 실제 계좌 발급 여부만 봄)
  // 여기서 숨겨도 재시도가 막히지 않는다.
  const visibleOrders = useMemo(
    () =>
      orders.filter(
        (o) =>
          o.status !== "pending" ||
          (o.payment_method === "bank_transfer" && Boolean(o.va_account_number)),
      ),
    [orders],
  );
  // 맞춤강의찾기 묶음결제로 같이 생성된 주문(같은 bundle_id)은 주문번호/
  // 날짜만 다를 뿐 사실상 하나의 결제라, 카드 하나로 묶어서 보여준다.
  type OrderDisplayGroup =
    | { kind: "solo"; order: OrderWithExtras }
    | { kind: "bundle"; bundleId: string; orders: OrderWithExtras[] };
  const orderGroups = useMemo<OrderDisplayGroup[]>(() => {
    const seen = new Set<string>();
    const groups: OrderDisplayGroup[] = [];
    for (const o of visibleOrders) {
      if (o.bundle_id) {
        if (seen.has(o.bundle_id)) continue;
        seen.add(o.bundle_id);
        const siblings = visibleOrders.filter((x) => x.bundle_id === o.bundle_id);
        if (siblings.length > 1) {
          groups.push({ kind: "bundle", bundleId: o.bundle_id, orders: siblings });
          continue;
        }
      }
      groups.push({ kind: "solo", order: o });
    }
    return groups;
  }, [visibleOrders]);
  // 전부 취소·환불된 결제는 아래 "취소·환불 내역"으로 접는다(2026-11).
  const isClosedGroup = (g: OrderDisplayGroup) =>
    (g.kind === "solo" ? [g.order] : g.orders).every(
      (o) => o.status === "cancelled" || o.status === "refunded",
    );
  const closedGroups = orderGroups.filter(isClosedGroup);
  const [counselingOrders, setCounselingOrders] = useState<CounselingOrderItem[]>([]);
  const [legalLetters, setLegalLetters] = useState<LegalLetterStatus[]>([]);
  const [unansweredInquiries, setUnansweredInquiries] = useState(0);
  const overview = useMemo(
    () => buildOverview({ orders, enrollments, counselingOrders, detentionRows, legalLetters }),
    [orders, enrollments, counselingOrders, detentionRows, legalLetters],
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [answersSurveyId, setAnswersSurveyId] = useState<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  async function handleCancelOrder(orderId: number) {
    if (
      !(await dialog.confirm(
        "이 주문을 취소하시겠습니까? 같은 묶음으로 함께 결제하신 다른 강의가 있다면 함께 취소됩니다.",
      ))
    ) {
      return;
    }
    try {
      await cancelMyOrder(orderId);
      const refreshed = await getMyOrders();
      setOrders((prev) =>
        refreshed
          .filter((o) => o.order_type !== "counseling")
          .map((o) => {
            const existing = prev.find((p) => p.id === o.id);
            // 이미 결제완료였던 주문은 documents/survey 를 다시 불러올 필요 없이
            // 갖고 있던 값을 유지 — 취소는 pending 상태에서만 가능하므로
            // 여기서 실제로 갈아끼워지는 건 방금 취소된 주문들뿐이다.
            return existing && existing.status === "paid"
              ? { ...existing, ...o }
              : { ...o, documents: [], survey: null };
          }),
      );
      setToast("주문이 취소되었습니다.");
    } catch {
      setToast("취소에 실패했습니다. 잠시 후 다시 시도해 주세요.");
    }
  }

  // 무통장입금(가상계좌) 선택 후 토스 결제창을 끝까지 진행하지 않고 나가면,
  // 계좌가 아예 발급되지 않은 채로 주문만 PENDING 으로 남는다 — 이 상태에선
  // 같은 강의로 재주문을 시도해도 "이미 입금 대기 중" 이라며 막힌다(중복
  // 방지 가드). 기존 "주문 취소" 버튼만으로도 취소 후 재시도는 가능했지만,
  // 그 사실이 안내되지 않아 헤매기 쉬웠다 — 이 버튼은 취소와 체크아웃 재진입을
  // 한 번에 해준다(2026-09, 실사용 중 발견).
  async function handleRetryPayment(orderId: number, courseId: number) {
    try {
      await cancelMyOrder(orderId);
    } catch {
      setToast("재시도 준비에 실패했습니다. 잠시 후 다시 시도해 주세요.");
      return;
    }
    router.push(`/checkout?course_id=${courseId}`);
  }

  async function handleRetryBundlePayment(orderId: number, courseIds: number[]) {
    try {
      await cancelMyOrder(orderId);
    } catch {
      setToast("재시도 준비에 실패했습니다. 잠시 후 다시 시도해 주세요.");
      return;
    }
    router.push(`/checkout/bundle?courses=${courseIds.join(",")}`);
  }

  useEffect(() => {
    if (toast == null) return;
    const t = setTimeout(() => setToast(null), 2500);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (!tokenStorage.getAccess()) {
      router.replace("/login?next=/mypage");
      return;
    }
    let cancelled = false;
    async function load() {
      try {
        const [u, e, o, co] = await Promise.all([
          getMe(),
          getMyEnrollments(),
          getMyOrders(),
          getMyCounselingOrders().catch(() => [] as CounselingOrderItem[]),
        ]);
        if (cancelled) return;
        setMe(u);
        setEnrollments(e);
        setCounselingOrders(co);

        // 강의 주문(course) + 묶음결제에 함께 담긴 심리상담 주문만 enrich.
        // 독립 구매한 심리상담(bundle_id 없음)은 "전문가 심리상담" 탭에서만
        // 보여주면 충분하지만, 묶음으로 강의와 같이 결제한 심리상담까지
        // 여기서 빼면 "분명 같이 결제했는데 왜 빠져있지" 하고 혼란스러워한다
        // — 같은 결제(bundle_id)에 속한 건 결제내역에도 함께 노출한다.
        const enriched = await Promise.all(
          o
            .filter((order) => order.order_type !== "counseling" || order.bundle_id != null)
            .map(async (order) => {
              const [docs, survey] = await Promise.all([
                getOrderDocuments(order.id).catch(() => [] as DocumentResponse[]),
                getSurveyStatus(order.id).catch(() => null),
              ]);
              return { ...order, documents: docs, survey };
            }),
        );
        if (!cancelled) setOrders(enriched);
        // 반성문·탄원서 진행 상태("내 서류" 탭용)와 답변 대기 문의 수
        const letterOrders = o.filter(
          (x) => x.status === "paid" && legalLetterTypeFromCourseTitle(x.course_title),
        );
        const [letters, qna] = await Promise.all([
          Promise.all(
            letterOrders.map((x) => getLegalLetterStatus(x.id).catch(() => null)),
          ),
          getPosts("qna", 1, 100).catch(() => null),
        ]);
        if (cancelled) return;
        setLegalLetters(letters.filter((x): x is LegalLetterStatus => x !== null));
        setUnansweredInquiries(qna ? qna.items.filter((p) => !p.admin_reply).length : 0);
      } catch (err) {
        if (cancelled) return;
        if (isAxiosError(err) && err.response?.status === 401) {
          tokenStorage.clear();
          router.replace("/login?next=/mypage");
          return;
        }
        setError("정보를 불러오지 못했습니다.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <Loader2 className="h-10 w-10 animate-spin text-[var(--color-accent)]" />
          <p className="text-sm font-medium text-slate-500">정보를 불러오는 중입니다...</p>
        </div>
      </div>
    );
  }
  if (error) {
    return (
      <div className="mx-auto max-w-5xl px-6 py-20">
        <div className="rounded-2xl border border-red-200 bg-red-50 p-8 text-center text-red-600 shadow-sm">
          <p className="text-lg font-semibold">{error}</p>
        </div>
      </div>
    );
  }

  return (
    <DetentionBundlesContext.Provider value={detentionBundles}>
    <div className="min-h-screen bg-slate-50/50 pb-24 animate-in fade-in duration-300">
      <div className="bg-white pt-6 md:pt-16 relative z-10 border-b border-slate-100">
        <div className="mx-auto max-w-5xl px-4 md:px-6">
          <PageHeader
            title="마이페이지"
            subtitle="My Page"
            icon={<User className="h-3.5 w-3.5" />}
            description="수강 중인 강의와 결제·발급 내역, 계정 정보를 관리하세요."
          />
        </div>
      </div>

      <div className="mx-auto max-w-5xl space-y-6 md:space-y-10 px-4 md:px-6 pt-5 md:pt-10">
      {/* 모바일: 계정 정보 카드가 긴 목록 맨 아래로 밀려나 안 보여서 위에 짧게 */}
      {me ? (
        <div className="flex items-center justify-between gap-3 lg:hidden">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--color-primary)] text-sm font-bold text-white">
              {me.username.charAt(0).toUpperCase()}
            </div>
            <p className="truncate text-sm font-bold text-slate-800">{me.username}님</p>
          </div>
          <button
            type="button"
            onClick={() => setEditOpen(true)}
            className="shrink-0 rounded-full border border-zinc-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600"
          >
            계정 설정
          </button>
        </div>
      ) : null}
      <OverviewStrip
        overview={overview}
        unansweredInquiries={unansweredInquiries}
        onGo={(t) => setTab(t)}
      />
      {/* 탭 네비게이션 — 모바일은 5칸 균등(아이콘+짧은 이름), 데스크톱은 알약형 */}
      <div className="pb-2">
        <div className="grid grid-cols-5 gap-1 rounded-2xl border border-slate-200/60 bg-slate-100/80 p-1 shadow-inner sm:inline-flex sm:w-auto sm:gap-1.5 sm:rounded-full">
          {TABS.map((t) => {
            const active = tab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                className={`relative flex flex-col items-center justify-center gap-0.5 whitespace-nowrap rounded-xl px-1 py-2 text-[11px] font-semibold transition-all duration-300 sm:flex-row sm:gap-2 sm:rounded-full sm:px-5 sm:py-2.5 sm:text-sm ${
                  active
                    ? "bg-white text-[var(--color-primary)] shadow-md ring-1 ring-black/5"
                    : "text-slate-500 hover:bg-slate-200/60 hover:text-slate-800"
                }`}
              >
                {t.icon}
                <span className="sm:hidden">{t.short}</span>
                <span className="hidden sm:inline">{t.label}</span>
                {t.key === "documents" && overview.ready.length > 0 ? (
                  <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-emerald-500 sm:static sm:h-auto sm:w-auto sm:rounded-full sm:bg-emerald-100 sm:px-1.5 sm:text-[11px] sm:font-bold sm:text-emerald-700">
                    <span className="hidden sm:inline">{overview.ready.length}</span>
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 md:gap-8 lg:grid-cols-12 lg:gap-12">
        {/* Left Column (Main Content) — 탭에 따라 섹션 하나만 노출 */}
        <div className="animate-in fade-in slide-in-from-bottom-4 duration-500 ease-out lg:col-span-8">
          {tab === "courses" ? (
            <Section icon={<BookOpen className="h-6 w-6 text-[var(--color-accent)]" />} title="내 강의실">
              {/* 구속수용자 교육 수료증은 수강(enrollment)이 아니라 결제 내역에만
                  붙어 있어 기본 탭에서 못 찾는 문의가 있었다 — 맨 위에 바로 노출. */}
              {detentionRows.some((r) => r.certificates.length > 0) ? (
                <div className="mb-6 space-y-3">
                  <p className="text-sm font-bold text-slate-700">구속수용자 교육 수료증</p>
                  {detentionRows
                    .filter((r) => r.certificates.length > 0)
                    .map((r) => (
                      <DetentionCertificates key={r.id} row={r} />
                    ))}
                </div>
              ) : null}
              {enrollments.length === 0 && !detentionRows.some((r) => r.certificates.length > 0) ? (
                <EmptyState
                  text="현재 수강 중인 강의가 없습니다."
                  cta={{ href: "/courses", label: "강의 둘러보기" }}
                />
              ) : (
                <ul className="space-y-4">
                  {sortedEnrollments.map((e) => (
                    <EnrollmentRow
                      key={e.course_id}
                      enrollment={e}
                      // 수용자용 주문(구속수용자 교육)은 본인 수강과 무관 — 제외.
                      order={
                        orders.find(
                          (o) =>
                            o.course_id === e.course_id && !o.detention_inmate && o.status === "paid",
                        ) ??
                        orders.find((o) => o.course_id === e.course_id && !o.detention_inmate)
                      }
                    />
                  ))}
                </ul>
              )}
            </Section>
          ) : null}

          {tab === "documents" ? (
            <Section icon={<Download className="h-6 w-6 text-[var(--color-accent)]" />} title="내 서류">
              <DocumentsTab overview={overview} />
            </Section>
          ) : null}

          {tab === "counseling" ? (
            <Section
              icon={<FileText className="h-6 w-6 text-[var(--color-accent)]" />}
              title="전문가 심리상담"
            >
              {counselingOrders.length === 0 ? (
                <EmptyState
                  text="심리상담 신청 내역이 없습니다."
                  cta={{ href: "/counseling", label: "심리상담 알아보기" }}
                />
              ) : (
                <ul className="space-y-4">
                  {counselingOrders.map((co) => (
                    <CounselingOrderCard
                      key={co.order_id}
                      order={co}
                      onViewAnswers={(id) => setAnswersSurveyId(id)}
                    />
                  ))}
                </ul>
              )}
            </Section>
          ) : null}

          {tab === "orders" ? (
            <Section icon={<CreditCard className="h-6 w-6 text-[var(--color-accent)]" />} title="결제 내역">
              {/* 카드/카카오페이/네이버페이는 결제창을 닫거나 실패해도 주문이
                  "대기중" 상태로 영구히 남는데, 재시도/취소 수단이 없어
                  사용자 입장에선 아무 의미 없는 죽은 행이다. 무통장입금
                  대기(진짜 입금을 기다리는 상태)만 남기고 감춘다. */}
              <DetentionLink />
              {visibleOrders.length === 0 ? (
                <EmptyState text="결제 내역이 존재하지 않습니다." />
              ) : (
                <>
                <ul className="space-y-3">
                  {orderGroups.filter((g) => !isClosedGroup(g)).map((g) =>
                    g.kind === "bundle" ? (
                      <BundleOrderGroup
                        key={g.bundleId}
                        orders={g.orders}
                        enrollments={enrollments}
                        hasCounseling={counselingOrders.length > 0}
                        onViewAnswers={(id) => setAnswersSurveyId(id)}
                        onCancel={handleCancelOrder}
                        onRetry={handleRetryBundlePayment}
                      />
                    ) : (
                      <OrderRow
                        key={g.order.id}
                        order={g.order}
                        isCourseCompleted={
                          enrollments.find((e) => e.course_id === g.order.course_id)
                            ?.is_completed ?? false
                        }
                        progressPct={
                          enrollments.find((e) => e.course_id === g.order.course_id)
                            ?.overall_progress_pct ?? 0
                        }
                        hasCounseling={counselingOrders.length > 0}
                        onViewAnswers={(id) => setAnswersSurveyId(id)}
                        onCancel={handleCancelOrder}
                        onRetry={handleRetryPayment}
                      />
                    ),
                  )}
                </ul>
                {closedGroups.length > 0 ? (
                  <details className="group mt-4">
                    <summary className="cursor-pointer list-none rounded-xl border border-dashed border-zinc-300 px-4 py-3 text-center text-sm font-semibold text-slate-500 hover:bg-white">
                      취소·환불 내역 {closedGroups.length}건 <span className="group-open:hidden">보기</span>
                      <span className="hidden group-open:inline">접기</span>
                    </summary>
                    <ul className="mt-3 space-y-3 opacity-80">
                  {closedGroups.map((g) =>
                    g.kind === "bundle" ? (
                      <BundleOrderGroup
                        key={g.bundleId}
                        orders={g.orders}
                        enrollments={enrollments}
                        hasCounseling={counselingOrders.length > 0}
                        onViewAnswers={(id) => setAnswersSurveyId(id)}
                        onCancel={handleCancelOrder}
                        onRetry={handleRetryBundlePayment}
                      />
                    ) : (
                      <OrderRow
                        key={g.order.id}
                        order={g.order}
                        isCourseCompleted={
                          enrollments.find((e) => e.course_id === g.order.course_id)
                            ?.is_completed ?? false
                        }
                        progressPct={
                          enrollments.find((e) => e.course_id === g.order.course_id)
                            ?.overall_progress_pct ?? 0
                        }
                        hasCounseling={counselingOrders.length > 0}
                        onViewAnswers={(id) => setAnswersSurveyId(id)}
                        onCancel={handleCancelOrder}
                        onRetry={handleRetryPayment}
                      />
                    ),
                  )}
                    </ul>
                  </details>
                ) : null}
                </>
              )}
            </Section>
          ) : null}

          {tab === "inquiry" ? <InquiryTab /> : null}
        </div>

        {/* Right Column (Sidebar) */}
        <div className="lg:col-span-4 space-y-6">
          <Section icon={<User className="h-6 w-6 text-[var(--color-accent)]" />} title="계정 정보">
            {me ? (
              <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm">
                <div className="bg-slate-50 px-4 sm:px-6 py-3.5 sm:py-4 border-b border-zinc-200">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--color-primary)] text-white font-bold">
                      {me.username.charAt(0).toUpperCase()}
                    </div>
                    <div>
                      <p className="font-bold text-slate-900">{me.username}</p>
                      <p className="text-xs text-slate-500">
                        {me.social_provider
                          ? `${me.social_provider === "kakao" ? "카카오" : me.social_provider === "naver" ? "네이버" : me.social_provider} 회원`
                          : "일반 회원"}
                      </p>
                    </div>
                  </div>
                </div>
                <dl className="divide-y divide-zinc-100 p-4 sm:p-6">
                  <Field label="이메일" value={me.email} />
                  <Field
                    label="가입일"
                    value={new Date(me.created_at).toLocaleDateString("ko-KR")}
                  />
                </dl>
                <div className="border-t border-zinc-100 px-4 sm:px-6 py-3 text-right">
                  <button
                    type="button"
                    onClick={() => setEditOpen(true)}
                    className="text-xs font-semibold text-[var(--color-primary)] underline-offset-4 hover:underline"
                  >
                    이메일 / 비밀번호 수정
                  </button>
                </div>
                <DeactivateRow isSocial={me.social_provider !== null} />
              </div>
            ) : null}
          </Section>

          {/* Quick Help Card — 모바일에선 "내 서류" 탭이 같은 역할이라 숨김 */}
          <div className="hidden rounded-2xl border border-[var(--color-accent)]/30 bg-blue-50/50 p-6 shadow-sm lg:block">
            <h3 className="font-bold text-[var(--color-primary)] mb-2 flex items-center gap-2">
              <FileText className="h-4 w-4" /> 문서 발급 안내
            </h3>
            <p className="text-sm text-slate-600 leading-relaxed mb-4">
              수료증, 심리상담 의견서, 반성문·탄원서 등 발급된 서류는 모두 &lsquo;내 서류&rsquo; 탭에서 바로 내려받을 수 있습니다. 법원 제출용으로 바로 사용 가능합니다.
            </p>
            <Link href="/#faq" className="text-sm font-semibold text-[var(--color-accent)] hover:underline inline-flex items-center">
              자주 묻는 질문 보기 <ChevronRight className="h-4 w-4 ml-0.5" />
            </Link>
          </div>
        </div>
      </div>

      {editOpen && me ? (
        <EditProfileModal
          me={me}
          onClose={() => setEditOpen(false)}
          onSaved={(updated) => {
            setMe(updated);
            setEditOpen(false);
            setToast("정보가 수정되었습니다");
          }}
        />
      ) : null}
      {answersSurveyId != null ? (
        <SurveyAnswersModal
          surveyId={answersSurveyId}
          onClose={() => setAnswersSurveyId(null)}
        />
      ) : null}
      {toast ? (
        <div className="fixed bottom-6 left-1/2 z-[60] -translate-x-1/2 rounded-full bg-slate-900 px-5 py-2.5 text-sm font-medium text-white shadow-lg">
          {toast}
        </div>
      ) : null}
      </div>
    </div>
    </DetentionBundlesContext.Provider>
  );
}

function Section({
  icon,
  title,
  children,
}: {
  icon?: React.ReactNode;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-4 md:space-y-6">
      <div className="flex items-center gap-2">
        {icon && <span className="shrink-0">{icon}</span>}
        <h2 className="font-sans text-xl font-bold text-slate-900 sm:text-2xl">{title}</h2>
      </div>
      {children}
    </section>
  );
}

function EmptyState({
  text,
  cta,
}: {
  text: string;
  cta?: { href: string; label: string };
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-300 bg-white/50 py-16 text-center text-slate-500 shadow-sm">
      <BookOpen className="mb-4 h-10 w-10 text-slate-300" />
      <p className="text-base font-medium">{text}</p>
      {cta ? (
        <Link
          href={cta.href}
          className="mt-6 inline-flex items-center gap-2 rounded-full bg-[var(--color-primary)] px-6 py-2.5 text-sm font-bold text-white transition-all hover:-translate-y-0.5 hover:bg-[var(--color-primary-hover)] hover:shadow-lg hover:shadow-[var(--color-primary)]/20"
        >
          {cta.label}
          <ChevronRight className="h-4 w-4" />
        </Link>
      ) : null}
    </div>
  );
}

// ---------- 1:1 문의 ---------------------------------------------------------
// 예전엔 커뮤니티에 공개 Q&A 게시판이 있었는데, 개인 사정(수감 여부, 환불
// 사유 등)이 담긴 질문이 다른 방문자에게도 그대로 보였다 — 본인/관리자만
// 볼 수 있게 마이페이지 안으로 옮김(2026-09). 백엔드가 category=qna 요청을
// 로그인한 본인 것만 돌려주므로 이 페이지는 별도 필터링 없이 그대로 쓴다.

function InquiryTab() {
  const [items, setItems] = useState<PostListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [openId, setOpenId] = useState<number | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [showWrite, setShowWrite] = useState(false);

  async function load() {
    try {
      const r = await getPosts("qna", 1, 100);
      setItems(r.items);
    } catch {
      /* ignore */
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    load();
  }, []);

  return (
    <Section icon={<MessageSquare className="h-6 w-6 text-[var(--color-accent)]" />} title="1:1 문의">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm font-medium text-slate-500">
          궁금한 점을 남겨주시면 관리자가 답변해 드립니다. 본인만 볼 수 있어요.
        </p>
        <button
          type="button"
          onClick={() => setShowWrite((v) => !v)}
          className="inline-flex items-center justify-center gap-2 rounded-full bg-[var(--color-primary)] px-6 py-2.5 text-sm font-bold text-white shadow-md shadow-[var(--color-primary)]/20 transition-all hover:-translate-y-0.5 hover:bg-[var(--color-primary-hover)] hover:shadow-lg"
        >
          <Edit3 className="h-4 w-4" />
          {showWrite ? "취소" : "문의하기"}
        </button>
      </div>

      {showWrite && (
        <InquiryWriteForm
          onCancel={() => setShowWrite(false)}
          onCreated={() => {
            setShowWrite(false);
            load();
          }}
        />
      )}

      {loading ? (
        <div className="flex justify-center py-16">
          <Loader2 className="h-6 w-6 animate-spin text-slate-300" />
        </div>
      ) : items.length === 0 ? (
        <EmptyState text="등록된 문의가 없습니다. 궁금한 점을 남겨보세요!" />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm">
          <ul className="divide-y divide-zinc-100">
            {items.map((p) => (
              <InquiryAccordionRow
                key={p.id}
                post={p}
                open={openId === p.id}
                onToggle={() => {
                  // 접거나 다른 문의로 넘어갈 때는 수정 모드도 같이 닫는다 —
                  // 안 그러면 편집 중이던 글을 벗어났다가 다시 펼쳤을 때
                  // 저장하지도 않았는데 편집 폼이 그대로 다시 뜨는 문제가 있었음.
                  setOpenId(openId === p.id ? null : p.id);
                  setEditingId(null);
                }}
                editing={editingId === p.id}
                onStartEdit={() => setEditingId(p.id)}
                onCancelEdit={() => setEditingId(null)}
                onSaved={() => {
                  setEditingId(null);
                  load();
                }}
              />
            ))}
          </ul>
        </div>
      )}
    </Section>
  );
}

function InquiryAccordionRow({
  post,
  open,
  onToggle,
  editing,
  onStartEdit,
  onCancelEdit,
  onSaved,
}: {
  post: PostListItem;
  open: boolean;
  onToggle: () => void;
  editing: boolean;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onSaved: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-start justify-between gap-3 px-4 py-4 text-left transition-colors hover:bg-slate-50/80 sm:px-6"
      >
        <div className="flex w-full flex-col gap-2">
          <div className="flex items-start gap-3">
            <span
              className={`mt-0.5 shrink-0 inline-flex items-center justify-center rounded-md px-2.5 py-1 text-[11px] font-bold tracking-wide ${
                post.admin_reply
                  ? "bg-slate-100 text-slate-600"
                  : "bg-[var(--color-primary)]/10 text-[var(--color-primary)] ring-1 ring-[var(--color-primary)]/20"
              }`}
            >
              {post.admin_reply ? "답변완료" : "답변대기"}
            </span>
            <span className="flex-1 text-[15px] font-bold text-slate-800 leading-snug break-words">
              {post.title}
            </span>
          </div>
          <span className="text-[12px] font-medium text-slate-400">
            {new Date(post.created_at).toLocaleDateString("ko-KR")}
          </span>
        </div>
        <ChevronRight
          className={`mt-1 h-4 w-4 shrink-0 text-slate-300 transition-transform ${open ? "rotate-90" : ""}`}
        />
      </button>
      {open ? (
        <div className="px-4 pb-5 sm:px-6">
          {editing ? (
            <InquiryWriteForm post={post} onCancel={onCancelEdit} onSaved={onSaved} />
          ) : (
            <>
              <div className="whitespace-pre-wrap rounded-xl bg-slate-50 p-4 text-[14px] leading-relaxed text-slate-700">
                {post.content}
              </div>
              <div className="mt-3">
                <PostImageGallery postId={post.id} />
              </div>
              {post.admin_reply ? (
                <div className="mt-3 rounded-xl border-l-4 border-emerald-500 bg-emerald-50/60 p-4">
                  <p className="mb-2 text-xs font-bold uppercase tracking-wider text-emerald-700">
                    관리자 답변
                  </p>
                  <p className="whitespace-pre-wrap text-[14px] leading-relaxed text-slate-800">
                    {post.admin_reply}
                  </p>
                </div>
              ) : (
                <div className="mt-3 flex justify-end">
                  <button
                    type="button"
                    onClick={onStartEdit}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 px-3 py-1.5 text-xs font-bold text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    수정
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      ) : null}
    </li>
  );
}

function InquiryWriteForm({
  post,
  onCancel,
  onCreated,
  onSaved,
}: {
  post?: PostListItem;
  onCancel: () => void;
  onCreated?: () => void;
  onSaved?: () => void;
}) {
  const [title, setTitle] = useState(post?.title ?? "");
  const [content, setContent] = useState(post?.content ?? "");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [existingCount, setExistingCount] = useState(0);

  // 글을 먼저 저장하고 사진을 하나씩 올린다. 사진이 실패해도 글은 남는다.
  async function uploadFiles(postId: number): Promise<string | null> {
    for (const f of files) {
      try {
        await uploadPostImage(postId, f);
      } catch (err) {
        const d = isAxiosError(err) ? (err.response?.data as { detail?: string } | undefined)?.detail : null;
        return d ?? "사진을 올리지 못했습니다.";
      }
    }
    return null;
  }

  async function handleSubmit() {
    if (!title.trim() || !content.trim()) {
      setError("제목과 내용을 모두 입력해 주세요.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      if (post) {
        await updatePost(post.id, { title: title.trim(), content: content.trim() });
        const imgErr = await uploadFiles(post.id);
        if (imgErr) {
          setError(`글은 저장됐지만 ${imgErr}`);
          return;
        }
        onSaved?.();
      } else {
        const created = await createPost({ category: "qna", title: title.trim(), content: content.trim() });
        const imgErr = await uploadFiles(created.id);
        if (imgErr) window.alert(`문의는 등록됐지만 ${imgErr}`);
        onCreated?.();
      }
    } catch (err) {
      const detail = isAxiosError(err)
        ? (err.response?.data as { detail?: string } | undefined)?.detail
        : null;
      setError(detail ?? (post ? "수정에 실패했습니다." : "등록에 실패했습니다."));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
      <div className="space-y-1.5 text-sm">
        <label className="font-bold text-slate-700">제목</label>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="제목을 입력하세요"
          className="w-full h-11 rounded-xl border border-zinc-200 bg-slate-50 px-4 font-medium placeholder:text-slate-400 focus:border-[var(--color-primary)] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[var(--color-primary)]/20"
        />
      </div>
      <div className="space-y-1.5 text-sm">
        <label className="font-bold text-slate-700">내용</label>
        <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-500">
          환불 문의이고 가상계좌(무통장)로 결제하셨다면, 환불받으실 <b className="text-slate-700">은행명, 계좌번호, 예금주</b>를 함께 적어 주세요.
        </p>
        <textarea
          rows={5}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder="내용을 자세히 적어주시면 더 정확한 답변을 받을 수 있습니다."
          className="w-full resize-y rounded-xl border border-zinc-200 bg-slate-50 p-4 font-medium leading-relaxed placeholder:text-slate-400 focus:border-[var(--color-primary)] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[var(--color-primary)]/20"
        />
      </div>
      <div className="space-y-1.5 text-sm">
        <label className="font-bold text-slate-700">
          사진 첨부 <span className="font-medium text-slate-400">(선택, 최대 {MAX_POST_IMAGES}장)</span>
        </label>
        <p className="text-xs text-slate-500">오류 화면을 캡처해서 올려 주시면 더 빨리 확인할 수 있어요. 사진은 본인과 관리자만 볼 수 있습니다.</p>
        {post ? <PostImageGallery postId={post.id} editable onCountChange={setExistingCount} /> : null}
        <PostImagePicker
          files={files}
          onChange={setFiles}
          max={Math.max(0, MAX_POST_IMAGES - existingCount)}
          onError={setError}
        />
      </div>
      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm font-medium text-red-600 flex items-center gap-2">
          <AlertCircle className="h-4 w-4" /> {error}
        </div>
      )}
      <div className="flex justify-end gap-3">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-xl border border-zinc-200 px-6 py-2.5 text-sm font-bold text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
        >
          취소
        </button>
        <button
          type="button"
          onClick={handleSubmit}
          disabled={submitting}
          className="flex items-center gap-2 rounded-xl bg-[var(--color-primary)] px-8 py-2.5 text-sm font-bold text-white shadow-md transition-all hover:-translate-y-0.5 hover:bg-[var(--color-primary-hover)] hover:shadow-lg disabled:opacity-60 disabled:hover:translate-y-0"
        >
          {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          {submitting ? (post ? "저장 중..." : "등록 중...") : post ? "수정 저장" : "문의 등록"}
        </button>
      </div>
    </div>
  );
}

function expiryBadge(
  expiresAt: string | null,
): { label: string; className: string } | null {
  if (!expiresAt) return null;
  const diffDays = Math.ceil(
    (new Date(expiresAt).getTime() - Date.now()) / (1000 * 60 * 60 * 24),
  );
  if (diffDays <= 0) {
    return {
      label: "수강기간 만료",
      className: "bg-red-50 text-red-600 ring-1 ring-red-500/20",
    };
  }
  if (diffDays <= 2) {
    return {
      label: `수강기간 D-${diffDays}`,
      className: "bg-amber-50 text-amber-600 ring-1 ring-amber-500/20",
    };
  }
  return null;
}

function EnrollmentRow({
  enrollment,
  order,
}: {
  enrollment: EnrollmentWithProgress;
  order?: OrderWithExtras;
}) {
  const dialog = useDialog();
  const reviewPrompt = useReviewPrompt();
  const [showReview, setShowReview] = useState(false);
  const isComplete = enrollment.is_completed;
  const issuedDoc = order?.documents?.[0];
  const progressPct = enrollment.overall_progress_pct;
  const expiry = expiryBadge(enrollment.expires_at);
  // 진도 0%(아직 한 번도 안 본 상태)면 "이어보기"가 어색하므로 시작하기로
  // 문구를 구분한다. 진도가 있으면 기존처럼 다음 이어볼 차시명을 보여줌.
  const notStarted = progressPct === 0;
  const continueLabel = isComplete
    ? "다시보기"
    : notStarted
      ? "수강 시작하기"
      : enrollment.current_lecture_title
        ? `${enrollment.current_lecture_title} 이어보기`
        : "이어보기";

  return (
    <li className="group relative overflow-hidden rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm transition-all hover:border-[var(--color-primary)]/30 hover:shadow-md sm:p-5">
      {isComplete ? (
        <button
          type="button"
          onClick={() => setShowReview((v) => !v)}
          className="absolute right-3 top-3 z-10 inline-flex items-center gap-1 rounded-full bg-amber-400 px-3 py-1.5 text-xs font-bold text-white shadow-sm transition-colors hover:bg-amber-500"
        >
          <Star className="h-3.5 w-3.5 fill-white" />
          {showReview ? "후기 작성 취소" : "후기 쓰기"}
        </button>
      ) : null}
      <div className="flex flex-col gap-4 sm:flex-row">
        {/* 썸네일 (모바일에서는 가로 100%, 태블릿 이상 w-32) */}
        <div className="w-full shrink-0 overflow-hidden rounded-xl sm:w-32 sm:self-start">
          <CourseThumbnail
            category={enrollment.category}
            title={enrollment.course_title}
          />
        </div>

        {/* 우측 내용 */}
        <div className="flex min-w-0 flex-1 flex-col gap-2.5">
          <div className="flex flex-col gap-3">
            <div className="min-w-0 space-y-1.5">
              <div className="flex items-center gap-2 flex-wrap">
                {isComplete ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-600 ring-1 ring-emerald-500/20">
                    수료 완료
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2.5 py-0.5 text-[11px] font-bold text-blue-600 ring-1 ring-blue-500/20">
                    수강 중
                  </span>
                )}
                {expiry ? (
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${expiry.className}`}
                  >
                    {expiry.label}
                  </span>
                ) : null}
              </div>
              <h3 className="font-sans text-base font-bold text-slate-900 leading-snug sm:text-lg">
                {enrollment.course_title}
              </h3>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Link
                href={`/courses/${enrollment.course_id}/watch`}
                aria-disabled={expiry?.label === "수강기간 만료"}
                onClick={(e) => {
                  if (expiry?.label === "수강기간 만료") {
                    e.preventDefault();
                    void dialog.alert(
                      "수강 기간이 만료되었습니다. 연장이 필요하시면 admin@kcpec.co.kr 로 문의해 주세요.",
                    );
                  }
                }}
                className="inline-flex flex-1 sm:flex-none items-center justify-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 transition-colors hover:border-[var(--color-primary)] hover:bg-slate-50 hover:text-[var(--color-primary)] shadow-sm"
              >
                <PlayCircle className="h-3.5 w-3.5" /> {continueLabel}
              </Link>
              {isComplete && issuedDoc ? (
                <>
                  {issuedDoc.pdf_url ? (
                    <a
                      href={absUrl(issuedDoc.pdf_url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => {
                        if (order) void markDocumentDownloaded(order.id, issuedDoc.id).catch(() => {});
                        if (order) reviewPrompt.maybeAsk(order.id);
                      }}
                      className="inline-flex flex-1 sm:flex-none items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[var(--color-primary)] to-blue-600 px-4 py-2 text-xs font-bold text-white shadow-md shadow-blue-900/10 transition-colors hover:from-blue-700 hover:to-blue-800"
                    >
                      <Download className="h-3.5 w-3.5" /> 수료증 다운로드
                    </a>
                  ) : null}
                  {reviewPrompt.element}
                  {issuedDoc.pledge_pdf_url ? (
                    <a
                      href={absUrl(issuedDoc.pledge_pdf_url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => {
                        if (order) void markDocumentDownloaded(order.id, issuedDoc.id).catch(() => {});
                      }}
                      className="inline-flex flex-1 sm:flex-none items-center justify-center gap-1.5 rounded-xl border border-[var(--color-primary)] bg-white px-4 py-2 text-xs font-bold text-[var(--color-primary)] transition-colors hover:bg-blue-50"
                    >
                      <Download className="h-3.5 w-3.5" /> 서약서 다운로드
                    </a>
                  ) : null}
                </>
              ) : isComplete && order ? (
                <Link
                  href={`/issue?order_id=${order.id}`}
                  className="inline-flex flex-1 sm:flex-none items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[var(--color-primary)] to-blue-600 px-4 py-2 text-xs font-bold text-white shadow-md shadow-blue-900/10 transition-colors hover:from-blue-700 hover:to-blue-800"
                >
                  수료증 발급받기
                </Link>
              ) : enrollment.has_quiz ? (
                progressPct >= 100 ? (
                  <Link
                    href={`/courses/${enrollment.course_id}/quiz`}
                    aria-disabled={expiry?.label === "수강기간 만료"}
                    onClick={(e) => {
                      if (expiry?.label === "수강기간 만료") {
                        e.preventDefault();
                        void dialog.alert(
                          "수강 기간이 만료되었습니다. 연장이 필요하시면 admin@kcpec.co.kr 로 문의해 주세요.",
                        );
                      }
                    }}
                    className="inline-flex flex-1 sm:flex-none items-center justify-center gap-1.5 rounded-xl border border-[var(--color-accent)] bg-blue-50 px-4 py-2 text-xs font-bold text-[var(--color-accent)] transition-colors hover:bg-[var(--color-accent)] hover:text-white shadow-sm"
                  >
                    퀴즈 응시
                  </Link>
                ) : (
                  <span
                    title="모든 강의를 완료해야 응시 가능합니다"
                    className="inline-flex flex-1 sm:flex-none cursor-not-allowed items-center justify-center gap-1.5 rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-2 text-xs font-bold text-zinc-400"
                  >
                    퀴즈 응시
                  </span>
                )
              ) : null}
            </div>
          </div>

          {showReview ? (
            <div className="mt-2">
              <ReviewWriteForm
                fixedCourseId={enrollment.course_id}
                fixedCourseTitle={enrollment.course_title}
                fixedCourseCategory={enrollment.category}
                onCancel={() => setShowReview(false)}
                onCreated={() => {
                  setShowReview(false);
                }}
              />
            </div>
          ) : null}

          {/* 진도율 한 줄: 라벨 | 바 | 퍼센트 */}
          <div className="mt-1.5 flex items-center gap-3">
            <span className="shrink-0 text-xs font-medium text-slate-500">진도율</span>
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
              <div
                className={`h-full rounded-full transition-all duration-700 ease-out ${
                  isComplete
                    ? "bg-emerald-500"
                    : "bg-gradient-to-r from-[var(--color-primary)] to-blue-500"
                }`}
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <span
              className={`w-10 shrink-0 text-right text-xs font-bold ${
                isComplete ? "text-emerald-600" : "text-[var(--color-primary)]"
              }`}
            >
              {progressPct}%
            </span>
          </div>
          {!isComplete && enrollment.total_lectures > 0 ? (
            <p className="text-xs text-slate-500">
              {enrollment.completed_lectures} / {enrollment.total_lectures}차시 완료
              {enrollment.current_lecture_title ? (
                <>
                  {" · "}
                  다음 강의:{" "}
                  <span className="font-semibold text-[var(--color-primary)]">
                    {enrollment.current_lecture_order != null
                      ? `${enrollment.current_lecture_order + 1}차시 `
                      : ""}
                    {enrollment.current_lecture_title}
                  </span>
                </>
              ) : null}
            </p>
          ) : null}
          {order && order.status === "paid" ? <RefundRequestControl order={order} /> : null}
        </div>
      </div>
    </li>
  );
}

// 결제 내역 카드 머리 — 과목·금액·날짜·상태 한 줄 요약, 결제 완료 건은 눌러서 펼침.
function OrderSummaryHeader({
  meta,
  titles,
  amount,
  status,
  collapsible,
  open,
  onToggle,
}: {
  meta: string;
  titles: string[];
  amount: number;
  status: OrderResponse["status"];
  collapsible: boolean;
  open: boolean;
  onToggle: () => void;
}) {
  const body = (
    <>
      <div className="min-w-0 flex-1">
        <p className="text-xs text-slate-400">{meta}</p>
        <p className="mt-0.5 truncate text-[15px] font-bold text-slate-900 sm:text-base">
          {titles[0]}
          {titles.length > 1 ? (
            <span className="font-semibold text-slate-500"> 외 {titles.length - 1}건</span>
          ) : null}
        </p>
        {titles.length > 1 && open ? (
          <p className="mt-0.5 text-xs text-slate-500">{titles.join(" · ")}</p>
        ) : null}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        <span className="text-base font-bold tabular-nums text-slate-900 sm:text-lg">
          {amount.toLocaleString()}원
        </span>
        <span className="flex items-center gap-1.5">
          <OrderStatusBadge status={status} />
          {collapsible ? (
            <ChevronRight
              className={`h-4 w-4 text-slate-400 transition-transform ${open ? "rotate-90" : ""}`}
            />
          ) : null}
        </span>
      </div>
    </>
  );
  return collapsible ? (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      className="flex w-full items-start gap-3 px-4 py-3.5 text-left hover:bg-slate-50/70 sm:px-5 sm:py-4"
    >
      {body}
    </button>
  ) : (
    <div className="flex items-start gap-3 px-4 py-3.5 sm:px-5 sm:py-4">{body}</div>
  );
}

function OrderRow({
  order,
  isCourseCompleted,
  progressPct,
  hasCounseling,
  onViewAnswers,
  onCancel,
  onRetry,
}: {
  order: OrderWithExtras;
  isCourseCompleted: boolean;
  progressPct: number;
  hasCounseling: boolean;
  onViewAnswers: (surveyId: number) => void;
  onCancel: (orderId: number) => void;
  onRetry: (orderId: number, courseId: number) => void;
}) {
  const isPaid = order.status === "paid";
  const isPendingBankTransfer =
    order.status === "pending" && order.payment_method === "bank_transfer";
  const isCounseling = order.order_type === "counseling";
  // 결제 내역이 너무 길어(주문마다 큰 카드) 결제 완료 건은 요약 한 줄만
  // 보이고 눌러야 펼쳐지게(2026-11). 입금 대기는 계좌 안내가 필요해 항상 펼침.
  const [open, setOpen] = useState(false);

  return (
    <li className="overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm">
      <OrderSummaryHeader
        meta={`#${order.id} · ${new Date(order.created_at).toLocaleDateString("ko-KR")} · ${PAYMENT_METHOD_LABEL[order.payment_method]}`}
        titles={[
          order.course_title
            ? isCounseling
              ? counselingDisplayTitle(order.course_title)
              : order.course_title
            : "주문",
        ]}
        amount={order.amount}
        status={order.status}
        collapsible={isPaid}
        open={open}
        onToggle={() => setOpen((v) => !v)}
      />

      {isPaid && open ? (
        <div className="space-y-3 border-t border-zinc-100 bg-white p-4 sm:p-6">
          {isCounseling ? (
            <CounselingOrderDetails order={order} onViewAnswers={onViewAnswers} />
          ) : (
            <>
              <OrderPaidDetails
                order={order}
                isCourseCompleted={isCourseCompleted}
                progressPct={progressPct}
                showRefund={false}
              />
              {!hasCounseling ? <CounselingUpsell /> : null}
              {!order.detention_inmate ? <RefundRequestControl order={order} /> : null}
            </>
          )}
        </div>
      ) : isPendingBankTransfer ? (
        <div className="flex flex-col gap-4 p-6 bg-white">
          {order.va_account_number ? (
            <>
              <VirtualAccountNotice order={order} />
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm leading-relaxed text-slate-500">
                  입금이 확인되면 자동으로 강의가 열립니다. 아직 입금 전이거나 실수로
                  신청하셨다면 아래에서 주문을 취소할 수 있습니다.
                </p>
                <button
                  type="button"
                  onClick={() => onCancel(order.id)}
                  className="shrink-0 rounded-lg border border-red-200 bg-white px-5 py-2.5 text-sm font-bold text-red-600 shadow-sm transition-colors hover:bg-red-50"
                >
                  주문 취소
                </button>
              </div>
            </>
          ) : (
            // 계좌가 발급되지 않은 채 결제창을 닫고 나간 경우 — 입금할 계좌
            // 자체가 없어 위 안내는 의미가 없다. 같은 강의로 재주문하면
            // "이미 입금 대기 중" 으로 막히므로, 이 주문을 취소하고 바로
            // 체크아웃으로 돌아가는 버튼을 대신 보여준다.
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm leading-relaxed text-slate-500">
                결제가 완료되지 않았습니다. 계좌가 발급되지 않은 채로 결제창을
                나가신 것 같아요. 아래 버튼으로 다시 결제를 진행해 주세요.
              </p>
              <button
                type="button"
                onClick={() => onRetry(order.id, order.course_id)}
                className="shrink-0 rounded-lg bg-[var(--color-primary)] px-5 py-2.5 text-sm font-bold text-white shadow-sm transition-colors hover:bg-[var(--color-primary-hover)]"
              >
                다시 결제하기
              </button>
            </div>
          )}
        </div>
      ) : null}
    </li>
  );
}

// 구속수용자 교육(우편 자료) 주문의 묶음 id 집합 — 이 주문들은 온라인 수강 대상이
// 아니라 신청 내역 페이지에서 진행 상황·수료증을 확인한다.
const DetentionBundlesContext = createContext<Set<string>>(new Set());

function OrderPaidDetails({
  order,
  isCourseCompleted,
  progressPct,
  showRefund = true,
}: {
  order: OrderWithExtras;
  isCourseCompleted: boolean;
  progressPct: number;
  // 단건 카드는 환불 신청을 카드 맨 아래(상담 안내 밑)로 따로 그린다(2026-12).
  showRefund?: boolean;
}) {
  const reviewPrompt = useReviewPrompt();
  const hasStarted = progressPct > 0;
  const isDetention = !!order.detention_inmate;
  const legalLetterType = legalLetterTypeFromCourseTitle(order.course_title);
  return (
    <>
      <div className="mb-3 flex items-center gap-2">
        <FileText className="h-5 w-5 text-[var(--color-primary)]" />
        <h4 className="text-base font-bold text-slate-800">발급 서류 및 상담 현황</h4>
      </div>

      <div className="space-y-3">
        {order.documents.length > 0 ? (
          <ul className="space-y-2">
            {order.documents.map((d) => (
              <li
                key={d.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-zinc-100 bg-slate-50 p-4"
              >
                <span className="text-sm font-bold text-slate-700">
                  수료증{" "}
                  <span className="font-normal text-slate-400">({d.issue_number})</span>
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  {d.pdf_url && (
                    <a
                      href={absUrl(d.pdf_url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => {
                        void markDocumentDownloaded(order.id, d.id).catch(() => {});
                        reviewPrompt.maybeAsk(order.id);
                      }}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-white border border-zinc-200 px-3.5 py-2 text-sm font-bold text-slate-700 shadow-sm hover:border-blue-200 hover:text-[var(--color-accent)] transition-colors"
                    >
                      <Download className="h-4 w-4" /> 수료증 PDF
                    </a>
                  )}
                  {reviewPrompt.element}
                  {d.pledge_pdf_url && (
                    <a
                      href={absUrl(d.pledge_pdf_url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => void markDocumentDownloaded(order.id, d.id).catch(() => {})}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-white border border-zinc-200 px-3.5 py-2 text-sm font-bold text-slate-700 shadow-sm hover:border-blue-200 hover:text-[var(--color-accent)] transition-colors"
                    >
                      <Download className="h-4 w-4" /> 서약서 PDF
                    </a>
                  )}
                </div>
              </li>
            ))}
          </ul>
        ) : isDetention ? (
          <div className="rounded-xl border border-dashed border-zinc-200 p-4 text-center">
            <p className="text-sm text-slate-500 mb-3">
              구속수용자 교육입니다. 진행 상황을 확인하고, 수료증이 발급되면 여기에서 내려받을 수 있습니다.
            </p>
            <Link
              href="/detention/my"
              className="inline-flex items-center justify-center rounded-lg border border-zinc-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 shadow-sm hover:border-[var(--color-primary)] hover:text-[var(--color-primary)] transition-colors"
            >
              신청 내역 보기
            </Link>
          </div>
        ) : legalLetterType ? (
          <div className="rounded-xl border border-dashed border-zinc-200 p-4 text-center">
            <p className="text-sm text-slate-500 mb-3">
              {LEGAL_LETTER_LABEL[legalLetterType]}은 초안 작성 후 담당자 검토를 거쳐 발급됩니다.
            </p>
            <Link
              href={`/legal-letters/${order.id}`}
              className="inline-flex items-center justify-center rounded-lg bg-[var(--color-primary)] px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-[var(--color-primary-hover)] transition-colors"
            >
              {LEGAL_LETTER_LABEL[legalLetterType]} 작성·확인하기
            </Link>
          </div>
        ) : isCourseCompleted ? (
          <div className="rounded-xl border border-dashed border-zinc-200 p-4 text-center">
            <p className="text-sm text-slate-500 mb-3">수료를 완료했습니다. 수료증을 발급받을 수 있습니다.</p>
            <Link
              href={`/issue?order_id=${order.id}`}
              className="inline-flex items-center justify-center rounded-lg bg-[var(--color-primary)] px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-[var(--color-primary-hover)] transition-colors"
            >
              수료증 발급하기
            </Link>
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-zinc-200 p-4 text-center">
            <p className="text-sm text-slate-500 mb-3">
              강의를 완주(진도+퀴즈 통과)하면 수료증을 발급받을 수 있습니다.
            </p>
            <Link
              href={`/courses/${order.course_id}/watch`}
              className="inline-flex items-center justify-center rounded-lg border border-zinc-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 shadow-sm hover:border-[var(--color-primary)] hover:text-[var(--color-primary)] transition-colors"
            >
              {hasStarted ? "이어서 수강하기" : "수강하기"}
            </Link>
          </div>
        )}
        {showRefund && !isDetention ? <RefundRequestControl order={order} /> : null}
      </div>
    </>
  );
}

// 맞춤강의찾기 묶음결제로 같이 생성된 주문(같은 bundle_id)을 카드 하나로
// 묶어 보여준다 — 주문번호/날짜가 갈라져 각자 다른 결제처럼 보이던 문제.
function BundleOrderGroup({
  orders,
  enrollments,
  hasCounseling,
  onViewAnswers,
  onCancel,
  onRetry,
}: {
  orders: OrderWithExtras[];
  enrollments: EnrollmentWithProgress[];
  hasCounseling: boolean;
  onViewAnswers: (surveyId: number) => void;
  onCancel: (orderId: number) => void;
  onRetry: (orderId: number, courseIds: number[]) => void;
}) {
  const first = orders[0];
  const isPaid = first.status === "paid";
  const isPendingBankTransfer =
    first.status === "pending" && first.payment_method === "bank_transfer";
  const totalAmount = orders.reduce((sum, o) => sum + o.amount, 0);
  const [open, setOpen] = useState(false);

  return (
    <li className="overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm">
      <OrderSummaryHeader
        meta={`묶음결제 ${orders.length}건 · ${new Date(first.created_at).toLocaleDateString("ko-KR")} · ${PAYMENT_METHOD_LABEL[first.payment_method]}`}
        titles={orders.map((o) =>
          o.order_type === "counseling" ? counselingDisplayTitle(o.course_title) : (o.course_title ?? ""),
        )}
        amount={totalAmount}
        status={first.status}
        collapsible={isPaid}
        open={open}
        onToggle={() => setOpen((v) => !v)}
      />
      {isPaid && open ? (
        <div className="divide-y divide-zinc-100 border-t border-zinc-100">
          {orders.map((o) =>
            o.order_type === "counseling" ? (
              <div key={o.id} className="p-6 bg-white">
                <p className="mb-3 text-base font-bold text-slate-800">
                  {counselingDisplayTitle(o.course_title)}
                </p>
                <CounselingOrderDetails order={o} onViewAnswers={onViewAnswers} />
              </div>
            ) : (
              <div key={o.id} className="p-6 bg-white">
                <p className="mb-3 text-base font-bold text-slate-800">{o.course_title}</p>
                <OrderPaidDetails
                  order={o}
                  isCourseCompleted={
                    enrollments.find((e) => e.course_id === o.course_id)?.is_completed ?? false
                  }
                  progressPct={
                    enrollments.find((e) => e.course_id === o.course_id)?.overall_progress_pct ??
                    0
                  }
                />
              </div>
            ),
          )}
          <BundleRefundControl bundleId={first.bundle_id ?? ""} orders={orders} />
          {/* 묶음 안의 강의마다 반복하면 동일 문구가 여러 번 뜨므로 묶음당 한 번만. */}
          {!hasCounseling ? (
            <div className="p-6 bg-white">
              <CounselingUpsell />
            </div>
          ) : null}
        </div>
      ) : isPendingBankTransfer ? (
        <div className="flex flex-col gap-4 p-6 bg-white">
          {first.va_account_number ? (
            <>
              <VirtualAccountNotice order={first} />
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm leading-relaxed text-slate-500">
                  입금이 확인되면 묶음 전체 강의가 한 번에 자동으로 열립니다. 아직
                  입금 전이거나 실수로 신청하셨다면 아래에서 묶음 전체를 취소할 수
                  있습니다.
                </p>
                <button
                  type="button"
                  onClick={() => onCancel(first.id)}
                  className="shrink-0 rounded-lg border border-red-200 bg-white px-5 py-2.5 text-sm font-bold text-red-600 shadow-sm transition-colors hover:bg-red-50"
                >
                  묶음 전체 취소
                </button>
              </div>
            </>
          ) : (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm leading-relaxed text-slate-500">
                결제가 완료되지 않았습니다. 계좌가 발급되지 않은 채로 결제창을
                나가신 것 같아요. 아래 버튼으로 다시 결제를 진행해 주세요.
              </p>
              <button
                type="button"
                onClick={() => onRetry(first.id, orders.map((o) => o.course_id))}
                className="shrink-0 rounded-lg bg-[var(--color-primary)] px-5 py-2.5 text-sm font-bold text-white shadow-sm transition-colors hover:bg-[var(--color-primary-hover)]"
              >
                다시 결제하기
              </button>
            </div>
          )}
        </div>
      ) : null}
    </li>
  );
}

// 심리상담을 아직 한 번도 구매하지 않은 사용자에게만 보여주는 교차판매 유도
// 박스. 강의 주문(order.survey)에는 실제로 설문이 절대 연결되지 않으므로
// (설문은 심리상담 주문에만 붙는다 — 심리상담은 항상 order_type=counseling
// 인 별도 주문이라 이 컴포넌트에 도달하기 전에 이미 걸러짐) 여기선 상태
// 표시가 필요 없고, 렌더 여부는 호출부가 hasCounseling 으로 판단한다.
// 묶음결제 안에서 강의마다 반복 렌더하면 같은 문구가 여러 번 뜨므로(예:
// 강의 2개 묶음이면 동일 박스가 2번) 호출부는 카드/묶음당 한 번만 렌더할 것.
// 구속수용자 교육 신청이 있는 사용자에게만 신청 내역(학습 완료 확인) 링크를 보여준다.
function DetentionLink() {
  const bundles = useContext(DetentionBundlesContext);
  if (bundles.size === 0) return null;
  return (
    <Link
      href="/detention/my"
      className="mb-4 flex items-center justify-between rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm font-bold text-blue-800 hover:bg-blue-100"
    >
      구속수용자 교육 신청 내역 · 학습 완료 확인 · 수료증 받기
      <span aria-hidden>→</span>
    </Link>
  );
}

function CounselingUpsell() {
  return (
    <div className="rounded-xl border border-dashed border-zinc-300 p-4 text-center bg-slate-50/60">
      <p className="text-sm text-slate-500 mb-3">
        심리상담 의견서가 필요하신가요? 별도로 신청하실 수 있습니다.
      </p>
      <Link
        href="/counseling"
        className="inline-flex items-center justify-center rounded-lg bg-white border border-zinc-300 px-4 py-2.5 text-sm font-bold text-slate-700 shadow-sm hover:border-[var(--color-primary)] hover:text-[var(--color-primary)] transition-colors"
      >
        심리상담 의견서 추가하기
      </Link>
    </div>
  );
}

// 묶음결제에 함께 담긴 심리상담 주문의 결제내역 표시 — 설문 미제출이면
// 작성 유도, 제출/완료 상태면 답변 보기·수정·다운로드 액션을 보여준다.
function CounselingOrderDetails({
  order,
  onViewAnswers,
}: {
  order: OrderWithExtras;
  onViewAnswers: (surveyId: number) => void;
}) {
  const survey = order.survey;
  if (!survey) {
    return (
      <Link
        href={`/survey?counseling_order_id=${order.id}`}
        className="inline-flex items-center justify-center rounded-lg bg-[var(--color-primary)] px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-[var(--color-primary-hover)] transition-colors"
      >
        설문 작성하기
      </Link>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-sm font-medium text-slate-700">
        설문{" "}
        <strong className="text-[var(--color-accent)]">
          <CounselingStatusText status={survey.status as CounselingStatus} />
        </strong>
      </span>
      <button
        type="button"
        onClick={() => onViewAnswers(survey.id)}
        className="rounded-lg border border-zinc-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 shadow-sm hover:bg-slate-50"
      >
        내가 쓴 설문 보기
      </button>
      {survey.status === "completed" && survey.final_pdf_url ? (
        <a
          href={absUrl(survey.final_pdf_url)}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--color-accent)] px-3.5 py-2 text-xs font-bold text-white shadow-sm hover:bg-[var(--color-accent-hover)]"
        >
          <Download className="h-3.5 w-3.5" /> PDF 다운로드
        </a>
      ) : null}
    </div>
  );
}

function OrderStatusBadge({ status }: { status: OrderResponse["status"] }) {
  const map: Record<OrderResponse["status"], { label: string; className: string }> = {
    paid: { label: "결제 완료", className: "bg-emerald-100 text-emerald-700 ring-emerald-500/20" },
    pending: { label: "결제 대기", className: "bg-amber-100 text-amber-700 ring-amber-500/20" },
    cancelled: { label: "취소됨", className: "bg-zinc-100 text-zinc-600 ring-zinc-500/20" },
    refunded: { label: "환불됨", className: "bg-zinc-100 text-zinc-600 ring-zinc-500/20" },
  };
  const { label, className } = map[status];
  return (
    <span className={`inline-flex items-center rounded-full px-3.5 py-1.5 text-sm font-bold ring-1 ${className}`}>
      {label}
    </span>
  );
}

// 심리상담 의견서와 함께 무료 제공되는 부가 자료(양형자료 페이지에서 안내하는
// "4가지 서류") — 전부 본인이 직접 작성하는 빈 양식이라 개인화 없이 그대로
// 첨부 다운로드로 제공한다(2026-09).


function CounselingOrderCard({
  order,
  onViewAnswers,
}: {
  order: CounselingOrderItem;
  onViewAnswers: (surveyId: number) => void;
}) {
  const programLabel = COUNSELING_PROGRAM_LABEL[order.counseling_type];
  const ProgramIcon = order.counseling_type === "phone" ? Phone : FileSignature;
  const isPaid = order.status === "paid";
  const isCompleted = order.survey_status === "completed";
  const surveySubmitted = order.survey_status != null;

  return (
    <li className="overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm transition-all hover:shadow-md">
      <div className="flex flex-col gap-4 border-b border-zinc-100 bg-slate-50/50 p-6 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--color-primary)] text-white shadow-sm">
            <ProgramIcon className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-medium text-slate-400">상담 #{order.order_id}</p>
            <p className="font-sans text-lg font-bold text-slate-900">{programLabel}</p>
          </div>
        </div>
        {/* 묶음결제 시 할인이 마지막 항목에 몰려 배분되는 방식이라, 여기 개별
            금액을 보여주면 "77,000원짜리를 67,000원에 샀다"처럼 실제 정가와
            다르게 보여 혼란을 줄 수 있다 — 정확한 결제 금액은 결제내역
            탭에서 확인 가능하므로 여기서는 상태만 표시. */}
        <span
          className={`self-start rounded-full px-2.5 py-1 text-xs font-bold sm:self-center ${
            isPaid
              ? "bg-emerald-100 text-emerald-700"
              : "bg-amber-100 text-amber-700"
          }`}
        >
          {isPaid ? "결제완료" : "대기중"}
        </span>
      </div>

      <div className="flex flex-col gap-3 p-6 bg-white sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs text-slate-400">
          {new Date(order.created_at).toLocaleString("ko-KR")}
          {surveySubmitted ? (
            <>
              {" · "}
              <span className="inline-flex items-center gap-1 font-semibold text-[var(--color-accent)]">
                설문 <CounselingStatusText status={order.survey_status as CounselingStatus} />
              </span>
            </>
          ) : null}
        </p>
        <div className="flex flex-wrap gap-2">
          {!surveySubmitted ? (
            isPaid ? (
              <Link
                href={`/survey?counseling_order_id=${order.order_id}`}
                className="rounded-lg bg-[var(--color-primary)] px-3.5 py-2 text-xs font-bold text-white shadow-sm hover:bg-[var(--color-primary-hover)]"
              >
                설문 작성하기
              </Link>
            ) : (
              <span className="text-xs text-slate-500">
                결제 완료 후 설문 작성이 가능합니다.
              </span>
            )
          ) : (
            <>
              {order.survey_id != null ? (
                <button
                  type="button"
                  onClick={() => onViewAnswers(order.survey_id!)}
                  className="rounded-lg border border-zinc-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 shadow-sm hover:bg-slate-50"
                >
                  내가 쓴 설문 보기
                </button>
              ) : null}
              {isCompleted && order.final_pdf_url ? (
                <>
                  <a
                    href={absUrl(order.final_pdf_url)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--color-accent)] px-3.5 py-2 text-xs font-bold text-white shadow-sm hover:bg-[var(--color-accent-hover)]"
                  >
                    <Download className="h-3.5 w-3.5" /> 의견서 다운로드
                  </a>
                  {COUNSELING_BONUS_MATERIALS.map((m) => (
                    <a
                      key={m.path}
                      href={absUrl(m.path)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 shadow-sm hover:bg-slate-50"
                    >
                      <Download className="h-3.5 w-3.5" /> {m.label}
                    </a>
                  ))}
                </>
              ) : !isCompleted ? (
                <span className="rounded-lg bg-slate-100 px-3.5 py-2 text-xs font-bold text-slate-700">
                  검토 중
                </span>
              ) : null}
            </>
          )}
        </div>
      </div>
    </li>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="py-3 flex justify-between items-start gap-4 text-sm">
      <dt className="shrink-0 whitespace-nowrap font-medium text-slate-500">{label}</dt>
      {/* 긴 메일 주소는 오른쪽 정렬로 끊어 보이게(라벨이 "이메/일"로 깨지던 문제) */}
      <dd className="min-w-0 break-all text-right font-semibold text-slate-900">{value}</dd>
    </div>
  );
}

function EditProfileModal({
  me,
  onClose,
  onSaved,
}: {
  me: UserResponse;
  onClose: () => void;
  onSaved: (updated: UserResponse) => void;
}) {
  const isSocial = me.social_provider !== null;
  const [email, setEmail] = useState(me.email);
  const [marketing, setMarketing] = useState(me.marketing_consent === true);
  const [currentPw, setCurrentPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit() {
    setError(null);

    const wantsPwChange = newPw.length > 0 || confirmPw.length > 0;
    if (wantsPwChange) {
      if (isSocial) {
        setError("소셜 로그인 계정은 비밀번호를 변경할 수 없습니다.");
        return;
      }
      if (newPw.length < 8) {
        setError("새 비밀번호는 8자 이상이어야 합니다.");
        return;
      }
      if (newPw !== confirmPw) {
        setError("새 비밀번호가 일치하지 않습니다.");
        return;
      }
      if (!currentPw) {
        setError("현재 비밀번호를 입력해 주세요.");
        return;
      }
    }

    const payload: {
      email?: string;
      current_password?: string;
      new_password?: string;
      marketing_consent?: boolean;
    } = {};
    if (email !== me.email) payload.email = email;
    if (marketing !== (me.marketing_consent === true)) payload.marketing_consent = marketing;
    if (wantsPwChange) {
      payload.current_password = currentPw;
      payload.new_password = newPw;
    }
    if (Object.keys(payload).length === 0) {
      onClose();
      return;
    }

    setSubmitting(true);
    try {
      const updated = await updateMe(payload);
      onSaved(updated);
    } catch (err) {
      const detail = isAxiosError(err)
        ? (err.response?.data as { detail?: string } | undefined)?.detail
        : null;
      setError(detail ?? "수정에 실패했습니다.");
    } finally {
      setSubmitting(false);
    }
  }

  const inputCls =
    "w-full rounded border border-zinc-300 px-3 py-2 text-sm focus:border-[var(--color-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--color-primary)]/20";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={() => !submitting && onClose()}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="font-sans text-lg font-bold text-slate-900">계정 정보 수정</h2>

        <div className="mt-5 space-y-4">
          <div className="space-y-1.5">
            <label className="block text-sm font-medium text-slate-800">이메일</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={inputCls}
            />
          </div>

          {!isSocial ? (
            <div className="space-y-3 border-t border-zinc-200 pt-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                비밀번호 변경 (선택)
              </p>
              <div className="space-y-1.5">
                <label className="block text-sm font-medium text-slate-800">
                  현재 비밀번호
                </label>
                <input
                  type="password"
                  value={currentPw}
                  onChange={(e) => setCurrentPw(e.target.value)}
                  autoComplete="current-password"
                  className={inputCls}
                />
              </div>
              <div className="space-y-1.5">
                <label className="block text-sm font-medium text-slate-800">
                  새 비밀번호
                </label>
                <input
                  type="password"
                  value={newPw}
                  onChange={(e) => setNewPw(e.target.value)}
                  autoComplete="new-password"
                  placeholder="8자 이상"
                  className={inputCls}
                />
              </div>
              <div className="space-y-1.5">
                <label className="block text-sm font-medium text-slate-800">
                  새 비밀번호 확인
                </label>
                <input
                  type="password"
                  value={confirmPw}
                  onChange={(e) => setConfirmPw(e.target.value)}
                  autoComplete="new-password"
                  className={inputCls}
                />
              </div>
            </div>
          ) : (
            <p className="rounded border border-zinc-200 bg-slate-50 px-3 py-2 text-xs text-slate-500">
              소셜 로그인 계정은 비밀번호를 변경할 수 없습니다.
            </p>
          )}

          <label className="flex cursor-pointer items-start gap-2.5 border-t border-zinc-200 pt-4 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={marketing}
              onChange={(e) => setMarketing(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0"
            />
            <span>
              혜택·안내 메일 수신 동의 <span className="text-slate-400">(선택)</span>
              <span className="mt-0.5 block text-xs text-slate-500">
                수료증 등 서비스 이용에 필요한 메일은 동의와 관계없이 발송됩니다.
              </span>
            </span>
          </label>

          {error ? (
            <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </p>
          ) : null}
        </div>

        <div className="mt-6 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="rounded border border-zinc-300 px-4 py-2 text-sm text-slate-700 hover:bg-zinc-50"
          >
            취소
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={submitting}
            className="rounded bg-[var(--color-primary)] px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--color-primary-hover)] disabled:opacity-60"
          >
            {submitting ? "저장 중..." : "저장"}
          </button>
        </div>
      </div>
    </div>
  );
}

function DeactivateRow({ isSocial }: { isSocial: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleConfirm() {
    setSubmitting(true);
    setError(null);
    try {
      await deleteMe(isSocial ? undefined : password);
      router.push("/");
      router.refresh();
    } catch (err) {
      const detail = isAxiosError(err)
        ? (err.response?.data as { detail?: string } | undefined)?.detail
        : null;
      setError(detail ?? "탈퇴에 실패했습니다.");
      setSubmitting(false);
    }
  }

  return (
    <>
      <div className="border-t border-zinc-100 px-6 py-3 text-right">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="text-xs font-medium text-red-600 underline-offset-4 hover:underline"
        >
          회원탈퇴
        </button>
      </div>
      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => !submitting && setOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="font-sans text-lg font-bold text-slate-900">
              정말 탈퇴하시겠습니까?
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              탈퇴 시 수강 내역 및 발급 문서에 접근할 수 없습니다.
              <br />
              계정은 비활성화 처리되며, 동일 아이디로 재가입할 수 없습니다.
            </p>

            {!isSocial ? (
              <div className="mt-5 space-y-1.5">
                <label className="block text-sm font-medium text-slate-800">
                  비밀번호 확인
                </label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoFocus
                  className="w-full rounded border border-zinc-300 px-3 py-2 text-sm focus:border-[var(--color-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--color-primary)]/20"
                />
              </div>
            ) : null}

            {error ? (
              <p className="mt-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                {error}
              </p>
            ) : null}

            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setOpen(false)}
                disabled={submitting}
                className="rounded border border-zinc-300 px-4 py-2 text-sm text-slate-700 hover:bg-zinc-50"
              >
                취소
              </button>
              <button
                type="button"
                onClick={handleConfirm}
                disabled={submitting || (!isSocial && !password)}
                className="rounded bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
              >
                {submitting ? "처리 중..." : "탈퇴하기"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

// ---------- 심리상담 답변 보기 모달 ----------------------------------------

// q2..q6 + 구버전 한글 키 → 표시 라벨
const SURVEY_QUESTION_LABELS: Record<string, string> = {
  q2: "이 사건의 내용",
  q3: "이 사건에서 가장 후회되는 점",
  q4: "이 사건으로 인해 가장 걱정되는 점",
  q5: "추후 재범하지 않기 위해 스스로 노력해야 하는 점",
  q6: "더 하고 싶은 말",
  // 구버전 데이터 호환
  사건내용: "이 사건의 내용",
  후회되는점: "이 사건에서 가장 후회되는 점",
  걱정되는점: "이 사건으로 인해 가장 걱정되는 점",
  재범방지노력: "추후 재범하지 않기 위해 스스로 노력해야 하는 점",
  하고싶은말: "더 하고 싶은 말",
  인적사항: "인적사항",
};

const SURVEY_KEY_ORDER = [
  "personal",
  "q2",
  "q3",
  "q4",
  "q5",
  "q6",
  // 구버전 호환 — 신키와 충돌하지 않도록 뒤에 위치
  "인적사항",
  "사건내용",
  "후회되는점",
  "걱정되는점",
  "재범방지노력",
  "하고싶은말",
];

const PERSONAL_LABELS: Record<string, string> = {
  name: "성명",
  gender: "성별",
  birthdate: "생년월일",
  age: "나이",
  phone: "연락처",
  job: "직업",
  education: "학력",
  family: "가족관계",
  criminal_record: "전과 유무",
  criminal_detail: "전과 내용",
  health: "건강상태",
  military: "병역",
};

const PERSONAL_KEY_ORDER = [
  "name",
  "gender",
  "birthdate",
  "age",
  "phone",
  "job",
  "education",
  "family",
  "criminal_record",
  "criminal_detail",
  "health",
  "military",
];

function SurveyAnswersModal({
  surveyId,
  onClose,
}: {
  surveyId: number;
  onClose: () => void;
}) {
  const [detail, setDetail] = useState<SurveyDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getMySurvey(surveyId)
      .then((d) => !cancelled && setDetail(d))
      .catch(() => !cancelled && setError("설문을 불러오지 못했습니다."));
    return () => {
      cancelled = true;
    };
  }, [surveyId]);

  // 최종 발급 전(검토 중)이면 수정 가능 — /survey/_client.tsx 의 editable
  // 판정 기준과 동일하게 유지할 것.
  const editable =
    detail?.status === "submitted" || detail?.status === "sent_to_staff";

  // 알려진 키부터 정해진 순서로, 그 외 키는 뒤에.
  const orderedEntries: [string, unknown][] = (() => {
    if (!detail) return [];
    const r = detail.responses;
    const known = SURVEY_KEY_ORDER.filter((k) => k in r).map(
      (k) => [k, r[k]] as [string, unknown],
    );
    const unknown = Object.entries(r).filter(
      ([k]) => !SURVEY_KEY_ORDER.includes(k),
    );
    return [...known, ...unknown];
  })();

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between border-b border-zinc-200 px-6 py-4">
          <h2 className="font-sans text-lg font-bold text-[var(--color-primary)]">
            심리상담 설문 응답
          </h2>
          <div className="flex items-center gap-3">
            {editable ? (
              <Link
                href={`/survey?edit=${surveyId}`}
                className="rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 shadow-sm hover:bg-slate-50"
              >
                수정하기
              </Link>
            ) : null}
            <button
              type="button"
              onClick={onClose}
              className="text-sm text-zinc-500 hover:text-zinc-900"
            >
              닫기
            </button>
          </div>
        </header>
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {error ? (
            <p className="text-sm text-red-600">{error}</p>
          ) : !detail ? (
            <p className="text-sm text-slate-500">불러오는 중...</p>
          ) : orderedEntries.length === 0 ? (
            <p className="text-sm text-slate-500">응답이 없습니다.</p>
          ) : (
            <dl className="divide-y divide-zinc-100">
              {orderedEntries.map(([key, value]) => (
                <div key={key} className="py-4 first:pt-0 last:pb-0">
                  <dt className="text-sm font-medium text-slate-500">
                    {key === "personal"
                      ? "인적사항"
                      : SURVEY_QUESTION_LABELS[key] ?? key}
                  </dt>
                  <dd className="mt-1.5 text-base leading-relaxed text-slate-800">
                    {key === "personal" && value && typeof value === "object" ? (
                      <PersonalSummary data={value as Record<string, unknown>} />
                    ) : (
                      <span className="whitespace-pre-wrap">
                        {String(value || "") || (
                          <span className="text-zinc-400">(빈 응답)</span>
                        )}
                      </span>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      </div>
    </div>
  );
}

function PersonalSummary({ data }: { data: Record<string, unknown> }) {
  const entries = PERSONAL_KEY_ORDER
    .filter((k) => data[k] != null && data[k] !== "")
    .map((k) => [k, data[k]] as const);
  const extra = Object.entries(data).filter(
    ([k, v]) =>
      !PERSONAL_KEY_ORDER.includes(k) && v != null && v !== "",
  );
  const all = [...entries, ...extra];
  if (all.length === 0) {
    return <span className="text-zinc-400">(인적사항 미입력)</span>;
  }
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
      {all.map(([k, v]) => (
        <div key={k} className="flex gap-3 text-sm">
          <dt className="w-20 shrink-0 text-slate-500">
            {PERSONAL_LABELS[k] ?? k}
          </dt>
          <dd className="font-medium text-slate-800">{String(v)}</dd>
        </div>
      ))}
    </dl>
  );
}
