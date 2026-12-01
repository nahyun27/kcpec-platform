"use client";

import { PaymentTrustNote } from "@/components/ui/PaymentTrustNote";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { isAxiosError } from "axios";
import {
  createOrderBundle,
  getCourseDetail,
  getPaymentOptions,
  getLegalLetterInfo,
  getMyLawyerPartner,
  tokenStorage,
  verifyLawyerReferralCode,
} from "@/lib/api";
import { getCookie, LAWYER_REFERRAL_COOKIE } from "@/lib/cookies";
import type { CourseDetail } from "@/types/course";
import {
  PAYMENT_METHOD_LABEL,
  type DepositAccount,
  type LawyerPartnerPublic,
  type PaymentMethod,
} from "@/types/order";
import { DepositPanel, useDepositorName } from "@/components/checkout/DepositPanel";
import { counselingDisplayTitle } from "@/types/counseling";
import { LEGAL_LETTER_LABEL, type LegalLetterInfo, type LegalLetterType } from "@/types/legalLetter";
import {
  CheckCircle2,
  ChevronLeft,
  Award,
  ChevronRight,
  Receipt,
  Loader2,
} from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { PaymentMethodIcon } from "@/components/checkout/PaymentMethodIcon";

// 카카오페이/네이버페이는 애초에 제공한 적 없는 결제수단이고, 삼성페이/
// 휴대폰결제는 별도 PG 연동이 아직 안 끝나 지금 선택하면 결제 시도 중
// 에러가 난다 — 실제로 연동 완료되면 하나씩 다시 추가한다(2026-09).
const PAYMENT_METHODS: PaymentMethod[] = ["card", "transfer", "bank_transfer"];
// 묶음결제도 강의 전용 상점(kcpecbs0xp)으로 옮기면서 간편결제를 연다(2026-11).
const EASY_PAY_METHODS: PaymentMethod[] = [
  "kakaopay",
  "naverpay",
  "tosspay",
  "samsungpay",
  "payco",
  "lpay",
  "ssgpay",
];

// sentencing/page.tsx 의 BULK_DISCOUNT_* 와 동일 값 — 여기서는 결제 전 미리보기
// 표시용일 뿐, 실제 금액은 /orders/bundle 서버 응답이 최종 기준.
const BULK_DISCOUNT_THRESHOLD = 100_000;
const BULK_DISCOUNT_AMOUNT = 10_000;
// 2026-11-17 이벤트 종료(서버 orders.BULK_DISCOUNT_ENABLED 와 맞출 것).
const BULK_DISCOUNT_ENABLED = false;

export default function CheckoutBundleClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const coursesParam = searchParams.get("courses") ?? "";
  const courseIds = coursesParam
    .split(",")
    .filter((s) => s !== "")
    .map((s) => Number(s))
    .filter((n) => Number.isFinite(n));
  const [courses, setCourses] = useState<CourseDetail[]>([]);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("card");
  const [easyPay, setEasyPay] = useState(false);
  const [depositAccount, setDepositAccount] = useState<DepositAccount | null>(null);
  const [depositorName, setDepositorName] = useDepositorName();
  useEffect(() => {
    getPaymentOptions()
      .then((o) => {
        setEasyPay(o.easy_pay);
        setDepositAccount(o.deposit);
      })
      .catch(() => {});
  }, []);
  const methods: PaymentMethod[] = depositAccount ? [...PAYMENT_METHODS, "deposit"] : PAYMENT_METHODS;
  const isDeposit = paymentMethod === "deposit";
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [paymentFailMessage, setPaymentFailMessage] = useState<string | null>(null);
  const [letterInfo, setLetterInfo] = useState<LegalLetterInfo | null>(null);
  // 맞춤강의찾기(3단계 '추가상품') 또는 반성문·탄원서 단독 구매 페이지에서
  // 이미 선택해 넘어온 값 — 이 페이지는 확인·결제 전용이라 여기선 바꿀 수
  // 없다(2026-10, "확인 페이지에서 또 선택하게 하면 안 된다" 피드백으로
  // toggleLetter 제거).
  const lettersParam = searchParams.get("letters") ?? "";
  const [selectedLetters] = useState<LegalLetterType[]>(() =>
    lettersParam
      .split(",")
      .filter((s): s is LegalLetterType => s === "repentance" || s === "petition"),
  );

  useEffect(() => {
    getLegalLetterInfo()
      .then(setLetterInfo)
      .catch(() => {});
  }, []);

  // 변호사 사무실 리퍼럴 — 안내받은 추천 코드를 입력해 확인되면 10% 추가
  // 할인(사무실과의 정산 없음). 전체 목록을 보여주면 아무나 골라 할인받을
  // 수 있어, 코드를 아는 사람만 "확인" 버튼으로 검증하는 방식으로 전환
  // (2026-10, 실사용 중 발견된 허점 수정).
  const [lawyerCode, setLawyerCode] = useState("");
  const [verifiedPartner, setVerifiedPartner] = useState<LawyerPartnerPublic | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  async function handleVerifyLawyerCode(codeArg?: string) {
    const code = (codeArg ?? lawyerCode).trim();
    if (!code) return;
    setVerifying(true);
    setVerifyError(null);
    try {
      const partner = await verifyLawyerReferralCode(code);
      setVerifiedPartner(partner);
    } catch {
      setVerifiedPartner(null);
      setVerifyError("유효하지 않은 추천 코드입니다. 다시 확인해 주세요.");
    } finally {
      setVerifying(false);
    }
  }

  function clearLawyerCode() {
    setLawyerCode("");
    setVerifiedPartner(null);
    setVerifyError(null);
  }

  // 변호사 추천 링크(/r/코드)로 가입·로그인한 계정이면 자동으로 채워준다 —
  // 이 페이지는 확인용이라 입력칸 자체는 남겨두되, 직접 타이핑할 필요가
  // 없게 한다. 계정에 연결된 게 없으면(이 브라우저에서 바로 가입하지 않고
  // 예전부터 로그인돼 있던 경우 등) 쿠키 값으로 한 번 더 시도한다. 사용자가
  // 이미 직접 입력을 시작했으면 덮어쓰지 않는다.
  useEffect(() => {
    if (lawyerCode.trim()) return;
    let cancelled = false;
    getMyLawyerPartner()
      .then((mine) => {
        if (cancelled) return;
        if (mine) {
          setLawyerCode(mine.referral_code);
          void handleVerifyLawyerCode(mine.referral_code);
          return;
        }
        const cookieCode = getCookie(LAWYER_REFERRAL_COOKIE);
        if (cookieCode) {
          setLawyerCode(cookieCode);
          void handleVerifyLawyerCode(cookieCode);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 토스 결제창에서 실패/취소 시 failUrl(이 페이지 자체)로 code/message 를
  // 쿼리스트링에 실어 되돌아온다. 예전엔 이걸 그냥 무시해서, 사용자가
  // 왜 결제가 안 됐는지 전혀 모른 채 조용히 결제 폼으로만 돌아왔었다.
  // 다만 인증창을 X로 닫은 "단순 취소"(PAY_PROCESS_CANCELED)는 결제
  // 실패가 아니라 사용자의 정상적인 선택이므로, 이 경우엔 경고성 배너
  // 없이 그냥 조용히 결제 폼으로 돌려보낸다.
  useEffect(() => {
    const failMessage = searchParams.get("message");
    const failCode = searchParams.get("code");
    if (!failMessage && !failCode) return;
    if (failCode !== "PAY_PROCESS_CANCELED") {
      setPaymentFailMessage(failMessage ?? "결제가 취소되었거나 실패했습니다.");
    }
    const params = new URLSearchParams(searchParams.toString());
    params.delete("code");
    params.delete("message");
    params.delete("orderId");
    router.replace(`/checkout/bundle?${params.toString()}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    // 반성문·탄원서만 단독으로 담아 넘어올 수도 있다(2026-10) — 강의가
    // 0개여도 그 자체로는 "잘못된 접근"이 아니다. 둘 다 비어있을 때만 막는다.
    if (courseIds.length === 0 && selectedLetters.length === 0) {
      setError("잘못된 접근입니다. (선택한 상품 없음)");
      setLoading(false);
      return;
    }
    if (!tokenStorage.getAccess()) {
      router.replace(
        `/login?next=${encodeURIComponent(`/checkout/bundle?${searchParams.toString()}`)}`,
      );
      return;
    }
    if (courseIds.length === 0) {
      setCourses([]);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    Promise.all(courseIds.map((id) => getCourseDetail(id)))
      .then((list) => {
        if (!cancelled) setCourses(list);
      })
      .catch((err) => {
        if (cancelled) return;
        // 카드 인증(은행 ARS 등)에 오래 머물다 돌아오면 세션이 만료돼 있을
        // 수 있다 — 이 경우 그냥 에러로 막다른 화면을 보여주지 말고
        // 로그인 후 이 페이지로 되돌아오게 한다.
        if (isAxiosError(err) && err.response?.status === 401) {
          router.replace(
            `/login?next=${encodeURIComponent(`/checkout/bundle?${searchParams.toString()}`)}`,
          );
          return;
        }
        setError("결제 정보를 불러오지 못했습니다.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coursesParam, retryCount]);

  const coursesSubtotal = courses.reduce((sum, c) => sum + c.price, 0);
  const letterTotal = selectedLetters.reduce((sum, t) => {
    if (!letterInfo) return sum;
    return sum + (t === "repentance" ? letterInfo.repentance_price : letterInfo.petition_price);
  }, 0);
  const subtotal = coursesSubtotal + letterTotal;
  const discount =
    BULK_DISCOUNT_ENABLED && subtotal >= BULK_DISCOUNT_THRESHOLD ? BULK_DISCOUNT_AMOUNT : 0;
  const afterBundleDiscount = subtotal - discount;
  const lawyerDiscount = verifiedPartner ? Math.round(afterBundleDiscount * 0.1) : 0;
  const total = afterBundleDiscount - lawyerDiscount;

  // 이 페이지는 확인 전용이라 "선택한 과정"에 강의와 반성문·탄원서를 함께
  // 보여준다(둘 중 하나는 항상 있음 — 위의 "잘못된 접근" 체크가 이미 보장).
  const selectedItemCount = courses.length + selectedLetters.length;
  let _step = 0;
  const stepItems = ++_step;
  const stepPayment = ++_step;
  const stepLawyer = ++_step;

  async function handleCheckout() {
    if (courses.length === 0 && selectedLetters.length === 0) return;
    if (isDeposit && !depositorName.trim()) {
      setPaymentFailMessage("입금자명을 적어 주세요.");
      return;
    }
    setSubmitting(true);
    setPaymentFailMessage(null);
    try {
      const bundle = await createOrderBundle({
        course_ids: courseIds,
        payment_method: paymentMethod,
        legal_letters: selectedLetters,
        lawyer_referral_code: verifiedPartner ? lawyerCode.trim() : null,
        ...(isDeposit ? { depositor_name: depositorName.trim() } : {}),
      });

      // 직접 무통장입금은 토스를 거치지 않는다 — 입금 안내 화면으로.
      if (isDeposit) {
        router.push(`/checkout/pending?bundle_id=${encodeURIComponent(bundle.bundle_id)}`);
        return;
      }

      // 강의 전용 토스 상점 키를 서버가 내려준다(없으면 기본 키).
      const tossClientKey = bundle.toss_client_key ?? process.env.NEXT_PUBLIC_TOSS_CLIENT_KEY;
      if (!tossClientKey) {
        router.push(
          `/checkout/bundle/success?bundle_id=${bundle.bundle_id}&amount=${bundle.total}&simulated=1`,
        );
        return;
      }

      const { loadTossPayments } = await import("@tosspayments/tosspayments-sdk");
      const toss = await loadTossPayments(tossClientKey);
      const widget = toss.payment({ customerKey: `kcpec-bundle-${bundle.bundle_id}` });
      // 카카오페이/네이버페이/삼성페이는 별도 method 가 아니라, method:"CARD" 에
      // card.flowMode:"DIRECT" + card.easyPay:"KAKAOPAY"/"NAVERPAY"/"SAMSUNGPAY" 를
      // 실어 보내는 방식이다(토스 SDK v2 결제창 스펙). 예전엔
      // method:"EASY_PAY" + easyPay:{provider:...} 형태로 보냈는데 이건
      // 이 SDK 버전에 없는 필드라 요청 자체가 즉시 실패하고 있었다
      // (2026-09 발견 — "결제 진행에 실패했습니다" 즉시 에러).
      const easyPayCode =
        paymentMethod === "kakaopay"
          ? "KAKAOPAY"
          : paymentMethod === "naverpay"
            ? "NAVERPAY"
            : paymentMethod === "samsungpay"
              ? "SAMSUNGPAY"
              : paymentMethod === "tosspay"
                ? "TOSSPAY"
                : paymentMethod === "payco"
                  ? "PAYCO"
                  : paymentMethod === "lpay"
                    ? "LPAY"
                    : paymentMethod === "ssgpay"
                      ? "SSG"
                      : undefined;
      // 휴대폰결제/실시간계좌이체는 card 의 easyPay 가 아니라 완전히 다른
      // method 값 — 나머지(카드/카카오/네이버/삼성페이)는 전부 "CARD".
      const tossMethod =
        paymentMethod === "bank_transfer"
          ? "VIRTUAL_ACCOUNT"
          : paymentMethod === "mobile_phone"
            ? "MOBILE_PHONE"
            : paymentMethod === "transfer"
              ? "TRANSFER"
              : "CARD";
      const orderName =
        bundle.items.length > 1
          ? `${counselingDisplayTitle(bundle.items[0].course_title)} 외 ${bundle.items.length - 1}건`
          : counselingDisplayTitle(bundle.items[0].course_title);

      // Toss orderId 형식 요건: 영문/숫자/-/_, 최소 6자 — 체크아웃 페이지와
      // 동일 규칙("KCPEC-BUNDLE-{bundle_id}"). 서버 확인(orders/bundle/toss/confirm)
      // 도 동일 형식으로 Toss confirm API 를 호출하므로 반드시 일치해야 함.
      await widget.requestPayment({
        method: tossMethod,
        amount: { currency: "KRW", value: bundle.total },
        orderId: `KCPEC-BUNDLE-${bundle.bundle_id}`,
        orderName,
        // courses 를 함께 실어 보내 — 카드 인증 중 취소(X) 등으로 승인이
        // 안 된 채 success 페이지로 넘어오는 경우에도, 그 페이지에서 이
        // 체크아웃(같은 강의 선택)으로 되돌아갈 수 있게 하기 위함.
        successUrl: `${window.location.origin}/checkout/bundle/success?courses=${coursesParam}`,
        failUrl: `${window.location.origin}/checkout/bundle?courses=${coursesParam}`,
        ...(easyPayCode ? { card: { flowMode: "DIRECT", easyPay: easyPayCode } } : {}),
        // 에스크로(구매안전) 미사용 — 디지털 강의·서비스라 배송 확인 단계가 없다.
        ...(tossMethod === "VIRTUAL_ACCOUNT" ? { virtualAccount: { useEscrow: false } } : {}),
        ...(tossMethod === "TRANSFER" ? { transfer: { useEscrow: false } } : {}),
      } as unknown as Parameters<typeof widget.requestPayment>[0]);
    } catch (err) {
      // 결제창에서 X 눌러 그냥 닫기만 해도 SDK가 UserCancelError(code:
      // "USER_CANCEL")를 던진다 — 이건 실패가 아니라 사용자의 정상적인
      // 취소라, failUrl 리다이렉트 경로의 PAY_PROCESS_CANCELED와 동일하게
      // 조용히 폼으로 돌아가야 한다. 이걸 걸러내지 않으면 결제창을
      // 열었다 닫기만 해도 매번 "결제에 실패했습니다" 배너가 뜬다
      // (2026-09, 실사용 중 발견).
      const codeOrName = (err as { code?: string; name?: string } | null) ?? {};
      const message = err instanceof Error ? err.message : "";
      const isUserCancel =
        codeOrName.code === "USER_CANCEL" ||
        codeOrName.name === "UserCancelError" ||
        /사용자.*취소|결제창.*닫/.test(message);
      if (isUserCancel) {
        setSubmitting(false);
        return;
      }
      // 강의 조회 실패(치명적, 폼 전체를 에러 화면으로 대체)와 달리 결제
      // 시도 실패(토스 SDK 로드 실패/네트워크 오류 등)는 결제수단을 다시
      // 고를 필요 없이 그 자리에서 재시도할 수 있어야 하므로, 폼을
      // 지워버리는 error 대신 인라인 배너(paymentFailMessage)로 보여준다
      // (2026-09, 버그 감사 중 발견).
      const detail = isAxiosError(err)
        ? (err.response?.data as { detail?: string } | undefined)?.detail
        : null;
      setPaymentFailMessage(detail ?? "결제 진행에 실패했습니다.");
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <Loader2 className="h-10 w-10 animate-spin text-[var(--color-accent)]" />
          <p className="text-sm font-medium text-slate-500">결제 정보를 준비 중입니다...</p>
        </div>
      </div>
    );
  }
  if (error || (courses.length === 0 && selectedLetters.length === 0)) {
    return (
      <div className="mx-auto max-w-4xl px-6 py-20">
        <div className="rounded-2xl border border-red-200 bg-red-50 p-8 text-center text-red-600 shadow-sm">
          <p className="text-lg font-semibold">{error ?? "오류가 발생했습니다."}</p>
          <div className="mt-6 flex justify-center gap-3">
            <button
              type="button"
              onClick={() => {
                setError(null);
                setRetryCount((n) => n + 1);
              }}
              className="rounded-lg bg-red-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-red-700"
            >
              다시 시도
            </button>
            <Link
              href="/sentencing"
              className="rounded-lg border border-red-200 bg-white px-5 py-2.5 text-sm font-bold text-red-600 hover:bg-red-50"
            >
              강의 추천으로 돌아가기
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 pb-24">
      <div className="bg-white pt-10 md:pt-16 relative z-10 border-b border-slate-100">
        <div className="mx-auto max-w-5xl px-6">
          <Link
            href="/sentencing"
            className="mb-6 inline-flex items-center gap-2 text-sm font-medium text-slate-500 transition-colors hover:text-[var(--color-primary)]"
          >
            <ChevronLeft className="h-4 w-4" />
            다시 추천받기
          </Link>

          <PageHeader
            title="수강 신청·결제"
            subtitle="Enroll & Pay"
            icon={<Award className="h-3.5 w-3.5" />}
            description={
              <>
                선택하신{" "}
                <span className="font-semibold text-slate-700">항목 {selectedItemCount}건</span>을
                함께 결제합니다. 결제 완료 즉시 마이페이지에서 전부 수강을
                시작할 수 있습니다.
              </>
            }
          />
        </div>
      </div>

      <div className="mx-auto max-w-5xl px-6 pt-8 md:pt-12">
        {paymentFailMessage ? (
          <div className="mb-8 flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            <div className="flex-1">
              <p className="font-bold">결제에 실패했습니다</p>
              <p className="mt-0.5">{paymentFailMessage} 다시 시도해 주세요.</p>
            </div>
            <button
              type="button"
              onClick={() => setPaymentFailMessage(null)}
              className="shrink-0 text-xs font-bold text-red-500 hover:text-red-700"
            >
              닫기
            </button>
          </div>
        ) : null}
        <div className="grid grid-cols-1 gap-12 lg:grid-cols-12">
          <div className="space-y-12 lg:col-span-8">
            <section>
              <div className="mb-6 flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--color-primary)] text-sm font-bold text-white">
                  {stepItems}
                </div>
                <h2 className="font-sans text-xl font-bold text-slate-900">선택한 과정</h2>
              </div>
              <ul className="space-y-3">
                {courses.map((c) => (
                  <li
                    key={`course-${c.id}`}
                    className="flex items-center justify-between rounded-xl border border-zinc-200 bg-white px-5 py-4"
                  >
                    <span className="font-bold text-slate-800">
                      {counselingDisplayTitle(c.title)}
                    </span>
                    <span className="font-bold text-slate-600">
                      {c.price.toLocaleString()}원
                    </span>
                  </li>
                ))}
                {selectedLetters.map((t) => (
                  <li
                    key={`letter-${t}`}
                    className="flex items-center justify-between rounded-xl border border-zinc-200 bg-white px-5 py-4"
                  >
                    <span className="font-bold text-slate-800">
                      {LEGAL_LETTER_LABEL[t]} 작성
                    </span>
                    <span className="font-bold text-slate-600">
                      {(t === "repentance"
                        ? letterInfo?.repentance_price
                        : letterInfo?.petition_price
                      )?.toLocaleString() ?? 0}
                      원
                    </span>
                  </li>
                ))}
              </ul>
            </section>

            <section>
              <div className="mb-6 flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--color-primary)] text-sm font-bold text-white">
                  {stepPayment}
                </div>
                <h2 className="font-sans text-xl font-bold text-slate-900">결제 수단</h2>
              </div>
              <div className={`grid gap-3 ${methods.length > 3 ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3"}`}>
                {methods.map((m) => {
                  const selected = paymentMethod === m;
                  return (
                    <label
                      key={m}
                      className={`relative flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 p-4 text-center transition-all duration-200 ${
                        selected
                          ? "border-[var(--color-primary)] bg-[var(--color-primary)]/5 text-[var(--color-primary)] shadow-sm"
                          : "border-zinc-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50"
                      }`}
                    >
                      <input
                        type="radio"
                        name="payment_method"
                        value={m}
                        checked={selected}
                        onChange={() => setPaymentMethod(m)}
                        className="sr-only"
                      />
                      <PaymentMethodIcon method={m} selected={selected} />
                      <span className="text-sm font-bold">{PAYMENT_METHOD_LABEL[m]}</span>
                      {selected && (
                        <div className="absolute top-2 right-2 text-[var(--color-primary)]">
                          <CheckCircle2 className="h-4 w-4" />
                        </div>
                      )}
                    </label>
                  );
                })}
              </div>

              {isDeposit && depositAccount ? (
                <DepositPanel
                  account={depositAccount}
                  depositorName={depositorName}
                  onDepositorNameChange={setDepositorName}
                />
              ) : null}

              {easyPay ? (
                <div className="mt-6">
                  <p className="mb-3 text-sm font-bold text-slate-500">간편결제</p>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    {EASY_PAY_METHODS.map((m) => {
                      const selected = paymentMethod === m;
                      return (
                        <label
                          key={m}
                          className={`flex cursor-pointer items-center gap-2.5 rounded-xl border-2 px-3 py-3 transition-all duration-200 ${
                            selected
                              ? "border-[var(--color-primary)] bg-[var(--color-primary)]/5 text-[var(--color-primary)] shadow-sm"
                              : "border-zinc-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50"
                          }`}
                        >
                          <input
                            type="radio"
                            name="payment_method"
                            value={m}
                            checked={selected}
                            onChange={() => setPaymentMethod(m)}
                            className="sr-only"
                          />
                          <PaymentMethodIcon method={m} selected={selected} />
                          <span className="min-w-0 flex-1 truncate text-sm font-bold">
                            {PAYMENT_METHOD_LABEL[m]}
                          </span>
                          {selected ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : null}
                        </label>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </section>

            <section>
              <div className="mb-6 flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--color-primary)] text-sm font-bold text-white">
                  {stepLawyer}
                </div>
                <h2 className="font-sans text-xl font-bold text-slate-900">
                  변호사 사무실 추천 코드{" "}
                  <span className="text-sm font-medium text-zinc-400">(선택, 10% 할인)</span>
                </h2>
              </div>
              <p className="mb-4 text-sm text-slate-500">
                담당 변호사 사무실로부터 추천 코드를 안내받으셨다면 입력해 주세요. 확인되면
                10% 할인이 자동으로 적용됩니다.
              </p>
              {verifiedPartner ? (
                <div className="flex items-center justify-between gap-3 rounded-xl border-2 border-[var(--color-primary)] bg-[var(--color-primary)]/5 px-4 py-3">
                  <span className="flex items-center gap-2 text-sm font-semibold text-slate-800">
                    <CheckCircle2 className="h-4 w-4 text-[var(--color-primary)]" />
                    {verifiedPartner.law_firm_name} {verifiedPartner.lawyer_name} 변호사님 소개
                    확인됨
                  </span>
                  <button
                    type="button"
                    onClick={clearLawyerCode}
                    className="shrink-0 text-xs font-semibold text-zinc-400 hover:text-zinc-600"
                  >
                    취소
                  </button>
                </div>
              ) : (
                <div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={lawyerCode}
                      onChange={(e) => {
                        setLawyerCode(e.target.value);
                        setVerifyError(null);
                      }}
                      placeholder="추천 코드 입력"
                      className="flex-1 rounded-xl border-2 border-zinc-200 bg-white px-4 py-3 text-sm focus:border-[var(--color-primary)] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => handleVerifyLawyerCode()}
                      disabled={verifying || !lawyerCode.trim()}
                      className="shrink-0 rounded-xl border-2 border-[var(--color-primary)] px-4 text-sm font-bold text-[var(--color-primary)] hover:bg-[var(--color-primary)]/5 disabled:opacity-50"
                    >
                      {verifying ? "확인 중..." : "확인"}
                    </button>
                  </div>
                  {verifyError ? (
                    <p className="mt-2 text-xs font-medium text-red-500">{verifyError}</p>
                  ) : null}
                </div>
              )}
            </section>
          </div>

          <div className="lg:col-span-4">
            <div className="sticky top-28 overflow-hidden rounded-3xl border border-zinc-200 bg-white shadow-xl shadow-slate-200/50">
              <div className="bg-slate-900 px-6 py-4">
                <h3 className="font-sans text-lg font-bold text-white flex items-center gap-2">
                  <Receipt className="h-5 w-5 text-white" /> 결제 요약
                </h3>
              </div>

              <div className="p-6">
                <div className="mb-6 space-y-2 text-sm text-slate-600">
                  {courses.map((c) => (
                    <div key={c.id} className="flex justify-between gap-3 pb-2">
                      <span className="min-w-0 truncate font-medium text-slate-500">
                        {counselingDisplayTitle(c.title)}
                      </span>
                      <span className="shrink-0 font-bold text-slate-900">
                        {c.price.toLocaleString()}원
                      </span>
                    </div>
                  ))}
                  {selectedLetters.map((t) => (
                    <div key={t} className="flex justify-between gap-3 pb-2">
                      <span className="min-w-0 truncate font-medium text-slate-500">
                        {LEGAL_LETTER_LABEL[t]} 작성
                      </span>
                      <span className="shrink-0 font-bold text-slate-900">
                        {(t === "repentance"
                          ? letterInfo?.repentance_price
                          : letterInfo?.petition_price
                        )?.toLocaleString() ?? 0}
                        원
                      </span>
                    </div>
                  ))}
                  <div className="flex justify-between border-t border-zinc-100 pt-4">
                    <span className="font-medium text-slate-500">소계</span>
                    <span className="font-bold text-slate-900">
                      {subtotal.toLocaleString()}원
                    </span>
                  </div>
                  {discount > 0 ? (
                    <div className="flex justify-between pb-2">
                      <span className="font-medium text-[var(--color-accent)]">
                        10만원 이상 할인
                      </span>
                      <span className="font-bold text-[var(--color-accent)]">
                        -{discount.toLocaleString()}원
                      </span>
                    </div>
                  ) : null}
                  {lawyerDiscount > 0 ? (
                    <div className="flex justify-between pb-2">
                      <span className="font-medium text-[var(--color-accent)]">
                        변호사 소개 할인 10%
                      </span>
                      <span className="font-bold text-[var(--color-accent)]">
                        -{lawyerDiscount.toLocaleString()}원
                      </span>
                    </div>
                  ) : null}
                  <div className="flex justify-between pb-2">
                    <span className="font-medium text-slate-500">결제 수단</span>
                    <span className="font-bold text-slate-900">
                      {PAYMENT_METHOD_LABEL[paymentMethod]}
                    </span>
                  </div>
                </div>

                <div className="mb-6 rounded-xl bg-slate-50 p-4 border border-slate-100">
                  <div className="flex flex-col gap-1">
                    <span className="text-sm font-bold text-slate-700">총 결제 금액</span>
                    <span className="font-sans text-3xl font-black text-[var(--color-primary)]">
                      {total.toLocaleString()}
                      <span className="text-base font-bold text-slate-500 ml-1">원</span>
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleCheckout}
                  disabled={submitting}
                  className="group relative flex w-full items-center justify-center gap-2 overflow-hidden rounded-xl bg-[var(--color-primary)] py-4 font-bold text-white shadow-lg shadow-[var(--color-primary)]/20 transition-all hover:-translate-y-0.5 hover:bg-[var(--color-primary-hover)] hover:shadow-xl hover:shadow-[var(--color-primary)]/30 disabled:opacity-60 disabled:hover:translate-y-0"
                >
                  {submitting ? (
                    <span className="flex items-center gap-2">
                      <Loader2 className="h-5 w-5 animate-spin" />
                      처리 중...
                    </span>
                  ) : (
                    <>
                      <span>
                        {isDeposit
                          ? `${total.toLocaleString()}원 무통장입금 신청`
                          : `${total.toLocaleString()}원 결제하기`}
                      </span>
                      <ChevronRight className="h-5 w-5 transition-transform group-hover:translate-x-1" />
                    </>
                  )}
                </button>
                {isDeposit ? null : <PaymentTrustNote className="mt-3 justify-center" />}

                {!process.env.NEXT_PUBLIC_TOSS_CLIENT_KEY ? (
                  <p className="mt-4 text-center text-xs font-medium text-amber-600 bg-amber-50 rounded-lg py-2">
                    개발 모드 (토스 클라이언트 키 미설정)
                  </p>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
