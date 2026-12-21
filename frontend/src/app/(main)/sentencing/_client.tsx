"use client";

import { courseDisplayTitle } from "@/lib/courseTitle";
import { Stars } from "@/components/reviews/Stars";
import { MIN_REVIEWS_TO_SHOW, formatAverage, useReviewSummary } from "@/components/reviews/reviewSummary";
import type { ReviewSummary } from "@/types/community";
import type { CoPurchaseRate } from "@/lib/api";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  Check,
  FileText,
  Lightbulb,
  Loader2,
  Scale,
  Sparkles,
  Users,
} from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { getApplicantCounts, getCoPurchaseRates, getCounselingCourses, getCourses, getLegalLetterInfo, getMyEnrollments, tokenStorage } from "@/lib/api";
import { useDialog } from "@/components/ui/DialogProvider";
import { LEGAL_LETTER_LABEL, type LegalLetterInfo, type LegalLetterType } from "@/types/legalLetter";

const LETTER_TYPES: LegalLetterType[] = ["repentance", "petition"];

// ---------- 강의 카탈로그 -----------------------------------------------------
//
// 여기 가격은 서버 가격을 불러오기 전까지만 쓰는 기본값이다 — 화면에는
// 관리자 페이지에서 바꾼 실제 가격(livePrices)이 덮어써져 표시된다(2026-10).

type CourseId =
  | "law" // 준법의식 강화 (1단계 맨 위, 기본 체크 — 해제 가능)
  // ---- 메인 강의 (Page 1) ----
  | "drunk" // 음주운전 예방
  | "sex" // 성범죄 예방
  | "prostitution" // 성매매 예방
  | "digital_sex" // 디지털 성범죄 예방
  | "drug" // 마약 예방
  | "gambling" // 도박 및 도박개장 예방
  | "phishing" // 피싱범죄 예방
  | "property" // 사기횡령배임 등 재산범죄 예방
  | "stalking" // 스토킹범죄 예방
  | "school" // 학교폭력 예방
  | "violence" // 폭력범죄 예방교육
  | "youth" // 청소년범죄예방교육
  | "driving_habit" // 운전습관·도로교통법 교육
  | "defamation" // 명예훼손·모욕 예방 교육
  // ---- 추가 강의 (Page 2) ----
  | "anger" // 분노 조절·감정 통제 교육
  | "alcohol" // 알코올·중독 습관 교정 교육
  | "economy" // 경제 관념·사행성 방지 교육
  | "life_manners" // 생활예절교육
  | "digital_ethics" // 디지털 저작권·정보통신 윤리 교육
  | "privacy" // 개인정보 보호·사이버 금융 범죄 예방
  | "parenting" // 보호자 양육 윤리·예방 교육
  | "public_official" // 공무원 윤리 교육
  | "business_ethics" // 비즈니스·직장 내 윤리 교육
  | "org_school_ethics" // 단체·학교 내 윤리 교육
  // ---- 상담 (Page 3) ----
  | "counseling" // 심리상담 의견서 - 기본(서면) (독립 구매)
  | "counseling_phone"; // 심리상담 의견서 - 심화(전화) (독립 구매)

type CourseInfo = {
  id: CourseId;
  name: string;
  price: number;
};

const COURSES: Record<CourseId, CourseInfo> = {
  law: { id: "law", name: "준법의식 강화", price: 22_000 },

  drunk: { id: "drunk", name: "음주운전 예방", price: 44_000 },
  sex: { id: "sex", name: "성범죄 예방", price: 44_000 },
  prostitution: { id: "prostitution", name: "성매매 예방", price: 44_000 },
  digital_sex: { id: "digital_sex", name: "디지털 성범죄 예방", price: 44_000 },
  drug: { id: "drug", name: "마약 예방", price: 44_000 },
  gambling: { id: "gambling", name: "도박 및 도박개장 예방", price: 44_000 },
  phishing: { id: "phishing", name: "피싱범죄 예방", price: 44_000 },
  property: { id: "property", name: "사기횡령배임 등 재산범죄 예방", price: 44_000 },
  stalking: { id: "stalking", name: "스토킹범죄 예방", price: 44_000 },
  school: { id: "school", name: "학교폭력 예방", price: 44_000 },
  violence: { id: "violence", name: "폭력범죄 예방교육", price: 44_000 },
  youth: { id: "youth", name: "청소년범죄예방교육", price: 44_000 },
  driving_habit: { id: "driving_habit", name: "운전습관·도로교통법 교육", price: 44_000 },
  defamation: { id: "defamation", name: "명예훼손·모욕 예방 교육", price: 44_000 },

  anger: { id: "anger", name: "분노 조절·감정 통제 교육", price: 22_000 },
  alcohol: { id: "alcohol", name: "알코올·중독 습관 교정 교육", price: 22_000 },
  economy: { id: "economy", name: "경제 관념·사행성 방지 교육", price: 22_000 },
  life_manners: { id: "life_manners", name: "생활예절교육", price: 22_000 },
  digital_ethics: { id: "digital_ethics", name: "디지털 저작권·정보통신 윤리 교육", price: 33_000 },
  privacy: { id: "privacy", name: "개인정보 보호·사이버 금융 범죄 예방", price: 33_000 },
  parenting: { id: "parenting", name: "보호자 양육 윤리·예방 교육", price: 33_000 },
  public_official: { id: "public_official", name: "공무원 윤리 교육", price: 33_000 },
  business_ethics: { id: "business_ethics", name: "비즈니스·직장 내 윤리 교육", price: 33_000 },
  org_school_ethics: { id: "org_school_ethics", name: "단체·학교 내 윤리 교육", price: 33_000 },

  counseling: { id: "counseling", name: "심리상담 의견서(서면)", price: 77_000 },
  counseling_phone: { id: "counseling_phone", name: "심화 상담(전화)", price: 270_000 },
};

// 백엔드 강의명(Course.title) → 이 페이지의 CourseId 역매핑. 이미 구매해
// 수강기간이 남아있는 강의를 다시 담지 못하게 막는 데 사용(심리상담은
// 반복 구매가 정상 시나리오라 제외 — counseling_purchase.py 참고).
const COURSE_ID_BY_TITLE: Record<string, CourseId> = Object.fromEntries(
  Object.values(COURSES)
    .filter((c) => c.id !== "counseling" && c.id !== "counseling_phone")
    .map((c) => [c.name, c.id]),
);

// 심리상담 CourseId → 백엔드 Course.title 매핑 (counseling_purchase.py 의
// TITLE_BY_TYPE 과 반드시 동일하게 유지할 것).
const COUNSELING_BACKEND_TITLE: Record<"counseling" | "counseling_phone", string> = {
  counseling: "기본 프로그램",
  counseling_phone: "전화 심화상담",
};

// ---------- Page 1: 메인 강의 --------------------------------------------------
// "기타" 는 특정 CourseId 로 매핑되지 않아 별도 boolean(etcSelected)으로 관리.

// 1단계 맨 위 — 어떤 사건이든 권하는 기본 강의(기본 체크, 해제 가능).
const LAW_CARD: { id: CourseId; description: string } = {
  id: "law",
  description: "어떤 사건이든 함께 듣는 기본 과정",
};

// 강의 전체보기 페이지와 동일한 순서로 맞춤(2026-09).
const MAIN_CARDS: { id: CourseId; description: string }[] = [
  { id: "drunk", description: "음주·약물 운전 적발" },
  { id: "sex", description: "성추행, 성폭력" },
  { id: "prostitution", description: "성매매 알선·이용" },
  { id: "digital_sex", description: "불법촬영 및 유포, 몰카, 딥페이크 등" },
  { id: "stalking", description: "스토킹·접근금지 위반" },
  { id: "drug", description: "투약·소지·유통" },
  { id: "gambling", description: "도박·도박개장·사설사이트" },
  { id: "phishing", description: "보이스피싱, 대포통장 등" },
  { id: "property", description: "사기·횡령·배임 등 재산범죄" },
  { id: "violence", description: "폭행, 상해 등 일반 폭력" },
  { id: "defamation", description: "온·오프라인 명예훼손·모욕" },
  { id: "school", description: "교내 폭력·따돌림" },
  { id: "youth", description: "소년 사건, 청소년 재범방지" },
  { id: "driving_habit", description: "무면허, 난폭운전, 도로교통법 위반 등" },
];

// ---------- Page 2: 추가 강의 + 추천 알고리즘 ----------------------------------
//
// 메인 강의 선택 → 함께 준비하면 좋은 추가 강의를 추천 배지로 표시.
// (임상적/법적 근거가 아니라 사건 성격상 관련성이 높은 항목을 안내하는
// 참고용 추천이며, 최종 선택은 사용자가 직접 함.)

const ADDON_CARDS: { id: CourseId; description: string }[] = [
  { id: "anger", description: "분노·충동 조절 훈련 프로그램" },
  { id: "alcohol", description: "음주·약물 등 중독 습관 교정" },
  { id: "economy", description: "사행성 근절 및 준법 경제관념 확립" },
  { id: "life_manners", description: "사회생활 예절 및 대인관계 기본 소양" },
  { id: "digital_ethics", description: "디지털 저작권 및 정보통신 준법의식" },
  { id: "privacy", description: "개인정보 보호 및 사이버 금융범죄 예방" },
  { id: "parenting", description: "보호자로서의 양육 윤리 및 책임" },
  { id: "public_official", description: "공직자 윤리의식 및 청렴 실천" },
  { id: "business_ethics", description: "직장 내 괴롭힘 예방 및 조직문화" },
  { id: "org_school_ethics", description: "단체·학교 조직 내 윤리 규범" },
];

const RECOMMENDATIONS: Partial<Record<CourseId, CourseId[]>> = {
  drunk: ["alcohol"],
  digital_sex: ["digital_ethics", "privacy"],
  drug: ["alcohol"],
  gambling: ["economy"],
  phishing: ["privacy", "digital_ethics"],
  property: ["economy", "business_ethics"],
  stalking: ["anger"],
  school: ["anger", "org_school_ethics"],
  violence: ["anger"],
  youth: ["parenting", "org_school_ethics"],
  defamation: ["anger", "digital_ethics"],
};

// ---------- Page 3: 심리상담 Y/N -----------------------------------------------

const COUNSELING_QUESTION = "심리상담 의견서가 필요하신가요?";

// 프로모션: 활성(체크 해제 안 한) 강의 합계가 일정 금액 이상이면 정액 할인.
// TODO: 프로모션 종료/변경 시 이 두 값만 고치면 됨.
const BULK_DISCOUNT_THRESHOLD = 100_000;
const BULK_DISCOUNT_AMOUNT = 10_000;
// 2026-11-17 이벤트 종료(서버 orders.BULK_DISCOUNT_ENABLED 와 맞출 것).
const BULK_DISCOUNT_ENABLED = false;

// 심리상담 의견서 구매 시 "함께 제공"되는 부가 자료 — 결제 전이라 다운로드
// 링크는 없고, 어떤 게 포함되는지 안내용 목록으로만 노출.
const COUNSELING_BONUS_ITEMS = [
  "자기성찰 리포트",
  "교육이수 소감문",
  "CBT 기반 재범방지 자가진단 검사지",
  "맞춤형 양형자료 준비 가이드북",
];

// 발급 서류 목록 항목에 마우스를 올리면 보여줄 미리보기 — 실제 발급 양식
// 예시 이미지(첫 페이지) + 짧은 설명. 문서명 문자열에 매칭되는 첫 항목을 사용.
const DOC_PREVIEWS: { match: (name: string) => boolean; srcs: string[]; desc: string }[] = [
  {
    match: (n) => n.includes("수료증"),
    srcs: ["/images/sample-certificate.png", "/images/sample-pledge.png"],
    desc: "강의를 수료하면 수료증과 서약서가 함께 발급됩니다.",
  },
  {
    match: (n) => n.includes("심리상담"),
    srcs: ["/images/sample-counseling.png"],
    desc: "전문 상담사가 작성하는 심리상담 의견서 예시입니다.",
  },
  {
    match: (n) => n === "자기성찰 리포트",
    srcs: ["/images/sample-self-reflection.png"],
    desc: "심리상담 진행 시 함께 제공되는 자기성찰 리포트입니다.",
  },
  {
    match: (n) => n === "교육이수 소감문",
    srcs: ["/images/sample-completion-note.png"],
    desc: "교육 이수 후 느낀 점과 다짐을 정리한 확인서입니다.",
  },
  {
    match: (n) => n === "CBT 기반 재범방지 자가진단 검사지",
    srcs: ["/images/sample-cbt-checklist.png"],
    desc: "인지행동치료(CBT) 관점에서 재범 관련 요인을 점검하는 자가진단 검사지입니다.",
  },
  {
    match: (n) => n === "맞춤형 양형자료 준비 가이드북",
    srcs: ["/images/sample-guidebook.png"],
    desc: "양형자료 준비 방법을 안내하는 가이드북 표지입니다.",
  },
  {
    match: (n) => n === "반성문 작성",
    srcs: ["/images/sample-repentance.png"],
    desc: "질문에 답하면 작성해 드리는 반성문 예시입니다(가상 인물).",
  },
  {
    match: (n) => n === "탄원서 작성",
    srcs: ["/images/sample-petition.png"],
    desc: "질문에 답하면 작성해 드리는 탄원서 예시입니다(가상 인물).",
  },
];

function getDocPreview(name: string) {
  return DOC_PREVIEWS.find((p) => p.match(name)) ?? null;
}

// ---------- 페이지 ------------------------------------------------------------

type Step = 1 | 2 | 3 | 4;

export default function SentencingPage() {
  const router = useRouter();
  const dialog = useDialog();
  const [step, _setStep] = useState<Step>(1);
  function setStep(next: Step | ((s: Step) => Step)) {
    _setStep(next);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // Page 1
  const [selectedMain, setSelectedMain] = useState<Set<CourseId>>(new Set());
  const [etcSelected, setEtcSelected] = useState(false);
  // 준법의식 강화 — 어떤 사건이든 권하는 기본 강의라 처음부터 체크해 두되,
  // 고객이 원하면 해제할 수 있다(2026-11, 예전엔 항상 포함·해제 불가였고
  // 1단계 목록에도 없어서 왜 담겼는지 알기 어려웠음).
  const [lawSelected, setLawSelected] = useState(true);
  const [checkingOut, setCheckingOut] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  // Page 2
  const [selectedAddon, setSelectedAddon] = useState<Set<CourseId>>(new Set());
  // Page 3
  const [counselingAnswer, setCounselingAnswer] = useState<"Y" | "N" | "">("");
  // 서면/전화 복수 선택 가능 — 둘 다 선택하면 두 상담 모두 같은 묶음결제에
  // 포함된다(2026-09, 예전엔 단일 선택만 가능했음).
  const [counselingTypes, setCounselingTypes] = useState<Set<"basic" | "phone">>(
    new Set(["basic"]),
  );
  // Page 3 — 반성문·탄원서(추가상품, 선택) — 심리상담 질문 바로 아래에 노출.
  const [letterInfo, setLetterInfo] = useState<LegalLetterInfo | null>(null);
  const [selectedLetters, setSelectedLetters] = useState<Set<LegalLetterType>>(new Set());
  useEffect(() => {
    getLegalLetterInfo()
      .then(setLetterInfo)
      .catch(() => {});
  }, []);
  function toggleLetter(t: LegalLetterType) {
    setSelectedLetters((prev) => {
      const next = new Set(prev);
      if (next.has(t)) next.delete(t);
      else next.add(t);
      return next;
    });
  }
  // Page 4 — 개별 해제 (추천에서 빠지진 않고 회색 처리)
  const [disabledCourses, setDisabledCourses] = useState<Set<CourseId>>(
    new Set(),
  );
  // 이미 결제 완료 + 수강기간이 남은 강의 — 다시 담아 결제하면 백엔드가
  // 어차피 거부하지만(중복 결제 방지), 프런트에서 애초에 선택을 막아야
  // 사용자가 골랐다가 결제 단계에서야 막히는 걸 방지할 수 있다
  // (2026-09, 실사용 중 발견).
  // 관리자 페이지에서 바꾼 실제 가격 — 불러오기 전/실패 시엔 COURSES 기본값.
  const [livePrices, setLivePrices] = useState<Partial<Record<CourseId, number>>>({});
  // 「○○○명 신청」 딱지 — 못 불러오면 딱지만 안 보인다.
  const [applicants, setApplicants] = useState<{ law: number; counseling: number } | null>(null);
  useEffect(() => {
    getApplicantCounts()
      .then(setApplicants)
      .catch(() => setApplicants(null));
  }, []);
  // 2단계 「○○ 신청자의 NN%가 함께 신청」 — 실제 결제 기준, 낮으면 서버가 안 보냄.
  const [coRates, setCoRates] = useState<CoPurchaseRate[]>([]);
  useEffect(() => {
    getCoPurchaseRates()
      .then(setCoRates)
      .catch(() => setCoRates([]));
  }, []);
  useEffect(() => {
    let cancelled = false;
    Promise.all([getCourses(), getCounselingCourses()])
      .then(([courses, counseling]) => {
        if (cancelled) return;
        const next: Partial<Record<CourseId, number>> = {};
        for (const c of courses) {
          const id = COURSE_ID_BY_TITLE[c.title];
          if (id) next[id] = c.price;
        }
        for (const id of ["counseling", "counseling_phone"] as const) {
          const c = counseling.find((x) => x.title === COUNSELING_BACKEND_TITLE[id]);
          if (c) next[id] = c.price;
        }
        setLivePrices(next);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  const catalog = useMemo(
    () =>
      Object.fromEntries(
        (Object.keys(COURSES) as CourseId[]).map((id) => [
          id,
          { ...COURSES[id], price: livePrices[id] ?? COURSES[id].price },
        ]),
      ) as Record<CourseId, CourseInfo>,
    [livePrices],
  );

  const [ownedCourseIds, setOwnedCourseIds] = useState<Set<CourseId>>(new Set());
  // 예전에 구매했지만 수강기간이 만료된 강의 — 재구매 자체는 막지 않지만
  // (수강기간 만료 후 재결제는 정상 시나리오), 모르고 또 결제하는 일이
  // 없도록 "이전에 구매한 이력이 있다"는 걸 배지로 알려준다.
  const [expiredCourseIds, setExpiredCourseIds] = useState<Set<CourseId>>(new Set());

  useEffect(() => {
    if (!tokenStorage.getAccess()) return;
    let cancelled = false;
    getMyEnrollments()
      .then((enrollments) => {
        if (cancelled) return;
        const now = Date.now();
        const owned = new Set<CourseId>();
        const expired = new Set<CourseId>();
        for (const e of enrollments) {
          const isActive = e.expires_at === null || new Date(e.expires_at).getTime() > now;
          const id = COURSE_ID_BY_TITLE[e.course_title];
          if (!id) continue;
          if (isActive) owned.add(id);
          else expired.add(id);
        }
        setOwnedCourseIds(owned);
        setExpiredCourseIds(expired);
        // 준법의식 강화는 기본으로 체크돼 있다. 이미 들은 손님은 모르고 또 결제하지
        // 않게 체크를 풀어 둔다 — 다시 듣고 싶으면 직접 고르면 된다(2026-12).
        if (owned.has("law") || expired.has("law")) setLawSelected(false);
      })
      .catch(() => {
        /* 조회 실패해도 선택 자체는 계속 가능해야 하므로 조용히 무시 —
           중복 결제는 어차피 백엔드가 최종적으로 막아준다. */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // 뭔가 선택했거나 첫 단계를 넘어갔으면 "진행 중"으로 본다 — 이 상태에서
  // 새로고침/탭 닫기/다른 메뉴로 이동하면 전부 초기화되므로 확인창을 띄운다.
  const hasProgress = step > 1 || selectedMain.size > 0 || etcSelected;

  useEffect(() => {
    if (!hasProgress) return;

    function handleBeforeUnload(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = "";
    }
    window.addEventListener("beforeunload", handleBeforeUnload);

    // 헤더 메뉴 등 앱 내부 링크 클릭은 beforeunload 가 안 걸리므로(SPA
    // 이동이라 실제 페이지 unload 가 아님) 클릭을 캡처 단계에서 가로채서
    // 직접 확인창을 띄운다.
    function handleClickCapture(e: MouseEvent) {
      const anchor = (e.target as HTMLElement | null)?.closest?.(
        "a[href]",
      ) as HTMLAnchorElement | null;
      if (!anchor) return;
      if (
        anchor.target === "_blank" ||
        anchor.hasAttribute("download") ||
        anchor.origin !== window.location.origin ||
        anchor.pathname === window.location.pathname
      ) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      const destination = `${anchor.pathname}${anchor.search}${anchor.hash}`;
      dialog
        .confirm("지금 나가시면 선택하신 내용이 모두 초기화됩니다. 이동하시겠습니까?")
        .then((confirmed) => {
          if (confirmed) router.push(destination);
        });
    }
    document.addEventListener("click", handleClickCapture, true);

    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
      document.removeEventListener("click", handleClickCapture, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasProgress]);

  // 강의가 선택 목록에서 완전히 빠질 때, Page4 에서 남아있던 개별 해제
  // 기록도 같이 지운다. 안 지우면: (1)해제 → (2)Page1/2 에서 그 강의를
  // 선택 해제했다가 다시 선택 → (3)방금 새로 고른 강의인데 사이드바엔
  // 예전 해제 기록 때문에 비활성으로 나오는 버그가 생김.
  function pruneDisabled(id: CourseId) {
    setDisabledCourses((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }

  // (2026-12) 이미 수강한 강의도 다시 고를 수 있다 — 표시만 하고 막지 않는다.
  function toggleMain(id: CourseId) {
    setSelectedMain((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
        pruneDisabled(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  function toggleLaw() {
    if (lawSelected) pruneDisabled("law");
    setLawSelected(!lawSelected);
  }

  function toggleAddon(id: CourseId) {
    setSelectedAddon((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
        pruneDisabled(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  function answerCounseling(val: "Y" | "N") {
    setCounselingAnswer(val);
    if (val === "N") {
      pruneDisabled("counseling");
      pruneDisabled("counseling_phone");
    }
  }

  function toggleCounselingType(type: "basic" | "phone") {
    setCounselingTypes((prev) => {
      const next = new Set(prev);
      if (next.has(type)) {
        next.delete(type);
        // 선택 해제한 종류에 남아있던 Page4 개별 해제 기록 정리 (pruneDisabled
        // 패턴과 동일한 이유 — 다른 종류로 잘못 이어붙는 걸 방지).
        pruneDisabled(type === "phone" ? "counseling_phone" : "counseling");
      } else {
        next.add(type);
      }
      return next;
    });
  }

  function toggleCourse(id: CourseId) {
    setDisabledCourses((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // 추가 강의별로, 고른 메인 강의 중 함께 신청 비율이 가장 높은 것 하나.
  const coRateByAddon = useMemo(() => {
    const out: Partial<Record<CourseId, { mainName: string; rate: number }>> = {};
    for (const r of coRates) {
      const mainId = COURSE_ID_BY_TITLE[r.main];
      const addonId = COURSE_ID_BY_TITLE[r.addon];
      if (!mainId || !addonId || !selectedMain.has(mainId)) continue;
      const cur = out[addonId];
      if (!cur || r.rate > cur.rate) out[addonId] = { mainName: COURSES[mainId].name, rate: r.rate };
    }
    return out;
  }, [coRates, selectedMain]);

  // 메인 강의 선택 기준 추천 추가 강의
  const recommendedAddonIds = useMemo(() => {
    const s = new Set<CourseId>();
    selectedMain.forEach((k) => (RECOMMENDATIONS[k] ?? []).forEach((a) => s.add(a)));
    return s;
  }, [selectedMain]);

  // 지금 선택 상태 기준으로 실제 포함되는 강의 id 집합.
  const currentCourseIds = useMemo(() => {
    const s = new Set<CourseId>();
    if (lawSelected) s.add("law");
    selectedMain.forEach((k) => s.add(k));
    selectedAddon.forEach((k) => s.add(k));
    if (counselingAnswer === "Y") {
      if (counselingTypes.has("basic")) s.add("counseling");
      if (counselingTypes.has("phone")) s.add("counseling_phone");
    }
    return s;
  }, [lawSelected, selectedMain, selectedAddon, counselingAnswer, counselingTypes]);

  // 추천 결과 계산 — 심리상담도 이제 강의와 함께 한 번의 묶음결제로 처리되므로
  // (백엔드 /orders/bundle 이 심리상담 상품도 sibling Order 로 받아준다) 전부
  // 합쳐서 소계/할인/합계를 계산한다.
  const recommendation = useMemo(() => {
    const courses = Array.from(currentCourseIds).map((id) => catalog[id]);
    const isCounseling = (id: CourseId) => id === "counseling" || id === "counseling_phone";
    const activeCourses = courses.filter((c) => !disabledCourses.has(c.id));
    // 서면/전화 복수 선택이 가능하므로 심리상담 항목이 0~2개일 수 있다.
    const counselingCourses = courses.filter((c) => isCounseling(c.id));
    const counselingActive = counselingCourses.some((c) => !disabledCourses.has(c.id));
    // 강의당 "수료증 + 서약서" 1세트 생성. 심리상담 의견서만 별도 표기.
    // 심리상담을 선택했으면 부가 자료(자기성찰 리포트 등)도 문서 목록에 함께
    // 넣어 — 해제(취소) 시 다른 항목들처럼 취소선으로 표시되도록 한다
    // (이전엔 카운트에서만 늘었다 줄었다 하고, 목록에선 통째로 사라져 버렸음).
    // count: 발급 서류 개수 — 일반 강의는 수료증+서약서 2건, 심리상담/부가
    // 자료는 1건. 예전엔 "수료증 + 서약서"를 한 줄로 합쳐 보여주면서 개수도
    // 1건으로만 세서, 실제 발급 서류 수(서약서 포함)보다 적게 표시되고 있었다.
    const docs = [
      ...courses.map((c) => ({
        name: isCounseling(c.id) ? c.name : `${c.name} 수료증 + 서약서`,
        active: !disabledCourses.has(c.id),
        count: isCounseling(c.id) ? 1 : 2,
      })),
      ...(counselingCourses.length > 0
        ? COUNSELING_BONUS_ITEMS.map((item) => ({ name: item, active: counselingActive, count: 1 }))
        : []),
      // 추가상품(반성문·탄원서)도 "발급 가능 서류" 목록에 함께 보여준다 —
      // 선택했는데 목록엔 안 나와서 아무것도 없어 보인다는 혼동이 있었다
      // (2026-09, 실사용 중 발견).
      ...LETTER_TYPES.filter((t) => selectedLetters.has(t)).map((t) => ({
        name: `${LEGAL_LETTER_LABEL[t]} 작성`,
        active: true,
        count: 1,
      })),
    ];
    const letterTotal = letterInfo
      ? Array.from(selectedLetters).reduce(
          (sum, t) => sum + (t === "repentance" ? letterInfo.repentance_price : letterInfo.petition_price),
          0,
        )
      : 0;
    const subtotal = activeCourses.reduce((sum, c) => sum + c.price, 0) + letterTotal;
    const discount =
      BULK_DISCOUNT_ENABLED && subtotal >= BULK_DISCOUNT_THRESHOLD ? BULK_DISCOUNT_AMOUNT : 0;
    const total = subtotal - discount;
    return {
      courses,
      documents: docs,
      documentCount: docs.filter((d) => d.active).reduce((sum, d) => sum + d.count, 0),
      subtotal,
      discount,
      total,
      activeCourseCount: activeCourses.length,
    };
  }, [currentCourseIds, disabledCourses, letterInfo, selectedLetters, catalog]);

  async function handleCheckout() {
    if (recommendation.activeCourseCount === 0) return;

    const activeItems = recommendation.courses.filter((c) => !disabledCourses.has(c.id));

    setCheckoutError(null);
    setCheckingOut(true);
    try {
      // sentencing 페이지의 CourseId(문자열 키)는 실제 DB course_id 와 별개라
      // (여기 코드 상단 주석 참고) 실제 결제로 넘어가려면 강의명으로 매칭해
      // 진짜 course_id 를 알아내야 한다. 심리상담은 공개 강의 목록에 안 나와서
      // (courses.py 가 기본적으로 심리상담 카테고리를 제외) 별도로 조회한다.
      const needsCounseling = activeItems.some(
        (c) => c.id === "counseling" || c.id === "counseling_phone",
      );
      const [realCourses, counselingCourses] = await Promise.all([
        getCourses(),
        needsCounseling ? getCounselingCourses() : Promise.resolve([]),
      ]);
      const byTitle = new Map(realCourses.map((c) => [c.title, c.id]));
      const counselingByTitle = new Map(counselingCourses.map((c) => [c.title, c.id]));

      const resolvedIds = activeItems
        .map((c) => {
          if (c.id === "counseling" || c.id === "counseling_phone") {
            return counselingByTitle.get(COUNSELING_BACKEND_TITLE[c.id]);
          }
          return byTitle.get(c.name);
        })
        .filter((id): id is number => typeof id === "number");

      if (resolvedIds.length !== activeItems.length) {
        setCheckoutError("일부 강의 정보를 찾지 못했습니다. 잠시 후 다시 시도해 주세요.");
        return;
      }

      const lettersParam =
        selectedLetters.size > 0 ? `&letters=${Array.from(selectedLetters).join(",")}` : "";
      const checkoutUrl = `/checkout/bundle?courses=${resolvedIds.join(",")}${lettersParam}`;
      // 로그인 전이면 고른 강의가 담긴 결제 화면 주소를 그대로 next 로 넘긴다
      // — 예전엔 /sentencing 으로만 돌려보내서 선택이 전부 날아갔다(2026-10).
      router.push(
        tokenStorage.getAccess()
          ? checkoutUrl
          : `/login?next=${encodeURIComponent(checkoutUrl)}`,
      );
    } catch {
      setCheckoutError("강의 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.");
    } finally {
      setCheckingOut(false);
    }
  }

  const canGoNext =
    step === 1
      ? selectedMain.size > 0 || etcSelected || lawSelected
      : // "예"를 선택하고도 상담 방식을 하나도 안 고르면 아무 상품도 담기지
        // 않은 채 다음 단계로 넘어가 버렸다 — 최소 1개는 선택해야 진행 가능.
        !(step === 3 && counselingAnswer === "Y" && counselingTypes.size === 0);

  return (
    <div className="min-h-screen bg-slate-50/50 pb-64 lg:pb-24 animate-in fade-in duration-300">
      {/* 모바일: 제목만 간결하게 / 데스크톱: 풀 헤더 */}
      <div className="bg-white relative z-10 border-b border-slate-100">
        {/* 모바일 컴팩트 헤더 */}
        <div className="px-4 py-3 md:hidden">
          <div className="flex items-center justify-between gap-3">
            <h1 className="font-sans text-lg font-extrabold text-slate-900">
              맞춤 강의 찾기
            </h1>
            <StepIndicator step={step} compact />
          </div>
          <p className="mt-1 text-sm leading-snug text-slate-500">
            사건 유형을 선택하시면 필요한 강의와 발급 가능한 서류를 안내해 드립니다.
          </p>
        </div>
        {/* 데스크톱 풀 헤더 */}
        <div className="hidden md:block pt-12">
          <div className="mx-auto max-w-5xl px-6">
            <PageHeader
              title="맞춤 강의 찾기"
              subtitle="Find your course"
              icon={<Scale className="h-3.5 w-3.5" />}
              description="사건 유형을 선택하시면 필요한 강의와 발급 가능한 서류를 자동으로 안내해 드립니다."
            />
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-5xl px-4 sm:px-6 pt-3 md:pt-8">
        {/* 데스크톱 전용 진행 표시 (모바일은 헤더에 inline) */}
        <div className="hidden md:block">
          <StepIndicator step={step} />
        </div>

        {step !== 4 ? (
          <div className="mt-4 flex flex-col items-center gap-2 rounded-2xl border border-[var(--color-accent)]/20 bg-gradient-to-r from-blue-50 to-amber-50 px-5 py-3.5 text-center sm:flex-row sm:justify-between sm:text-left">
            <p className="text-sm font-medium text-slate-600">
              선택하시는 대로 예상 금액이 바로 계산돼요.
            </p>
            {BULK_DISCOUNT_ENABLED ? (
              <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--color-accent)] px-3.5 py-1.5 text-sm font-bold text-white shadow-sm">
                10만원 이상 구매 시 10,000원 할인
              </span>
            ) : null}
          </div>
        ) : null}

        {/* Step 본문 */}
        <div className="mt-3 md:mt-8 grid gap-6 lg:grid-cols-[1fr_320px]">
          <div key={step} className="space-y-6 animate-in fade-in slide-in-from-right-4 duration-300">
            {step === 1 ? (
              <Step1
                selectedMain={selectedMain}
                etcSelected={etcSelected}
                lawSelected={lawSelected}
                onToggleLaw={toggleLaw}
                onToggleMain={toggleMain}
                onToggleEtc={() => setEtcSelected((v) => !v)}
                ownedCourseIds={ownedCourseIds}
                expiredCourseIds={expiredCourseIds}
                catalog={catalog}
                lawApplicants={applicants?.law ?? 0}
              />
            ) : null}
            {step === 2 ? (
              <Step2
                selectedAddon={selectedAddon}
                recommendedIds={recommendedAddonIds}
                coRateByAddon={coRateByAddon}
                onToggleAddon={toggleAddon}
                etcOnly={etcSelected && selectedMain.size === 0}
                ownedCourseIds={ownedCourseIds}
                expiredCourseIds={expiredCourseIds}
                catalog={catalog}
              />
            ) : null}
            {step === 3 ? (
              <div className="space-y-4">
                <Step3Counseling
                  answer={counselingAnswer}
                  onAnswer={answerCounseling}
                  counselingTypes={counselingTypes}
                  onToggleType={toggleCounselingType}
                  prices={{ basic: catalog.counseling.price, phone: catalog.counseling_phone.price }}
                  applicants={applicants?.counseling ?? 0}
                />
                <Step3AddOns
                  letterInfo={letterInfo}
                  selectedLetters={selectedLetters}
                  onToggleLetter={toggleLetter}
                />
              </div>
            ) : null}
            {step === 4 ? (
              <Step4Result
                recommendation={recommendation}
                disabledCourses={disabledCourses}
                onToggleCourse={toggleCourse}
                letterInfo={letterInfo}
                selectedLetters={selectedLetters}
                onToggleLetter={toggleLetter}
              />
            ) : null}

            {/* 네비게이션 */}
            {/* 네비 — 데스크톱만 (모바일은 하단 fixed bar) */}
            <div className="hidden items-center justify-between gap-3 pt-2 lg:flex">
              <button
                type="button"
                onClick={() => setStep((s) => (s > 1 ? ((s - 1) as Step) : s))}
                disabled={step === 1}
                className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-5 py-2.5 text-sm font-bold text-slate-700 shadow-sm transition-colors hover:bg-slate-50 disabled:opacity-40"
              >
                <ArrowLeft className="h-4 w-4" /> 이전
              </button>
              {step < 4 ? (
                <button
                  type="button"
                  onClick={() => setStep((s) => ((s + 1) as Step))}
                  disabled={!canGoNext}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#1C3461] px-6 py-2.5 text-sm font-bold text-white shadow-md transition-all hover:-translate-y-0.5 hover:bg-[var(--color-primary-hover)] disabled:translate-y-0 disabled:opacity-40 disabled:hover:translate-y-0"
                >
                  다음 <ArrowRight className="h-4 w-4" />
                </button>
              ) : null}
            </div>
          </div>

          {/* 우측 sticky 카트 (Page 4 에서 의미 있음 — 1~3 에서는 미리보기 가이드) */}
          <aside className="hidden lg:block">
            <div className="sticky top-24">
              <CartSummary
                recommendation={recommendation}
                disabledCourses={disabledCourses}
                step={step}
                onCheckout={handleCheckout}
                checkingOut={checkingOut}
                letterInfo={letterInfo}
                selectedLetters={selectedLetters}
              />
            </div>
          </aside>
        </div>
      </div>

      {/* 모바일: 하단 고정 — 발급 가능 서류 패널 + 네비/체크아웃 바 */}
      <div className="fixed inset-x-0 bottom-0 z-30 lg:hidden">
        {/* 발급 가능 서류 패널 — 항상 노출 (선택 전엔 안내 문구). 회색 글씨라
            눈에 안 띈다는 의견(2026-11)으로 파란 강조 박스 + 개수 배지 + 칩으로. */}
        <div className="border-t border-blue-200 bg-blue-50/95 px-4 py-2.5 backdrop-blur">
          <div className="mx-auto max-w-5xl">
            <DocsHeader count={recommendation.documents.length > 0 ? recommendation.documentCount : null} />
            {recommendation.documents.length === 0 ? (
              <p className="text-xs text-slate-500">
                사건 유형을 선택하시면 발급 가능한 서류가 표시됩니다.
              </p>
            ) : (
              <ul className="flex max-h-[4.5rem] flex-wrap gap-1.5 overflow-y-auto pr-1">
                {recommendation.documents.map((d) => (
                  <DocChip key={d.name} name={d.name} active={d.active} />
                ))}
              </ul>
            )}
          </div>
        </div>

        {/* 네비/체크아웃 바 */}
        <div className="border-t border-zinc-200 bg-white px-4 py-3 shadow-2xl">
          <div className="mx-auto flex max-w-5xl items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setStep((s) => (s > 1 ? ((s - 1) as Step) : s))}
              disabled={step === 1}
              className="inline-flex items-center gap-1 rounded-full border border-zinc-200 bg-white px-4 py-2 text-sm font-bold text-slate-700 shadow-sm disabled:opacity-30"
            >
              <ArrowLeft className="h-4 w-4" /> 이전
            </button>

            {step < 4 ? (
              <div className="flex items-center gap-3">
                {recommendation.activeCourseCount > 0 ? (
                  <div className="text-right">
                    <p className="text-xs font-bold text-slate-500">예상 금액</p>
                    <p className="text-base font-extrabold text-[#1C3461]">
                      {recommendation.total.toLocaleString()}원
                    </p>
                  </div>
                ) : null}
                <button
                  type="button"
                  onClick={() => setStep((s) => ((s + 1) as Step))}
                  disabled={!canGoNext}
                  className="inline-flex items-center gap-1 rounded-full bg-[#1C3461] px-5 py-2 text-sm font-bold text-white shadow-md disabled:opacity-40"
                >
                  다음 <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-3">
                <div className="text-right">
                  <p className="text-xs font-bold text-slate-500">총 결제 합계</p>
                  {recommendation.discount > 0 && (
                    <p className="text-xs font-medium text-slate-400 line-through">
                      {recommendation.subtotal.toLocaleString()}원
                    </p>
                  )}
                  <p className="text-lg font-extrabold text-[#1C3461]">
                    {recommendation.total.toLocaleString()}원
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleCheckout}
                  disabled={recommendation.activeCourseCount === 0 || checkingOut}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#1C3461] px-4 py-2.5 text-sm font-bold text-white shadow-md disabled:opacity-40"
                >
                  {checkingOut ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" /> 이동 중...
                    </>
                  ) : (
                    "수강 신청 →"
                  )}
                </button>
              </div>
            )}
          </div>
          {checkoutError ? (
            <p className="mx-auto mt-2 max-w-5xl text-right text-sm font-semibold text-red-600">
              {checkoutError}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

// ---------- 진행 표시 --------------------------------------------------------

function StepIndicator({
  step,
  compact = false,
}: {
  step: Step;
  compact?: boolean;
}) {
  const items = [
    { n: 1, label: "메인 강의" },
    { n: 2, label: "추가 강의" },
    { n: 3, label: "심리상담" },
    { n: 4, label: "결제" },
  ];

  // compact: 모바일 헤더 인라인용 — 작은 원 + 짧은 연결선, 라벨 없음
  if (compact) {
    return (
      <div className="flex items-center gap-1.5">
        {items.map((it, i) => {
          const active = step === it.n;
          const done = step > it.n;
          return (
            <div key={it.n} className="flex items-center gap-1.5">
              <div
                className={`flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-bold ${
                  done || active
                    ? "bg-[#1C3461] text-white"
                    : "bg-slate-200 text-slate-500"
                }`}
              >
                {done ? <Check className="h-3 w-3" /> : it.n}
              </div>
              {i < items.length - 1 ? (
                <div
                  className={`h-0.5 w-3 transition-colors duration-500 ${
                    step > it.n ? "bg-[#1C3461]" : "bg-slate-200"
                  }`}
                />
              ) : null}
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="flex items-center justify-center gap-2 sm:gap-4">
      {items.map((it, i) => {
        const active = step === it.n;
        const done = step > it.n;
        return (
          <div key={it.n} className="flex items-center gap-2 sm:gap-4">
            <div className="flex items-center gap-2">
              <div
                className={`flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold transition-all duration-500 ${
                  done
                    ? "bg-[#1C3461] text-white"
                    : active
                      ? "bg-[#1C3461] text-white shadow-md ring-4 ring-[#1C3461]/15"
                      : "bg-slate-200 text-slate-500"
                }`}
              >
                {done ? <Check className="h-4 w-4" /> : it.n}
              </div>
              <span
                className={`hidden text-sm font-bold sm:inline ${
                  active ? "text-[#1C3461]" : done ? "text-slate-600" : "text-slate-400"
                }`}
              >
                {it.label}
              </span>
            </div>
            {i < items.length - 1 ? (
              <div
                className={`h-0.5 w-6 rounded-full transition-colors duration-500 sm:w-16 ${
                  step > it.n ? "bg-[#1C3461]" : "bg-slate-200"
                }`}
              />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

// ---------- Page 1: 메인 강의 선택 -------------------------------------------

// 「○○○명 신청」 — 결제 완료 고유 회원 수(아임웹 시절 포함). 숫자는 그대로.
function ApplicantBadge({ count }: { count: number }) {
  return (
    <span className="mt-1.5 inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-bold text-[var(--color-accent)]">
      <span className="h-1.5 w-1.5 rounded-full bg-[var(--color-accent)]" />
      {count.toLocaleString()}명 신청
    </span>
  );
}

// 발급 가능 서류 머리줄 — 개수는 바뀔 때마다 살짝 튀어 보이게(key).
function DocsHeader({ count }: { count: number | null }) {
  return (
    <div className="mb-2 flex items-center gap-1.5">
      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#1C3461]">
        <FileText className="h-3 w-3 text-white" />
      </span>
      <span className="text-[13px] font-extrabold text-[#1C3461]">발급 가능 서류</span>
      {count != null ? (
        <span
          key={count}
          className="animate-in zoom-in-75 rounded-full bg-[#1C3461] px-2 py-0.5 text-[11px] font-bold tabular-nums text-white duration-300"
        >
          {count}개
        </span>
      ) : null}
    </div>
  );
}

function DocChip({ name, active }: { name: string; active: boolean }) {
  return (
    <li
      className={`inline-flex max-w-full items-center gap-1 rounded-full border px-2.5 py-1 text-[12px] font-semibold leading-tight ${
        active
          ? "border-blue-200 bg-white text-slate-800"
          : "border-slate-200 bg-white/60 text-slate-400 line-through"
      }`}
    >
      <Check className={`h-3 w-3 shrink-0 ${active ? "text-[var(--color-accent)]" : "text-slate-300"}`} />
      <span className="min-w-0 truncate">{name}</span>
    </li>
  );
}

function Step1({
  selectedMain,
  etcSelected,
  lawSelected,
  onToggleLaw,
  onToggleMain,
  onToggleEtc,
  ownedCourseIds,
  expiredCourseIds,
  catalog,
  lawApplicants,
}: {
  selectedMain: Set<CourseId>;
  etcSelected: boolean;
  lawSelected: boolean;
  onToggleLaw: () => void;
  onToggleMain: (id: CourseId) => void;
  onToggleEtc: () => void;
  ownedCourseIds: Set<CourseId>;
  expiredCourseIds: Set<CourseId>;
  catalog: Record<CourseId, CourseInfo>;
  lawApplicants: number;
}) {
  return (
    <section className="rounded-2xl border border-zinc-100 bg-white p-5 shadow-sm md:p-7">
      <h2 className="font-sans text-lg font-extrabold text-slate-900 sm:text-xl">
        어떤 사건으로 오셨나요?
      </h2>
      <p className="mt-1 text-sm text-slate-500">
        해당되는 항목을 모두 선택해 주세요. (복수 선택 가능)
      </p>

      <div className="mt-5 grid grid-cols-1 gap-2 sm:grid-cols-2">
        {[LAW_CARD, ...MAIN_CARDS].map((card) => {
          const course = catalog[card.id];
          const isLaw = card.id === "law";
          const active = isLaw ? lawSelected : selectedMain.has(card.id);
          // 수강 중이든 기간이 끝났든 "이미 수강한 강의"로 표시만 하고 다시 고를 수 있게 둔다.
          const taken = ownedCourseIds.has(card.id) || expiredCourseIds.has(card.id);
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => (isLaw ? onToggleLaw() : onToggleMain(card.id))}
              className={`relative flex items-center gap-3 rounded-xl border px-4 py-3.5 text-left transition-all ${
                active
                    ? "border-[#1C3461] bg-[#1C3461]/5 shadow-sm"
                    : "border-zinc-200 bg-white hover:border-slate-300 hover:bg-slate-50"
              }`}
            >
              <div
                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                  active
                    ? "border-[#1C3461] bg-[#1C3461]"
                    : "border-slate-300 bg-white"
                }`}
              >
                {active ? <Check className="h-2.5 w-2.5 text-white animate-in zoom-in-50 duration-200" /> : null}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <p
                    className={`font-sans text-[15px] font-bold ${
                      active ? "text-[#1C3461]" : "text-slate-900"
                    }`}
                  >
                    {course.name}
                    {course.name !== "기타" && courseDisplayTitle(course.name) !== course.name ? (
                      <>{" "}<span className="whitespace-nowrap text-[12px] font-semibold text-slate-400">(재범방지교육)</span></>
                    ) : null}
                  </p>
                  {taken ? (
                    <span className="inline-flex items-center rounded-full bg-slate-200 px-1.5 py-0.5 text-[11px] font-bold text-slate-600">
                      이미 수강한 강의
                    </span>
                  ) : isLaw ? (
                    <span className="inline-flex items-center rounded-full bg-[var(--color-accent)] px-1.5 py-0.5 text-[11px] font-bold text-white">
                      모든 사건 기본 추천
                    </span>
                  ) : null}
                </div>
                <p className="mt-0.5 line-clamp-2 text-[13px] leading-snug text-slate-500">
                  {card.description}
                </p>
                {taken && active ? (
                  <p className="mt-1 text-[12px] font-medium text-slate-500">
                    다시 신청하면 진도와 퀴즈가 처음부터 시작돼요.
                  </p>
                ) : null}
                {isLaw && lawApplicants > 0 ? <ApplicantBadge count={lawApplicants} /> : null}
              </div>
            </button>
          );
        })}

        {/* 기타 — 특정 강의로 매핑되지 않는 사건 */}
        <button
          type="button"
          onClick={onToggleEtc}
          className={`relative flex items-center gap-3 rounded-xl border px-4 py-3.5 text-left transition-all ${
            etcSelected
              ? "border-[#1C3461] bg-[#1C3461]/5 shadow-sm"
              : "border-zinc-200 bg-white hover:border-slate-300 hover:bg-slate-50"
          }`}
        >
          <div
            className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
              etcSelected
                ? "border-[#1C3461] bg-[#1C3461]"
                : "border-slate-300 bg-white"
            }`}
          >
            {etcSelected ? <Check className="h-2.5 w-2.5 text-white" /> : null}
          </div>
          <div className="min-w-0 flex-1">
            <p
              className={`font-sans text-[15px] font-bold ${
                etcSelected ? "text-[#1C3461]" : "text-slate-900"
              }`}
            >
              기타
            </p>
            <p className="mt-0.5 text-[13px] text-slate-500 truncate">
              위 항목에 해당하지 않는 사건
            </p>
          </div>
        </button>
      </div>

      {selectedMain.size === 0 && !etcSelected && !lawSelected ? (
        <p className="mt-4 text-sm text-slate-400">
          1개 이상 선택하시면 다음 단계로 진행할 수 있습니다.
        </p>
      ) : null}
    </section>
  );
}

// ---------- Page 2: 추가 강의 선택 (추천 배지) --------------------------------

function Step2({
  selectedAddon,
  recommendedIds,
  coRateByAddon,
  onToggleAddon,
  etcOnly,
  ownedCourseIds,
  expiredCourseIds,
  catalog,
}: {
  selectedAddon: Set<CourseId>;
  recommendedIds: Set<CourseId>;
  coRateByAddon: Partial<Record<CourseId, { mainName: string; rate: number }>>;
  onToggleAddon: (id: CourseId) => void;
  // Page1 에서 "기타"만 선택(메인 강의는 하나도 안 고름) — 이 경우 여기가
  // "추가 교육"이 아니라 사실상 본인 사건에 맞는 강의를 직접 고르는
  // 자리이므로 문구를 다르게 안내한다.
  etcOnly: boolean;
  ownedCourseIds: Set<CourseId>;
  expiredCourseIds: Set<CourseId>;
  catalog: Record<CourseId, CourseInfo>;
}) {
  return (
    <section className="rounded-2xl border border-zinc-100 bg-white p-5 shadow-sm md:p-7">
      <h2 className="font-sans text-lg font-extrabold text-slate-900 sm:text-xl">
        {etcOnly ? "해당하는 교육을 선택해 주세요" : "추가로 필요한 교육이 있어요"}
      </h2>
      <p className="mt-1 text-sm text-slate-500">
        {etcOnly ? (
          "메인 강의 목록에 해당하는 사건이 없으셨군요. 아래 강의 중 사건과 관련 있는 항목을 자유롭게 선택해 주세요."
        ) : recommendedIds.size > 0 ? (
          <>
            선택하신 사건에 따라{" "}
            <span className="font-semibold text-[#1C3461]">추천</span> 배지가
            표시됩니다. 필요한 항목을 자유롭게 선택해 주세요.
          </>
        ) : (
          "본인 사건의 구체적인 내용에 따라 필요하신 교육과정을 자유롭게 선택해 주세요."
        )}{" "}
        (복수 선택 가능, 선택하지 않아도 다음 단계로 진행 가능)
      </p>

      <div className="mt-5 grid grid-cols-1 gap-2 sm:grid-cols-2">
        {ADDON_CARDS.map((card) => {
          const course = catalog[card.id];
          const active = selectedAddon.has(card.id);
          const recommended = recommendedIds.has(card.id);
          // 수강 중이든 기간이 끝났든 "이미 수강한 강의"로 표시만 하고 다시 고를 수 있게 둔다.
          const taken = ownedCourseIds.has(card.id) || expiredCourseIds.has(card.id);
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => onToggleAddon(card.id)}
              className={`relative flex items-center gap-3 rounded-xl border px-4 py-3.5 text-left transition-all ${
                active
                    ? "border-[#1C3461] bg-[#1C3461]/5 shadow-sm"
                    : recommended
                      ? "border-amber-300 bg-amber-50/50 hover:border-amber-400"
                      : "border-zinc-200 bg-white hover:border-slate-300 hover:bg-slate-50"
              }`}
            >
              <div
                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                  active
                    ? "border-[#1C3461] bg-[#1C3461]"
                    : "border-slate-300 bg-white"
                }`}
              >
                {active ? <Check className="h-2.5 w-2.5 text-white animate-in zoom-in-50 duration-200" /> : null}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <p
                    className={`font-sans text-[15px] font-bold ${
                      active ? "text-[#1C3461]" : "text-slate-900"
                    }`}
                  >
                    {course.name}
                    {course.name !== "기타" && courseDisplayTitle(course.name) !== course.name ? (
                      <>{" "}<span className="whitespace-nowrap text-[12px] font-semibold text-slate-400">(재범방지교육)</span></>
                    ) : null}
                  </p>
                  {taken ? (
                    <span className="inline-flex items-center rounded-full bg-slate-200 px-1.5 py-0.5 text-[11px] font-bold text-slate-600">
                      이미 수강한 강의
                    </span>
                  ) : recommended ? (
                    <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-400 px-1.5 py-0.5 text-[11px] font-bold text-white">
                      <Sparkles className="h-2.5 w-2.5" /> 추천
                    </span>
                  ) : null}
                </div>
                <p className="mt-0.5 line-clamp-2 text-[13px] leading-snug text-slate-500">
                  {card.description}
                </p>
                {taken && active ? (
                  <p className="mt-1 text-[12px] font-medium text-slate-500">
                    다시 신청하면 진도와 퀴즈가 처음부터 시작돼요.
                  </p>
                ) : null}
                {coRateByAddon[card.id] && !taken ? (
                  <p className="mt-1.5 flex items-start gap-1 text-[12px] font-semibold leading-snug text-amber-700">
                    <Users className="mt-px h-3.5 w-3.5 shrink-0" />
                    <span>
                      {coRateByAddon[card.id]!.mainName} 신청자의{" "}
                      <b className="font-extrabold">{coRateByAddon[card.id]!.rate}%</b>가 함께 신청했어요
                    </span>
                  </p>
                ) : null}
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}

// ---------- Page 3: 심리상담 Y/N ----------------------------------------------

const COUNSELING_TYPE_OPTIONS: {
  type: "basic" | "phone";
  label: string;
  desc: string;
}[] = [
  {
    type: "basic",
    label: "전문가 심리상담 (서면)",
    desc: "온라인 설문 기반",
  },
  {
    type: "phone",
    label: "심화 상담 (전화)",
    desc: "회당 15분 × 3회",
  },
];

function Step3Counseling({
  answer,
  onAnswer,
  counselingTypes,
  onToggleType,
  prices,
  applicants,
}: {
  answer: "Y" | "N" | "";
  onAnswer: (val: "Y" | "N") => void;
  counselingTypes: Set<"basic" | "phone">;
  onToggleType: (type: "basic" | "phone") => void;
  prices: Record<"basic" | "phone", number>;
  applicants: number;
}) {
  const [explainerOpen, setExplainerOpen] = useState(false);
  return (
    <section className="rounded-2xl border border-zinc-100 bg-white p-5 shadow-sm md:p-7">
      <h2 className="font-sans text-lg font-extrabold text-slate-900 sm:text-xl">
        마지막으로 한 가지만 확인할게요
      </h2>
      <p className="mt-1 text-sm text-slate-500">
        전문가 심리상담 의견서는 사건 유형과 무관하게 누구나 신청하실 수 있습니다.
      </p>

      <div className="mt-5 rounded-xl border border-zinc-100 bg-slate-50/40 p-3.5">
        <p className="text-sm font-bold text-slate-800">
          {COUNSELING_QUESTION}
        </p>
        {applicants > 0 ? <ApplicantBadge count={applicants} /> : null}
        <p className="mt-1 flex items-center gap-1 text-xs font-semibold text-[var(--color-accent)]">
          <Sparkles className="h-3.5 w-3.5" />
          심리상담 신청 시 4가지 서류 무료 지급 (자기성찰 리포트, 교육이수
          소감문 등)
        </p>
        <div className="mt-2.5 flex gap-2">
          {(["Y", "N"] as const).map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() => onAnswer(opt)}
              className={`min-w-[70px] rounded-lg px-4 py-1.5 text-sm font-bold transition-all ${
                answer === opt
                  ? "bg-[#1C3461] text-white shadow-sm"
                  : "border border-slate-300 bg-white text-slate-700 hover:border-slate-400 hover:bg-slate-50"
              }`}
            >
              {opt === "Y" ? "예" : "아니오"}
            </button>
          ))}
        </div>

        {answer === "Y" ? (
          <div className="mt-3.5 border-t border-zinc-100 pt-3.5">
            <p className="text-sm font-bold text-slate-600">
              어떤 방식으로 상담받으실래요?{" "}
              <span className="font-normal text-slate-400">(복수 선택 가능)</span>
            </p>
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {COUNSELING_TYPE_OPTIONS.map((opt) => {
                const active = counselingTypes.has(opt.type);
                return (
                  <button
                    key={opt.type}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onToggleType(opt.type)}
                    className={`relative rounded-lg border p-3 text-left transition-all ${
                      active
                        ? "border-[#1C3461] bg-[#1C3461]/5 ring-1 ring-[#1C3461]"
                        : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"
                    }`}
                  >
                    {active ? (
                      <Check className="absolute right-2.5 top-2.5 h-4 w-4 text-[#1C3461]" />
                    ) : null}
                    <p
                      className={`text-sm font-bold ${
                        active ? "text-[#1C3461]" : "text-slate-800"
                      }`}
                    >
                      {opt.label}
                    </p>
                    <p className="mt-0.5 text-[13px] text-slate-500">
                      {opt.desc} · {prices[opt.type].toLocaleString()}원
                    </p>
                  </button>
                );
              })}
            </div>
            {counselingTypes.size === 0 ? (
              <p className="mt-2 text-xs font-medium text-amber-600">
                최소 1개 이상 선택해 주세요.
              </p>
            ) : null}
          </div>
        ) : null}

        <div className="mt-3">
          <button
            type="button"
            onClick={() => setExplainerOpen((v) => !v)}
            className="text-sm font-medium text-[#1C3461] underline-offset-2 hover:underline"
          >
            심리상담 의견서란? {explainerOpen ? "▲" : "▼"}
          </button>
          {explainerOpen ? (
            <div className="mt-2 rounded-lg bg-blue-50 p-4 text-sm leading-relaxed text-slate-700">
              <p>
                심리상담 의견서는 전문 자격 심리상담사가 질의 내용을
                확인하고 작성하는 문서입니다.
              </p>
              <ul className="mt-2 space-y-1.5 text-sm">
                <li>
                  • 내담자의 심리 상태, 반성 정도, 재범 방지 계획을
                  전문가 소견으로 기술
                </li>
                <li>
                  • 판사에게 피고인의 변화 의지를 전달하는 핵심 양형자료
                </li>
                <li>• 전문 심리상담사의 작성 및 검수를 거쳐 발급</li>
                <li>• 상담 완료 후 1~2영업일 이내 발급</li>
              </ul>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}

function Step3AddOns({
  letterInfo,
  selectedLetters,
  onToggleLetter,
}: {
  letterInfo: LegalLetterInfo | null;
  selectedLetters: Set<LegalLetterType>;
  onToggleLetter: (t: LegalLetterType) => void;
}) {
  if (!letterInfo) return null;
  return (
    <section className="rounded-2xl border border-zinc-100 bg-white p-5 shadow-sm md:p-7">
      <h2 className="font-sans text-lg font-extrabold text-slate-900 sm:text-xl">추가상품</h2>
      <p className="mt-1 text-sm text-slate-500">
        몇 가지 질문에 대한 답변을 바탕으로 작성해 드립니다. 결제 완료 후 마이페이지에서
        입력하실 수 있습니다.
      </p>
      <div className="mt-3.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
        {LETTER_TYPES.map((t) => {
          const price = t === "repentance" ? letterInfo.repentance_price : letterInfo.petition_price;
          const active = selectedLetters.has(t);
          return (
            <button
              key={t}
              type="button"
              aria-pressed={active}
              onClick={() => onToggleLetter(t)}
              className={`relative rounded-lg border p-3 text-left transition-all ${
                active
                  ? "border-[#1C3461] bg-[#1C3461]/5 ring-1 ring-[#1C3461]"
                  : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"
              }`}
            >
              {active ? (
                <Check className="absolute right-2.5 top-2.5 h-4 w-4 text-[#1C3461]" />
              ) : null}
              <p className={`text-sm font-bold ${active ? "text-[#1C3461]" : "text-slate-800"}`}>
                {LEGAL_LETTER_LABEL[t]} 작성
              </p>
              <p className="mt-0.5 text-[13px] text-slate-500">{price.toLocaleString()}원</p>
            </button>
          );
        })}
      </div>
    </section>
  );
}

// ---------- Page 4: 추천 결과 + 결제 ------------------------------------------

// 추천 과정 이름 밑 별점 한 줄 — 그 강의 후기가 충분할 때만.
function CourseRatingInline({ summary, title }: { summary: ReviewSummary | null; title: string }) {
  const stat = summary?.courses.find((x) => x.course_title === title);
  if (!stat || stat.count < MIN_REVIEWS_TO_SHOW) return null;
  return (
    <span className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500">
      <Stars value={stat.average} className="h-3 w-3" />
      <span className="font-bold text-slate-700">{formatAverage(stat.average)}</span>
      <span>후기 {stat.count.toLocaleString()}개</span>
    </span>
  );
}

type Recommendation = {
  courses: CourseInfo[];
  documents: { name: string; active: boolean }[];
  documentCount: number;
  subtotal: number;
  discount: number;
  total: number;
  activeCourseCount: number;
};

function Step4Result({
  recommendation,
  disabledCourses,
  onToggleCourse,
  letterInfo,
  selectedLetters,
  onToggleLetter,
}: {
  recommendation: Recommendation;
  disabledCourses: Set<CourseId>;
  onToggleCourse: (id: CourseId) => void;
  letterInfo: LegalLetterInfo | null;
  selectedLetters: Set<LegalLetterType>;
  onToggleLetter: (t: LegalLetterType) => void;
}) {
  const hasDisabled = disabledCourses.size > 0;
  const reviewSummary = useReviewSummary();
  // 항목마다 미리보기 이미지를 항상 DOM 에 올려두고 CSS로만 숨기면(hidden
  // + group-hover:block) 실제로는 여러 개의 큰 이미지를 전부 미리 로드/디코드
  // 하게 돼 스크롤이 버벅였다 — 실제로 마우스를 올린 항목 하나만 그때그때
  // 렌더링하도록 state 로 전환.
  const [hoveredDoc, setHoveredDoc] = useState<string | null>(null);
  return (
    <section className="space-y-6">
      <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="mb-4 flex items-center gap-2">
          <BadgeCheck className="h-5 w-5 text-[var(--color-accent)]" />
          <h2 className="font-sans text-xl font-extrabold text-slate-900 sm:text-2xl">
            추천 교육 과정
          </h2>
        </div>
        <ul className="divide-y divide-zinc-100">
          {recommendation.courses.map((c) => {
            const active = !disabledCourses.has(c.id);
            return (
              <li key={c.id} className="py-3">
                <label className="flex cursor-pointer items-center justify-between gap-3">
                  <span className="flex min-w-0 items-center gap-3">
                    <input
                      type="checkbox"
                      checked={active}
                      onChange={() => onToggleCourse(c.id)}
                      className="h-4 w-4 shrink-0 accent-[#1C3461]"
                    />
                    <span className="flex min-w-0 flex-col">
                      <span
                        className={`truncate text-sm font-semibold ${
                          active ? "text-slate-900" : "text-slate-400 line-through"
                        }`}
                      >
                        {c.name}
                      </span>
                      <CourseRatingInline summary={reviewSummary} title={c.name} />
                    </span>
                  </span>
                  <span
                    className={`shrink-0 tabular-nums text-sm font-bold ${
                      active ? "text-slate-900" : "text-slate-400 line-through"
                    }`}
                  >
                    {c.price.toLocaleString()}원
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
        {letterInfo ? (
          <div className="mt-3 border-t border-zinc-100 pt-3">
            <p className="mb-2 flex items-center gap-1.5 text-xs font-bold text-slate-500">
              <Sparkles className="h-3.5 w-3.5 text-[#1C3461]" />
              추가상품
            </p>
            <ul className="divide-y divide-zinc-100">
              {LETTER_TYPES.map((t) => {
                const price =
                  t === "repentance" ? letterInfo.repentance_price : letterInfo.petition_price;
                const active = selectedLetters.has(t);
                return (
                  <li key={t} className="py-2">
                    <label className="flex cursor-pointer items-center justify-between gap-3">
                      <span className="flex min-w-0 items-center gap-3">
                        <input
                          type="checkbox"
                          checked={active}
                          onChange={() => onToggleLetter(t)}
                          className="h-4 w-4 shrink-0 accent-[#1C3461]"
                        />
                        <span
                          className={`truncate text-sm font-semibold ${
                            active ? "text-slate-900" : "text-slate-400 line-through"
                          }`}
                        >
                          {LEGAL_LETTER_LABEL[t]} 작성
                        </span>
                      </span>
                      <span
                        className={`shrink-0 tabular-nums text-sm font-bold ${
                          active ? "text-slate-900" : "text-slate-400 line-through"
                        }`}
                      >
                        {price.toLocaleString()}원
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
        {hasDisabled ? (
          <p className="mt-3 text-sm font-medium text-amber-600">
            추천 강의를 해제하면 해당 수료증이 발급되지 않습니다.
          </p>
        ) : null}
        <p className="mt-4 text-sm text-slate-500">
          * 수료증은 결제 후 강의를 수료(완강+퀴즈 통과)하면 발급됩니다.
        </p>
      </div>

      {/* 발급 가능 서류 — 예전엔 우측 카트 카드 맨 아래(체크아웃 버튼 밑)에 있어
          스크롤해야 겨우 보였다. 결제만큼 중요한 정보라 왼쪽 본문으로 옮김. */}
      <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="mb-4 flex items-center gap-2">
          <FileText className="h-5 w-5 text-slate-400" />
          <h2 className="font-sans text-lg font-extrabold text-slate-900">
            발급 가능 서류
            {recommendation.documents.length > 0 ? (
              <span className="ml-1.5 tabular-nums text-sm font-medium text-slate-400">
                ({recommendation.documentCount}개)
              </span>
            ) : null}
          </h2>
        </div>
        {recommendation.documents.length === 0 ? (
          <p className="text-sm text-slate-400">강의를 선택하면 발급 서류가 표시됩니다.</p>
        ) : (
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {recommendation.documents.map((d) => {
              const preview = getDocPreview(d.name);
              return (
                <li
                  key={d.name}
                  onMouseEnter={() => preview && setHoveredDoc(d.name)}
                  onMouseLeave={() => setHoveredDoc((cur) => (cur === d.name ? null : cur))}
                  className={`relative flex items-start gap-2 text-sm leading-relaxed ${
                    d.active ? "text-slate-600" : "text-slate-300 line-through"
                  } ${preview ? "cursor-help" : ""}`}
                >
                  <Check
                    className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                      d.active ? "text-[#1C3461]" : "text-slate-300"
                    }`}
                  />
                  {d.name}
                  {preview && hoveredDoc === d.name ? (
                    <div
                      className={`pointer-events-none absolute bottom-full left-1/2 z-30 mb-2 -translate-x-1/2 overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-2xl ${
                        preview.srcs.length > 1 ? "w-72" : "w-48"
                      }`}
                    >
                      <div className={`flex ${preview.srcs.length > 1 ? "divide-x divide-zinc-100" : ""}`}>
                        {preview.srcs.map((src) => (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            key={src}
                            src={src}
                            alt={d.name}
                            className="aspect-[3/4] w-full min-w-0 flex-1 object-cover"
                          />
                        ))}
                      </div>
                      <p className="border-t border-zinc-100 px-3 py-2 text-[11px] leading-snug text-slate-500">
                        {preview.desc}
                      </p>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}

// ---------- 우측 카트 카드 ----------------------------------------------------

function CartSummary({
  recommendation,
  disabledCourses,
  step,
  onCheckout,
  checkingOut,
  letterInfo,
  selectedLetters,
}: {
  recommendation: Recommendation;
  disabledCourses: Set<CourseId>;
  step: Step;
  onCheckout: () => void;
  checkingOut: boolean;
  letterInfo: LegalLetterInfo | null;
  selectedLetters: Set<LegalLetterType>;
}) {
  const noneSelected = recommendation.activeCourseCount === 0;
  return (
    <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-md shadow-slate-200/40">
      <h3 className="font-sans text-lg font-extrabold tracking-tight text-slate-900">
        추천 교육 과정
      </h3>
      <p className="mt-1 text-sm text-slate-500">
        선택하신 사건에 따른 추천 교육 과정입니다.
      </p>

      <ul className={`mt-5 space-y-3 ${step === 4 ? "pb-5" : "pb-1"}`}>
        {recommendation.courses.length === 0 ? (
          <li className="text-sm text-slate-400">아직 선택된 과정이 없습니다.</li>
        ) : (
          recommendation.courses.map((c) => {
            const active = !disabledCourses.has(c.id);
            return (
              <li key={c.id} className="flex items-center gap-2.5">
                <Check
                  className={`h-4 w-4 shrink-0 ${
                    active ? "text-[#1C3461]" : "text-slate-300"
                  }`}
                />
                <span
                  className={`min-w-0 flex-1 truncate text-[15px] font-medium ${
                    active ? "text-slate-800" : "text-slate-400 line-through"
                  }`}
                >
                  {c.name}
                  {c.id === "law" ? (
                    <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 align-middle text-[11px] font-bold text-slate-500">
                      기본 추천
                    </span>
                  ) : null}
                </span>
                <span
                  className={`shrink-0 tabular-nums text-[15px] font-bold ${
                    active ? "text-slate-700" : "text-slate-400 line-through"
                  }`}
                >
                  {c.price.toLocaleString()}원
                </span>
              </li>
            );
          })
        )}
        {letterInfo
          ? LETTER_TYPES.filter((t) => selectedLetters.has(t)).map((t) => {
              const price =
                t === "repentance" ? letterInfo.repentance_price : letterInfo.petition_price;
              return (
                <li key={t} className="flex items-center gap-2.5">
                  <Check className="h-4 w-4 shrink-0 text-[#1C3461]" />
                  <span className="min-w-0 flex-1 truncate text-[15px] font-medium text-slate-800">
                    {LEGAL_LETTER_LABEL[t]} 작성
                  </span>
                  <span className="shrink-0 tabular-nums text-[15px] font-bold text-slate-700">
                    {price.toLocaleString()}원
                  </span>
                </li>
              );
            })
          : null}
      </ul>

      {/* 발급 가능 서류 — 모바일 하단 고정 패널과 동일하게, 마지막 단계까지
          가지 않아도 처음부터 어떤 서류를 받게 되는지 보이게 한다. */}
      <div className="mt-4 rounded-xl border border-blue-100 bg-blue-50/70 p-3.5">
        <DocsHeader count={recommendation.documents.length > 0 ? recommendation.documentCount : null} />
        {recommendation.documents.length === 0 ? (
          <p className="text-xs text-slate-500">
            사건 유형을 선택하시면 발급 가능한 서류가 표시됩니다.
          </p>
        ) : (
          <ul className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto pr-1">
            {recommendation.documents.map((d) => (
              <DocChip key={d.name} name={d.name} active={d.active} />
            ))}
          </ul>
        )}
      </div>

      {/* 결제 직전 가장 먼저 눈에 들어와야 하는 정보라 카드로 강조.
          1~3단계에서도 선택한 게 있으면 예상 금액을 보여주고, 결제 버튼은 4단계에서만. */}
      {step === 4 || !noneSelected ? (
        <>
          <div className="mt-5 rounded-xl bg-slate-50 p-5">
            {recommendation.discount > 0 && (
              <div className="flex items-center justify-between text-[15px] text-slate-400">
                <span>상품 금액</span>
                <span className="line-through">
                  {recommendation.subtotal.toLocaleString()}원
                </span>
              </div>
            )}
            {recommendation.discount > 0 && (
              <div className="mt-1.5 flex items-center justify-between text-[15px] font-bold text-[var(--color-accent)]">
                <span>10만원 이상 할인</span>
                <span>-{recommendation.discount.toLocaleString()}원</span>
              </div>
            )}
            <div
              className={`flex flex-col gap-1 ${
                recommendation.discount > 0
                  ? "mt-3 border-t border-dashed border-zinc-200 pt-3"
                  : ""
              }`}
            >
              <span className="text-sm font-bold text-slate-600">
                {step === 4 ? "총 결제 합계" : "예상 결제 금액"}
              </span>
              <span className="font-sans text-[28px] font-black leading-tight text-[#1C3461]">
                {recommendation.total.toLocaleString()}
                <span className="ml-1 text-base font-bold text-slate-500">원</span>
              </span>
            </div>
            {BULK_DISCOUNT_ENABLED && recommendation.discount === 0 && (
              <p className="mt-3 flex items-start gap-1.5 text-sm font-medium text-[var(--color-accent)]">
                <Lightbulb className="mt-0.5 h-4 w-4 shrink-0" />
                <span>10만원 이상 구매 시 10,000원 할인</span>
              </p>
            )}
          </div>

          {step === 4 ? (
          <>
          <button
            type="button"
            onClick={onCheckout}
            disabled={noneSelected || checkingOut}
            className="mt-4 flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#1C3461] py-3.5 text-base font-bold text-white shadow-md shadow-[#1C3461]/20 transition-all hover:-translate-y-0.5 hover:bg-[var(--color-primary-hover)] disabled:translate-y-0 disabled:opacity-40 disabled:hover:translate-y-0"
          >
            {checkingOut ? (
              <>
                <Loader2 className="h-5 w-5 animate-spin" /> 이동 중...
              </>
            ) : (
              "수강신청하기"
            )}
          </button>
          {noneSelected ? (
            <p className="mt-2 text-center text-sm font-medium text-amber-600">
              최소 1개 이상의 강의를 선택해 주세요.
            </p>
          ) : null}
          </>
          ) : null}
        </>
      ) : null}

    </div>
  );
}
