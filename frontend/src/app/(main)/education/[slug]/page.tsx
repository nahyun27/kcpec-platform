import Link from "next/link";
import { JsonLd } from "@/components/seo/JsonLd";
import { PAGE_UPDATED, webPageLd } from "@/lib/seo";
import { courseDisplayTitle } from "@/lib/courseTitle";
import { CourseRatingBadge } from "@/components/reviews/CourseRatingBadge";
import { Reveal } from "@/components/ui/Reveal";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { ArrowRight, CheckCircle2, MessageSquare, ShieldCheck } from "lucide-react";
import { CASE_LANDINGS, getCaseLanding } from "@/lib/caseLandings";
import { CASE_GUIDES, type CaseGuide } from "@/lib/caseGuides";
import type { CourseListItem } from "@/types/course";

const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000/api/v1";

async function fetchCourses(): Promise<CourseListItem[]> {
  try {
    // 관리자 페이지에서 가격을 바꾸면 1분 안에 반영되도록 짧게 둔다.
    const res = await fetch(`${API_BASE_URL}/courses`, { next: { revalidate: 60 } });
    if (!res.ok) return [];
    return await res.json();
  } catch {
    return [];
  }
}

export function generateStaticParams() {
  return CASE_LANDINGS.map((c) => ({ slug: c.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const landing = getCaseLanding(slug);
  if (!landing) return { title: "교육 안내 | KCPEC" };
  const title = `${landing.heading} 수료증 발급·양형자료 | KCPEC`;
  // 검색 결과 설명은 「양형자료」로 찾는 사람이 누르도록 가이드를 소개하는 문구로.
  const guide = CASE_GUIDES[landing.slug];
  const name = guide?.caseName ?? landing.name;
  const description = guide
    ? `${name} 양형자료, 무엇을 언제 준비해야 할까? 필요한 서류와 발급처, 준비 시기, 피해야 할 실수, 자주 묻는 질문까지 정리했습니다. 법원·검찰 제출용 재범방지교육 수료증도 온라인으로 발급받으세요.`
    : landing.intro;
  return {
    title,
    description,
    alternates: { canonical: `/education/${landing.slug}` },
    openGraph: { title, description },
  };
}

export default async function CaseLandingPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const landing = getCaseLanding(slug);
  if (!landing) notFound();

  const guide = CASE_GUIDES[landing.slug];
  const courses = await fetchCourses();
  const matched = landing.courseTitles
    .map((t) => courses.find((c) => c.title === t))
    .filter((c): c is CourseListItem => c != null);

  return (
    <div className="bg-white">
      <JsonLd
        data={webPageLd({
          path: `/education/${landing.slug}`,
          name: `${landing.heading} 수료증 발급·양형자료`,
          dateModified: PAGE_UPDATED["/education"],
        })}
      />
      <section className="relative overflow-hidden bg-gradient-to-b from-[#0a1730] via-[var(--color-primary)] to-[#2A4B8D] px-6 pb-16 pt-28 text-white md:pb-24 md:pt-40 -mt-16 md:-mt-20">
        <div className="relative mx-auto max-w-4xl text-center">
          <div className="mx-auto inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-4 py-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-[var(--color-accent)]" />
            <p className="text-[11px] font-bold uppercase tracking-[0.25em] text-slate-200">
              법원·검찰 제출용 수료증
            </p>
          </div>
          <h1 className="mt-6 font-sans text-3xl font-extrabold tracking-tight sm:text-5xl">
            {landing.heading}
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-[15px] leading-relaxed text-slate-300 sm:text-lg">
            {landing.intro}
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link
              href="/sentencing"
              className="inline-flex items-center gap-2 rounded-full bg-white px-6 py-3 text-sm font-bold text-[var(--color-primary)] shadow-lg transition-transform hover:-translate-y-0.5"
            >
              내 사건에 맞는 교육 추천 받기
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              href="/mypage?tab=inquiry"
              className="inline-flex items-center gap-2 rounded-full border border-white/30 px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-white/10"
            >
              <MessageSquare className="h-4 w-4" />
              1:1 문의
            </Link>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-4xl px-6 py-14 md:py-20">
        <h2 className="font-sans text-xl font-extrabold text-slate-900 sm:text-2xl">
          이런 분께 필요한 교육이에요
        </h2>
        <ul className="mt-6 grid gap-3 sm:grid-cols-3">
          {landing.forWhom.map((line, idx) => (
            <Reveal as="li" key={line} delay={idx * 100} className="flex items-start gap-3 rounded-2xl border border-blue-100 bg-blue-50/50 p-4">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[var(--color-accent)]" />
              <span className="text-[15px] leading-relaxed text-slate-700">{line}</span>
            </Reveal>
          ))}
        </ul>
      </section>

      {guide ? <GuideSection guide={guide} name={guide.caseName ?? landing.name} /> : null}

      <section className="bg-slate-50 px-6 py-14 md:py-20">
        <div className="mx-auto max-w-4xl">
          <h2 className="font-sans text-xl font-extrabold text-slate-900 sm:text-2xl">
            {landing.name} 관련 교육 과정
          </h2>
          {matched.length === 0 ? (
            <p className="mt-6 text-sm text-slate-500">
              과정 정보를 불러오지 못했습니다.{" "}
              <Link href="/courses" className="font-semibold text-[var(--color-primary)] underline">
                전체 강의 보기
              </Link>
            </p>
          ) : (
            <div className="mt-6 grid gap-4 sm:grid-cols-2">
              {matched.map((c) => (
                <Link
                  key={c.id}
                  href={`/courses/${c.id}`}
                  className="group flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-6 shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md"
                >
                  <div>
                    <h3 className="font-sans text-lg font-bold text-slate-900">{courseDisplayTitle(c.title, c.category)}</h3>
                    <CourseRatingBadge courseId={c.id} />
                    {c.description ? (
                      <p className="mt-2 line-clamp-2 text-[13px] leading-relaxed text-slate-500">
                        {c.description}
                      </p>
                    ) : null}
                  </div>
                  <div className="mt-5 flex items-end justify-between">
                    <div>
                      {c.original_price && c.original_price > c.price ? (
                        <p className="text-xs text-slate-400 line-through">
                          {c.original_price.toLocaleString()}원
                        </p>
                      ) : null}
                      <p className="font-sans text-xl font-extrabold text-[var(--color-primary)]">
                        {c.price.toLocaleString()}원
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-1 text-sm font-semibold text-[var(--color-primary)]">
                      자세히 보기
                      <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="mx-auto max-w-4xl px-6 py-14 md:py-20">
        <h2 className="font-sans text-xl font-extrabold text-slate-900 sm:text-2xl">
          신청부터 수료증 발급까지
        </h2>
        <ol className="mt-6 grid gap-4 sm:grid-cols-3">
          {[
            ["1", "회원가입 후 교육 신청", "사건 유형에 맞는 과정을 선택하고 결제합니다."],
            ["2", "모바일·PC로 수강", "언제든 온라인으로 수강하고 퀴즈를 통과합니다."],
            ["3", "제출용 수료증 발급", "수료 후 수료증·서약서를 발급받아 제출합니다."],
          ].map(([n, t, d]) => (
            <li key={n} className="rounded-2xl border border-slate-200 p-5">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--color-primary)] text-xs font-bold text-white">
                {n}
              </span>
              <p className="mt-3 font-bold text-slate-900">{t}</p>
              <p className="mt-1 text-[13px] leading-relaxed text-slate-500">{d}</p>
            </li>
          ))}
        </ol>
        <p className="mt-6 text-xs leading-relaxed text-slate-400">
          수료증은 교육 이수를 증명하는 자료이며, 재판·수사 결과를 보장하지 않습니다. 양형자료의
          구성은 사건에 따라 달라질 수 있으니 1:1 문의로 상담해 주세요.
        </p>
      </section>

      {guide ? <FaqSection guide={guide} name={guide.caseName ?? landing.name} /> : null}

      <section className="border-t border-slate-100 bg-white px-6 py-10">
        <div className="mx-auto max-w-4xl">
          <p className="mb-3 text-xs font-bold uppercase tracking-widest text-slate-400">
            다른 사건 유형 교육
          </p>
          <div className="flex flex-wrap gap-2">
            {CASE_LANDINGS.filter((c) => c.slug !== landing.slug).map((c) => (
              <Link
                key={c.slug}
                href={`/education/${c.slug}`}
                className="rounded-full border border-slate-200 px-4 py-1.5 text-sm font-medium text-slate-600 transition-colors hover:border-[var(--color-primary)] hover:text-[var(--color-primary)]"
              >
                {c.name}
              </Link>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}

function GuideSection({ guide, name }: { guide: CaseGuide; name: string }) {
  // 소제목은 사람들이 AI·검색창에 묻는 문장과 비슷하게, 사건 이름을 넣은 질문형으로.
  // 같은 질문의 행을 하나의 카드로 묶는다(모바일에서 표가 넘치지 않게).
  const groups: { question: string; rows: CaseGuide["checklist"] }[] = [];
  for (const row of guide.checklist) {
    const last = groups[groups.length - 1];
    if (last && last.question === row.question) last.rows.push(row);
    else groups.push({ question: row.question, rows: [row] });
  }
  return (
    <section className="border-t border-slate-100 px-6 py-14 md:py-20">
      <article className="mx-auto max-w-4xl break-keep">
        <p className="text-xs font-bold uppercase tracking-widest text-[var(--color-accent)]">
          양형자료 가이드
        </p>
        <h2 className="mt-2 font-sans text-2xl font-extrabold leading-snug text-slate-900 sm:text-3xl">
          {guide.title}
        </h2>

        <div className="mt-6 rounded-2xl border border-blue-100 bg-blue-50/60 p-5 sm:p-6">
          <p className="text-sm font-bold text-[var(--color-primary)]">핵심 요약</p>
          <ol className="mt-3 space-y-2">
            {guide.summary.map((line, i) => (
              <li key={i} className="flex gap-3 text-[15px] leading-relaxed text-slate-700">
                <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--color-primary)] text-[11px] font-bold text-white">
                  {i + 1}
                </span>
                <span>{line}</span>
              </li>
            ))}
          </ol>
        </div>

        <h3 className="mt-12 font-sans text-lg font-extrabold text-slate-900 sm:text-xl">
          {name} 사건에서 재판부는 무엇을 보나요?
        </h3>
        <p className="mt-3 text-[15px] leading-relaxed text-slate-600">{guide.judgeIntro}</p>
        <ul className="mt-4 grid gap-3 sm:grid-cols-3">
          {guide.judgePoints.map((p) => (
            <li key={p.label} className="rounded-2xl border border-slate-200 p-4">
              <p className="font-bold text-slate-900">{p.label}</p>
              <p className="mt-1 text-[14px] leading-relaxed text-slate-600">{p.text}</p>
            </li>
          ))}
        </ul>

        <h3 className="mt-12 font-sans text-lg font-extrabold text-slate-900 sm:text-xl">
          {name} 양형자료는 무엇을 준비해야 하나요?
        </h3>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {groups.map((g) => (
            <div key={g.question} className="rounded-2xl border border-slate-200 p-5">
              <p className="text-sm font-bold text-[var(--color-primary)]">{g.question}</p>
              <ul className="mt-3 space-y-3">
                {g.rows.map((r) => (
                  <li key={r.docs} className="flex gap-2.5">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-accent)]" />
                    <div>
                      <p className="text-[15px] font-semibold text-slate-900">{r.docs}</p>
                      <p className="mt-0.5 text-[13px] leading-relaxed text-slate-500">{r.where}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <h3 className="mt-12 font-sans text-lg font-extrabold text-slate-900 sm:text-xl">
          {name} 양형자료는 언제부터 준비해야 하나요?
        </h3>
        <ol className="mt-4 space-y-4">
          {guide.steps.map((step, i) => (
            <li key={step.title} className="flex gap-4">
              <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--color-primary)] text-sm font-bold text-white">
                {i + 1}
              </span>
              <div className="pt-1">
                <p className="font-bold text-slate-900">{step.title}</p>
                <ul className="mt-2 space-y-1.5">
                  {step.items.map((it) => (
                    <li key={it} className="text-[15px] leading-relaxed text-slate-600">
                      · {it}
                    </li>
                  ))}
                </ul>
              </div>
            </li>
          ))}
        </ol>

        <h3 className="mt-12 font-sans text-lg font-extrabold text-slate-900 sm:text-xl">
          {name} 양형자료 준비할 때 피해야 할 실수는?
        </h3>
        <ul className="mt-4 space-y-3">
          {guide.mistakes.map((m) => (
            <li key={m.label} className="rounded-2xl border border-amber-200 bg-amber-50/60 p-4">
              <p className="font-bold text-slate-900">{m.label}</p>
              <p className="mt-1 text-[14px] leading-relaxed text-slate-600">{m.text}</p>
            </li>
          ))}
        </ul>

        {guide.note ? (
          <>
            <h3 className="mt-12 font-sans text-lg font-extrabold text-slate-900 sm:text-xl">
              {guide.note.title}
            </h3>
            <div className="mt-3 space-y-3">
              {guide.note.body.map((para) => (
                <p key={para} className="text-[15px] leading-relaxed text-slate-600">
                  {para}
                </p>
              ))}
            </div>
          </>
        ) : null}
      </article>
    </section>
  );
}

function FaqSection({ guide, name }: { guide: CaseGuide; name: string }) {
  // 구글이 「자주 묻는 질문」으로 알아보도록 FAQPage 구조화 데이터를 같이 넣는다.
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: guide.faq.map((f) => ({
      "@type": "Question",
      name: f.q,
      acceptedAnswer: { "@type": "Answer", text: f.a },
    })),
  };
  return (
    <section className="bg-slate-50 px-6 py-14 md:py-20">
      <div className="mx-auto max-w-4xl break-keep">
        <h2 className="font-sans text-xl font-extrabold text-slate-900 sm:text-2xl">
          {name} 양형자료 자주 묻는 질문
        </h2>
        <div className="mt-6 space-y-3">
          {guide.faq.map((f) => (
            <details
              key={f.q}
              className="group rounded-2xl border border-slate-200 bg-white p-5 open:shadow-sm"
            >
              <summary className="flex cursor-pointer list-none items-start justify-between gap-4 font-bold text-slate-900">
                <span>Q. {f.q}</span>
                <span className="mt-0.5 text-slate-400 transition-transform group-open:rotate-45">+</span>
              </summary>
              <p className="mt-3 text-[15px] leading-relaxed text-slate-600">{f.a}</p>
            </details>
          ))}
        </div>
        <p className="mt-6 text-xs leading-relaxed text-slate-400">
          이 글은 일반적인 정보이며, 개별 사건의 법률 판단은 변호사와 상담하시기 바랍니다.
        </p>
      </div>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }}
      />
    </section>
  );
}
