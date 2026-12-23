"use client";

import Link from "next/link";
import { Spinner } from "@/components/ui/Spinner";
import { SiteFooter } from "@/components/layout/SiteFooter";
import { Reveal } from "@/components/ui/Reveal";
import { CountUp } from "@/components/ui/CountUp";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { useCallback, useEffect, useState } from "react";
import { getFaqs, getPosts } from "@/lib/api";
import type { Faq, PostListItem } from "@/types/community";
import SiteHeader from "@/components/layout/SiteHeader";
import { CASE_LANDINGS } from "@/lib/caseLandings";
import { ABOUT_PARAGRAPHS } from "@/lib/seoText";
import { CourtCasesSection } from "@/components/home/CourtCasesSection";
import { ReviewSheet } from "@/components/reviews/ReviewSheet";
import { Stars } from "@/components/reviews/Stars";
import {
  MIN_REVIEWS_TO_SHOW,
  formatAverage,
  formatReviewDate,
  useReviewSummary,
} from "@/components/reviews/reviewSummary";
import {
  ArrowRight,
  Car,
  ChevronDown,
  Dices,
  Eye,
  Hand,
  Pill,
  ShieldAlert,
  Smartphone,
  UserX,
  Wallet,
  CreditCard,
  FileDown,
  FileText,
  PartyPopper,
  PlayCircle,
  Quote,
  Scale,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  Users,
} from "lucide-react";


const STEPS = [
  { n: "01", title: "강의 선택", desc: "내 사건과 관련된 교육 과정을 선택합니다." },
  { n: "02", title: "수강 신청·결제", desc: "강의를 수강 신청하고 결제합니다." },
  { n: "03", title: "강의 수강", desc: "완강 및 퀴즈 통과 시 수료." },
  { n: "04", title: "자료 수령", desc: "수료증을 PDF 로 즉시 수령." },
];

export default function HomePage({ initialFaqs }: { initialFaqs: Faq[] | null }) {
  return (
    <div className="flex min-h-full flex-1 flex-col bg-[var(--color-muted)]">
      <SiteHeader />
      <Hero />
      <TrustSection />
      <CourtCasesSection />
      <StepsSection />
      <CaseTypesSection />
      <ReviewsSection />
      <AboutSection />
      <SamplesSection />
      <LawyerPartnerBanner />
      <FaqSection initialFaqs={initialFaqs} />
      <SiteFooter />
    </div>
  );
}

// ---------- case types (사건 유형별 교육 바로가기) ---------------------------

// 사건 유형 바로가기 아이콘 — CASE_LANDINGS 의 slug 기준(없으면 기본 아이콘).
const CASE_ICONS: Record<string, typeof Scale> = {
  "drunk-driving": Car,
  "sexual-crime": ShieldAlert,
  prostitution: UserX,
  violence: Hand,
  "property-crime": Wallet,
  drugs: Pill,
  gambling: Dices,
  "digital-crime": Smartphone,
  stalking: Eye,
  "law-compliance": Scale,
};

function CaseTypesSection() {
  return (
    <section className="bg-white px-4 py-14 md:px-6 md:py-20">
      <div className="mx-auto max-w-5xl">
        <Reveal>
          <SectionHeading
            eyebrow="By case"
            title="사건 유형별 재범방지교육"
            description="내 사건과 같은 유형의 교육을 바로 확인하세요."
          />
        </Reveal>
        <p className="-mt-4 mb-6 text-center text-sm text-slate-500 md:-mt-8">
          양형자료로 낼 수료증이 처음이신가요?{" "}
          <Link href="/sentencing-certificate" className="font-semibold text-[var(--color-accent)] underline underline-offset-2">
            양형자료 수료증 안내 보기
          </Link>
        </p>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-5">
          {CASE_LANDINGS.map((c, idx) => {
            const Icon = CASE_ICONS[c.slug] ?? Scale;
            return (
              <Reveal key={c.slug} delay={(idx % 5) * 60}>
                <Link
                  href={`/education/${c.slug}`}
                  className="group flex h-full items-center gap-3 rounded-2xl border border-slate-200/80 bg-white px-4 py-3.5 shadow-sm transition-all duration-300 hover:-translate-y-1 hover:border-blue-200 hover:shadow-lg hover:shadow-blue-900/5"
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-[var(--color-accent)] transition-colors duration-300 group-hover:bg-[var(--color-accent)] group-hover:text-white">
                    <Icon className="h-5 w-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-bold text-slate-800">{c.name}</span>
                    <span className="flex items-center gap-0.5 text-[11.5px] font-medium text-slate-400 transition-colors group-hover:text-[var(--color-accent)]">
                      교육 보기 <ArrowRight className="h-3 w-3" />
                    </span>
                  </span>
                </Link>
              </Reveal>
            );
          })}
        </div>
      </div>
    </section>
  );
}

// ---------- hero -----------------------------------------------------------

function Hero() {
  return (
    <section className="relative flex items-center justify-center overflow-hidden bg-[var(--color-primary)] -mt-16 pt-32 pb-28 md:pb-44 md:pt-44 text-white">
      {/* Noise Texture Overlay */}
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.03]"
        style={{
          backgroundImage: `url("data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='noiseFilter'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.65' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23noiseFilter)'/%3E%3C/svg%3E")`,
        }}
      ></div>
      {/* Subtle Glows */}
      <div className="pointer-events-none absolute -left-[10%] top-0 h-[500px] w-[500px] rounded-full bg-[var(--color-accent)] opacity-20 blur-[120px]"></div>
      <div className="pointer-events-none absolute -right-[10%] bottom-0 h-[600px] w-[600px] rounded-full bg-blue-600 opacity-10 blur-[150px]"></div>
      <HeroDocs />

      <div className="relative z-10 mx-auto flex w-full max-w-7xl flex-col items-center px-4 md:px-6 text-center">
        <div className="mb-6 mx-auto flex w-fit max-w-[92%] items-center gap-2 rounded-2xl sm:rounded-full bg-gradient-to-r from-amber-400 to-orange-400 px-4 py-2 sm:py-1.5 text-[12px] sm:text-sm font-extrabold text-[#1C3461] shadow-lg shadow-orange-500/20 text-center animate-in fade-in slide-in-from-top-4 duration-700 ease-out">
          <PartyPopper className="h-4 w-4 shrink-0" />
          <span>리뉴얼 기념 할인 이벤트 · 50~60% 할인 중! 국내 최저가!</span>
        </div>
        <div className="mb-8 inline-flex items-center rounded-full border border-white bg-white/5 px-4 py-1.5 text-sm font-medium text-white backdrop-blur-md animate-in fade-in slide-in-from-top-4 duration-700 delay-150 ease-out">
          <span>법원 및 수사기관 제출용 신뢰할 수 있는 양형자료</span>
        </div>
        <h1 className="mb-8 font-sans text-4xl font-extrabold leading-[1.15] tracking-tight sm:text-6xl md:text-7xl animate-in fade-in slide-in-from-top-4 duration-700 delay-300 ease-out">
          수사대응 및<br className="lg:hidden" /> 재판 준비
          <br />
          <span className="bg-gradient-to-r from-blue-200 via-white to-blue-100 bg-clip-text text-transparent">
            전문 교육으로 시작하세요
          </span>
        </h1>
        <p className="mb-8 max-w-2xl text-[13px] leading-relaxed text-slate-300 sm:text-lg md:text-xl animate-in fade-in slide-in-from-top-4 duration-700 delay-500 ease-out">
          가장 확실한 <b className="font-extrabold text-red-400">양형 자료</b>를 준비하세요. 재범방지교육을 이수하면 공공기관에
          제출 가능한 교육이수 수료증, 서약서, 심리상담의견서를 과정을 마친{" "}
          <b className="font-extrabold text-red-400">즉시 발급</b>받을 수 있습니다.
        </p>

        <HeroRating />

        <div className="flex flex-col items-center gap-4 animate-in fade-in slide-in-from-bottom-4 duration-700 delay-700 ease-out">
          <Link
            href="/sentencing"
            className="group flex items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-[#1C3461] px-4 py-3 text-sm font-semibold text-white ring-2 ring-white/40 shadow-xl shadow-black/20 transition-all hover:-translate-y-1 hover:bg-[var(--color-primary-hover)] hover:shadow-2xl sm:gap-2 sm:px-8 sm:py-4 sm:text-lg"
          >
            <Sparkles className="h-4 w-4 shrink-0 text-white transition-transform group-hover:rotate-12 sm:h-5 sm:w-5" />
            <span>내 사건에 맞는 교육과정 추천 받기</span>
            <ArrowRight className="h-4 w-4 shrink-0 transition-transform group-hover:translate-x-1 sm:h-5 sm:w-5" />
          </Link>
        </div>
      </div>
    </section>
  );
}

// 히어로 양옆에 실제 발급 서류 샘플을 은은하게 걸쳐 둔다(2026-11). 가운데
// 문구와 겹치지 않게 넓은 화면(xl 이상)에서만, 천천히 몇 px 만 오르내린다.
const HERO_DOCS: { src: string; alt: string; cls: string; delay: string }[] = [
  { src: "/images/hero/certificate.jpg", alt: "수료증 샘플", cls: "left-[3%] top-[17%] w-[190px] -rotate-[8deg]", delay: "0s" },
  { src: "/images/hero/counseling.jpg", alt: "심리상담 의견서 샘플", cls: "-left-[1%] top-[52%] w-[145px] rotate-[6deg]", delay: "-3s" },
  { src: "/images/hero/repentance.jpg", alt: "반성문 샘플", cls: "right-[3%] top-[14%] w-[180px] rotate-[7deg]", delay: "-1.5s" },
  { src: "/images/hero/pledge.jpg", alt: "서약서 샘플", cls: "-right-[1%] top-[56%] w-[140px] -rotate-[5deg]", delay: "-4.5s" },
];

function HeroDocs() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 hidden xl:block">
      {HERO_DOCS.map((d) => (
        <div key={d.src} className={`absolute ${d.cls}`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={d.src}
            alt={d.alt}
            loading="lazy"
            decoding="async"
            className="hero-doc-float w-full rounded-md opacity-[0.16] shadow-2xl shadow-black/40 blur-[0.6px]"
            style={{ animationDelay: d.delay }}
          />
        </div>
      ))}
    </div>
  );
}

// 첫 화면 별점 배지(배민 가게명 밑 "★4.9 (리뷰 1,234)" 같은 역할) + PC에선
// 최근 후기 3개. 누르면 후기 창이 열린다 — 자동으로 뜨지는 않는다.
function HeroRating() {
  const summary = useReviewSummary();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  if (!summary || summary.count < MIN_REVIEWS_TO_SHOW) return null;
  return (
    <div className="mb-10 flex w-full max-w-4xl flex-col items-center gap-4 animate-in fade-in duration-700 delay-500 ease-out">
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-2.5 rounded-2xl bg-white px-4 py-2.5 text-slate-900 shadow-xl shadow-black/20 ring-4 ring-amber-300/50 transition-transform hover:-translate-y-0.5 sm:gap-3.5 sm:px-6 sm:py-3"
      >
        <Stars value={summary.average} className="h-4 w-4 sm:h-5 sm:w-5" />
        <span className="font-sans text-lg font-black sm:text-2xl">{formatAverage(summary.average)}</span>
        <span className="text-xs text-slate-500 sm:text-sm">
          <span className="hidden sm:inline">수강생 </span>후기 {summary.count.toLocaleString()}개
        </span>
        <span className="hidden h-5 w-px bg-slate-200 sm:block" />
        <span className="text-xs font-bold text-[var(--color-accent)] sm:text-sm">
          <span className="hidden sm:inline">후기 보기 </span>›
        </span>
      </button>
      {summary.recent.length > 0 ? (
        <div className="hidden w-full grid-cols-3 gap-3 md:grid">
          {summary.recent.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => setOpen(true)}
              className="rounded-xl border border-white/15 bg-white/10 p-4 text-left backdrop-blur-sm transition-colors hover:bg-white/15"
            >
              <Stars value={r.rating} className="h-3 w-3" emptyClassName="fill-white/20 text-white/20" />
              <p className="mt-2 line-clamp-2 text-sm leading-snug text-white/90">{r.content}</p>
              <p className="mt-2 text-xs text-white/50">
                {r.category ? `${r.category} · ` : ""}
                {formatReviewDate(r.created_at)}
              </p>
            </button>
          ))}
        </div>
      ) : null}
      {open ? <ReviewSheet summary={summary} onClose={close} /> : null}
    </div>
  );
}

// ---------- 한국범죄예방교육센터란? ----------------------------------------
// 검색·AI 요약이 그대로 인용하기 좋게 "무엇을 하는 곳인지"를 정의하는 문단.
// 문장은 src/lib/seo.ts 의 ABOUT_PARAGRAPHS 와 같다(구조화 데이터와 일치).
function AboutSection() {
  return (
    <section id="about" className="bg-white px-4 py-14 md:px-6 md:py-20">
      <Reveal className="mx-auto max-w-3xl">
        <SectionHeading eyebrow="About" title="한국범죄예방교육센터(KCPEC)란?" />
        <div className="space-y-4 text-[15.5px] leading-[1.85] text-slate-600 md:text-[17px]">
          {ABOUT_PARAGRAPHS.map((p) => (
            <p key={p}>{p}</p>
          ))}
        </div>
      </Reveal>
    </section>
  );
}

// ---------- trust section (Bento style) -----------------------------------

const TRUST_STATS = [
  { icon: Users, label: "누적 발급 건수", value: "15,000+" },
  { icon: PlayCircle, label: "국내 최다 교육과정 보유", value: "25개 과정" },
  { icon: FileText, label: "수료증 발급", value: "수강완료 즉시" },
  { icon: ShieldCheck, label: "전문가 감수", value: "100% 검증" },
];

function TrustSection() {
  return (
    <section className="relative z-20 -mt-16 px-4 md:px-6">
      <Reveal className="mx-auto max-w-5xl rounded-3xl border border-slate-200/70 bg-white p-7 shadow-[0_24px_60px_-20px_rgba(15,23,42,0.25)] sm:p-11">
        <div className="grid grid-cols-2 gap-8 md:grid-cols-4">
          {TRUST_STATS.map((s, idx) => (
            <div
              key={s.label}
              className="group flex flex-col items-center text-center transition-all duration-300 hover:-translate-y-1"
              style={{ transitionDelay: `${idx * 60}ms` }}
            >
              <div className="mb-2 flex h-11 w-11 items-center justify-center rounded-xl bg-blue-50 text-[var(--color-accent)] transition-colors duration-300 group-hover:bg-[var(--color-accent)] group-hover:text-white md:h-12 md:w-12">
                <s.icon className="h-5 w-5 md:h-6 md:w-6" />
              </div>
              <dd className="font-sans text-xl font-extrabold text-[var(--color-primary)] md:text-2xl lg:text-3xl whitespace-nowrap">
                <CountUp value={s.value} />
              </dd>
              <dt className="mt-1 text-xs font-medium text-slate-500 md:text-sm">
                {s.label}
              </dt>
            </div>
          ))}
        </div>
      </Reveal>
    </section>
  );
}

// ---------- 변호사 사무실 파트너 모집 ------------------------------------------

function LawyerPartnerBanner() {
  return (
    <section className="px-4 py-12 md:px-6 md:py-16">
      <Reveal className="mx-auto max-w-5xl overflow-hidden rounded-3xl border border-blue-100 bg-gradient-to-br from-blue-50 via-white to-indigo-50 p-8 text-center shadow-[0_20px_50px_-24px_rgba(37,99,235,0.35)] sm:p-12">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--color-primary)] text-white">
          <Scale className="h-6 w-6" />
        </div>
        <h2 className="mt-4 font-sans text-xl font-black text-slate-900 sm:text-2xl">
          변호사 사무실 파트너 모집
        </h2>
        <p className="mx-auto mt-3 max-w-xl text-sm leading-relaxed text-slate-600 sm:text-base">
          의뢰인 양형자료 준비를 KCPEC과 함께하세요. 사건 유형만 선택하면 필요한 교육과
          제출 서류를 자동으로 안내하고, 의뢰인은 결제 시 안내받은 추천 코드를 입력해
          10% 할인을 받을 수 있습니다.
        </p>
        <Link
          href="/partner"
          className="mt-6 inline-flex items-center rounded-full bg-[var(--color-primary)] px-6 py-2.5 text-sm font-bold text-white shadow-md hover:bg-[var(--color-primary-hover)]"
        >
          변호사 파트너 안내 보기 →
        </Link>
      </Reveal>
    </section>
  );
}

// ---------- reviews ---------------------------------------------------------

// 카드마다 조금씩 다른 아바타 톤을 순환시켜 밋밋함을 덜어냄 (실명 대신
// "익명" 이니셜만 있어서 색으로라도 개별감을 줌). 브랜드 블루 계열 안에서만.
const REVIEW_AVATAR_TONES = [
  "from-[var(--color-primary)] to-blue-600",
  "from-blue-500 to-indigo-500",
  "from-indigo-500 to-[var(--color-primary)]",
  "from-sky-500 to-blue-600",
  "from-[var(--color-accent)] to-blue-500",
  "from-blue-600 to-indigo-600",
];

function ReviewsSection() {
  const [reviews, setReviews] = useState<PostListItem[] | null>(null);

  useEffect(() => {
    // 별점만 남긴 후기는 글이 없어 카드로 보여줄 게 없으니 빼고 6개.
    getPosts("review", 1, 20)
      .then((res) => setReviews(res.items.filter((r) => r.content?.trim()).slice(0, 6)))
      .catch(() => setReviews([]));
  }, []);

  return (
    <section className="relative overflow-hidden py-14 md:py-28">
      {/* 은은한 배경 글로우 — 히어로와 같은 톤으로 페이지 전체 통일감 */}
      <div className="pointer-events-none absolute -left-32 top-10 h-72 w-72 rounded-full bg-blue-100/50 blur-[110px]" />
      <div className="pointer-events-none absolute -right-32 bottom-0 h-80 w-80 rounded-full bg-indigo-100/40 blur-[120px]" />

      <div className="relative mx-auto max-w-7xl px-4 md:px-6">
        <Reveal className="mb-8 md:mb-14 flex flex-col items-start justify-between gap-6 md:flex-row md:items-end">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-3 py-1 text-xs font-bold uppercase tracking-widest text-[var(--color-primary)] ring-1 ring-blue-500/20">
              Testimonials
            </span>
            <h2 className="mt-3 font-sans text-3xl font-extrabold tracking-tight text-[var(--color-primary)] sm:text-4xl">
              수강생 후기
            </h2>
            <p className="mt-4 text-lg text-slate-600">
              실제로 교육을 이수하신 분들의 이야기입니다.
            </p>
          </div>
          <Link
            href="/community?tab=review"
            className="group flex items-center gap-1 rounded-full border border-zinc-200 bg-white px-5 py-2.5 text-sm font-semibold text-zinc-700 shadow-sm transition-all hover:border-[var(--color-primary)] hover:text-[var(--color-primary)]"
          >
            <span>전체 후기 보기</span>
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
          </Link>
        </Reveal>

        {reviews == null ? (
          <div className="flex min-h-[300px] flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-300 bg-white/50 p-8 text-center text-zinc-500">
            <Spinner size="sm" tone="accent" />
            <p className="mt-4 font-medium">후기를 불러오는 중입니다...</p>
          </div>
        ) : reviews.length === 0 ? (
          <div className="flex min-h-[200px] flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-300 bg-white/50 p-8 text-center text-zinc-500">
            <p className="font-medium">아직 등록된 후기가 없습니다.</p>
          </div>
        ) : (
          // 모바일은 카드를 옆으로 넘겨 보게(세로로 6개 쌓이면 너무 길다), 태블릿 이상은 격자.
          <div className="hide-scrollbar -mx-4 flex snap-x snap-mandatory gap-4 overflow-x-auto px-4 pb-2 sm:mx-0 sm:grid sm:grid-cols-2 sm:gap-6 sm:overflow-visible sm:px-0 sm:pb-0 lg:grid-cols-3">
            {reviews.map((r, idx) => (
              <Reveal
                key={r.id}
                delay={(idx % 3) * 120}
                className="group relative flex h-full w-[84%] shrink-0 snap-center flex-col overflow-hidden rounded-2xl sm:w-auto border border-zinc-200 bg-white p-6 md:p-7 shadow-sm transition-all duration-300 hover:-translate-y-1.5 hover:border-[var(--color-primary)]/20 hover:shadow-xl hover:shadow-[var(--color-primary)]/10"
              >
                <Quote
                  className="pointer-events-none absolute -right-1 -top-1 h-16 w-16 -rotate-6 text-blue-50 transition-colors duration-300 group-hover:text-blue-100"
                  strokeWidth={1.5}
                  aria-hidden
                />

                <div className="relative mb-4 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-0.5">
                    {Array.from({ length: 5 }).map((_, i) => (
                      <Star
                        key={i}
                        className={`h-4 w-4 ${
                          i < r.rating
                            ? "fill-amber-400 text-amber-400"
                            : "fill-slate-100 text-slate-200"
                        }`}
                      />
                    ))}
                  </div>
                  {r.course_category ? (
                    <span className="inline-flex w-fit items-center rounded-full bg-blue-50 px-3 py-1 text-xs font-bold text-[var(--color-accent)]">
                      {r.course_category}
                    </span>
                  ) : null}
                </div>

                <p className="relative line-clamp-4 flex-1 text-[15px] leading-relaxed text-slate-700">
                  &ldquo;{r.content}&rdquo;
                </p>

                <div className="relative mt-5 flex items-center gap-3 border-t border-slate-100 pt-4">
                  <div
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-sm font-bold text-white shadow-sm ${
                      REVIEW_AVATAR_TONES[idx % REVIEW_AVATAR_TONES.length]
                    }`}
                  >
                    익
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-slate-800">
                      익명 수강생
                    </p>
                    <p className="text-xs text-slate-400">
                      수강생 · {new Date(r.created_at).toLocaleDateString("ko-KR")}
                    </p>
                  </div>
                </div>
              </Reveal>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

// ---------- 4-step guide ---------------------------------------------------

const STEP_ICONS = [Search, CreditCard, PlayCircle, FileDown];
const STEP_TONES = [
  "from-blue-500 to-indigo-500",
  "from-indigo-500 to-[var(--color-primary)]",
  "from-[var(--color-accent)] to-blue-500",
  "from-sky-500 to-blue-600",
];

function StepsSection() {
  return (
    <section id="guide" className="bg-[#FAFBFD] py-16 md:py-28">
      <div className="mx-auto max-w-5xl px-4 md:px-6">
        <Reveal className="mb-10 md:mb-16 text-center">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-3 py-1 text-xs font-bold uppercase tracking-widest text-[var(--color-primary)] ring-1 ring-blue-500/20">
            Guide
          </span>
          <h2 className="mt-3 font-sans text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
            쉽고 빠른 이용 절차
          </h2>
          <p className="mt-2 text-sm text-slate-500 md:text-base">
            복잡한 과정 없이 필요한 서류를 즉시 준비하세요
          </p>
        </Reveal>

        {/* Desktop: Horizontal Flow / Mobile: Compact Horizontal List */}
        <div className="relative">
          {/* 데스크톱 전용: 아이콘 사이를 잇는 연결선 (진행 흐름을 시각적으로 표현) */}
          <div className="pointer-events-none absolute inset-x-0 top-7 hidden h-px bg-gradient-to-r from-transparent via-slate-200 to-transparent md:block" />

          <div className="flex flex-col gap-4 md:flex-row md:justify-between md:gap-5 relative z-10">
            {STEPS.map((s, idx) => {
              const Icon = STEP_ICONS[idx];
              return (
                <Reveal
                  key={s.n}
                  delay={idx * 120}
                  className="flex items-center gap-4 bg-white p-4 rounded-2xl border border-slate-100 shadow-sm md:flex-col md:items-center md:text-center md:p-6 md:flex-1 md:rounded-3xl md:shadow-md transition-all duration-300 hover:-translate-y-1.5 hover:shadow-xl hover:shadow-[var(--color-primary)]/10"
                >
                  {/* Left (Mobile) / Top (Desktop) - Icon & Number Badge */}
                  <div className="relative shrink-0 flex items-center justify-center">
                    <div
                      className={`flex h-12 w-12 md:h-14 md:w-14 items-center justify-center rounded-2xl bg-gradient-to-br text-white shadow-md ring-4 ring-white ${STEP_TONES[idx]}`}
                    >
                      <Icon className="h-6 w-6 md:h-7 md:w-7" />
                    </div>
                    <span className="absolute -top-1.5 -right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-white text-[10px] font-extrabold text-[var(--color-primary)] ring-2 ring-slate-100 shadow-sm">
                      {s.n}
                    </span>
                  </div>

                  {/* Right (Mobile) / Bottom (Desktop) - Text Content */}
                  <div className="flex-1 md:mt-3 text-left md:text-center">
                    <h3 className="font-sans text-base font-bold text-slate-800 md:text-lg">
                      {s.title}
                    </h3>
                    <p className="mt-1 text-xs sm:text-sm leading-relaxed text-slate-500 break-keep">
                      {s.desc}
                    </p>
                  </div>
                </Reveal>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}

// ---------- 서류 예시 ------------------------------------------------------

const SAMPLES = [
  { src: "/images/sample-certificate.png", caption: "수료증 예시" },
  { src: "/images/sample-counseling.png", caption: "심리상담 의견서 예시" },
  { src: "/images/sample-pledge.png", caption: "서약서 예시" },
];

function SamplesSection() {
  const [selectedImg, setSelectedImg] = useState<{ src: string; caption: string } | null>(null);

  return (
    <section id="samples" className="bg-[#F8F9FA] py-16 md:py-28">
      <div className="mx-auto max-w-6xl px-4 md:px-6 text-center">
        <Reveal>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-3 py-1 text-xs font-bold uppercase tracking-widest text-[var(--color-primary)] ring-1 ring-blue-500/20">
            Documents
          </span>
          {/* 모바일은 줄 길이를 고르게(text-balance), 강제 줄바꿈은 태블릿부터 */}
          <h2 className="mx-auto mt-3 max-w-[22rem] text-balance font-sans text-[22px] font-extrabold leading-snug tracking-tight text-slate-900 sm:max-w-none sm:text-3xl md:text-4xl">
            교육과 상담을 통해 변화된 자신을 발견하고
            <br className="hidden sm:block" />{" "}
            건전한 사회구성원으로 복귀할 수 있습니다.
          </h2>
        </Reveal>

        {/* Horizontal scroll container on mobile, 3-column grid on desktop */}
        <div className="hide-scrollbar -mx-4 mt-10 flex snap-x gap-4 overflow-x-auto px-4 pb-4 sm:mx-0 sm:mt-14 sm:grid sm:grid-cols-3 sm:gap-8 sm:px-0 sm:pb-0">
          {SAMPLES.map((s, idx) => (
            <Reveal key={s.src} delay={idx * 120} className="w-[180px] shrink-0 snap-center sm:w-auto">
              <figure
                onClick={() => setSelectedImg(s)}
                className="group overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm transition-all duration-300 hover:-translate-y-1.5 hover:rotate-[0.5deg] hover:shadow-xl hover:shadow-[var(--color-primary)]/10 cursor-pointer"
              >
                <div className="overflow-hidden">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={s.src}
                    alt={s.caption}
                    className="aspect-[3/4] w-full object-cover transition-transform duration-500 group-hover:scale-105"
                  />
                </div>
                <figcaption className="border-t border-zinc-100 py-3.5 text-xs sm:text-sm font-semibold text-slate-700">
                  {s.caption}
                </figcaption>
              </figure>
            </Reveal>
          ))}
        </div>
        <p className="mt-6 text-xs text-slate-500">
          ※ 위 이미지는 샘플로, 교육 과정 별로 일부 상이합니다. (클릭 시 확대)
        </p>
      </div>

      {/* Image Modal for Zoom */}
      {selectedImg && (
        <div 
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm transition-opacity duration-300 p-4"
          onClick={() => setSelectedImg(null)}
        >
          <div 
            className="relative max-h-[90vh] max-w-[95vw] sm:max-w-md overflow-hidden rounded-3xl bg-white p-2 shadow-2xl animate-in zoom-in-95 duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={selectedImg.src}
              alt={selectedImg.caption}
              className="max-h-[70vh] w-auto rounded-2xl object-contain mx-auto"
            />
            <div className="flex items-center justify-between px-4 py-3 border-t border-slate-100 mt-2">
              <span className="text-sm font-bold text-slate-800">{selectedImg.caption}</span>
              <button 
                type="button"
                onClick={() => setSelectedImg(null)}
                className="rounded-full bg-slate-100 px-4 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-200 transition-colors"
              >
                닫기
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

// ---------- FAQ ------------------------------------------------------------

// 서버에서 미리 받은 FAQ 로 시작한다 — 페이지 원본(검색 로봇이 받는 HTML)에 답변까지
// 들어가야 검색·AI 요약이 읽을 수 있다(2026-10). 서버에서 못 받았을 때만 화면에서 불러온다.
function FaqSection({ initialFaqs }: { initialFaqs: Faq[] | null }) {
  const [openIdx, setOpenIdx] = useState<number | null>(0);
  const [faqs, setFaqs] = useState<Faq[] | null>(initialFaqs);

  useEffect(() => {
    if (initialFaqs != null) return;
    getFaqs()
      .then(setFaqs)
      .catch(() => setFaqs([]));
  }, [initialFaqs]);

  return (
    <section id="faq" className="bg-white py-16 md:py-28">
      <div className="mx-auto max-w-4xl px-4 md:px-6">
        <Reveal className="mb-8 md:mb-12 text-center">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-3 py-1 text-xs font-bold uppercase tracking-widest text-[var(--color-primary)] ring-1 ring-blue-500/20">
            FAQ
          </span>
          <h2 className="mt-3 font-sans text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
            자주 묻는 질문
          </h2>
        </Reveal>

        {faqs == null ? (
          <div className="flex min-h-[160px] items-center justify-center">
            <Spinner size="sm" tone="accent" />
          </div>
        ) : (
          <div className="space-y-4">
            {faqs.map((item, idx) => {
              const isOpen = openIdx === idx;
              return (
                <div
                  key={item.id}
                  className={`overflow-hidden rounded-2xl border transition-colors duration-300 ${isOpen ? 'border-[var(--color-accent)] bg-blue-50/30' : 'border-zinc-200 bg-white hover:border-zinc-300'}`}
                >
                  <button
                    type="button"
                    onClick={() => setOpenIdx(isOpen ? null : idx)}
                    className="flex w-full items-center justify-between gap-4 px-4 md:px-6 py-5 text-left"
                  >
                    <span className={`font-sans text-base font-bold sm:text-lg ${isOpen ? 'text-[var(--color-primary)]' : 'text-slate-800'}`}>
                      Q. {item.question}
                    </span>
                    <ChevronDown
                      className={`h-5 w-5 shrink-0 text-slate-400 transition-transform duration-300 ${
                        isOpen ? "rotate-180 text-[var(--color-accent)]" : ""
                      }`}
                    />
                  </button>
                  <div
                    className={`grid transition-all duration-300 ease-in-out ${
                      isOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
                    }`}
                  >
                    <div className="overflow-hidden">
                      <div className="whitespace-pre-line px-4 md:px-6 pb-6 pt-2 text-base leading-relaxed text-slate-600">
                        <span className="font-bold text-[var(--color-accent)] mr-2">A.</span>
                        {item.answer}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="mt-10 text-center">
          <Link
            href="/community?tab=faq"
            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--color-primary)] px-5 py-2.5 text-sm font-bold text-[var(--color-primary)] transition-colors hover:bg-[var(--color-primary)] hover:text-white"
          >
            더 많은 질문 보기
            <ChevronDown className="h-4 w-4 -rotate-90" />
          </Link>
        </div>
      </div>
    </section>
  );
}

