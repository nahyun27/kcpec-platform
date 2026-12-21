import { Scale } from "lucide-react";
import { Reveal } from "@/components/ui/Reveal";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { COURT_CASES } from "@/lib/courtCases";

// [[ ]] 로 감싼 부분을 형광펜으로 칠해 보여준다.
function Highlighted({ text }: { text: string }) {
  const parts = text.split(/(\[\[.*?\]\])/g);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith("[[") ? (
          <mark
            key={i}
            className="rounded-sm bg-[linear-gradient(transparent_55%,#fde68a_55%)] px-0.5 font-bold text-slate-900"
          >
            {p.slice(2, -2)}
          </mark>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  );
}

// 검색엔진·AI 검색용 구조화 데이터(판결 인용).
const JSON_LD = {
  "@context": "https://schema.org",
  "@type": "ItemList",
  name: "재범방지교육 수료를 양형에 참작한 판례",
  itemListElement: COURT_CASES.map((c, i) => ({
    "@type": "ListItem",
    position: i + 1,
    item: {
      "@type": "Quotation",
      text: c.quote.replace(/\[\[|\]\]/g, ""),
      about: `${c.offense} 재범방지교육 양형 참작`,
      creator: { "@type": "Organization", name: c.court },
      description: `${c.court} ${c.date} 선고 ${c.caseNo} 판결 · ${c.result}`,
    },
  })),
};

export function CourtCasesSection() {
  return (
    <section id="court-cases" className="bg-white py-16 md:py-28">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(JSON_LD) }}
      />
      <div className="mx-auto max-w-6xl px-4 md:px-6">
        <Reveal>
          <SectionHeading
            eyebrow="Court Cases"
            title={
              <>
                법원은 재범방지교육 수료를
                <br className="sm:hidden" /> 양형에 반영합니다
              </>
            }
            description="교육 수료를 양형에 참작한 실제 판결문의 판결 이유 일부입니다."
          />
        </Reveal>

        <div className="hide-scrollbar -mx-4 mt-10 flex snap-x gap-4 overflow-x-auto px-4 pb-4 sm:mx-0 sm:mt-14 sm:grid sm:grid-cols-2 sm:gap-6 sm:overflow-visible sm:px-0 sm:pb-0 lg:grid-cols-3">
          {COURT_CASES.map((c, idx) => (
            <Reveal key={c.caseNo} delay={idx * 80} className="w-[290px] shrink-0 snap-center sm:w-auto">
              <article className="flex h-full flex-col rounded-2xl border border-slate-200 bg-[#FAFBFD] p-5 shadow-sm md:p-6">
                <div className="flex items-start gap-2.5">
                  <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--color-primary)]/10 text-[var(--color-primary)]">
                    <Scale className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-extrabold text-slate-900">{c.court}</p>
                    <p className="text-xs text-slate-500">
                      {c.date} 선고 {c.caseNo}
                    </p>
                  </div>
                </div>
                <p className="mt-3 inline-block self-start rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-600">
                  {c.offense}
                </p>
                <blockquote className="mt-3 flex-1 border-l-2 border-slate-200 pl-3 text-[13.5px] leading-relaxed text-slate-600">
                  <Highlighted text={c.quote} />
                </blockquote>
                <p className="mt-4 border-t border-slate-200 pt-3 text-xs font-semibold text-slate-700">
                  선고 결과 · <span className="text-[var(--color-primary)]">{c.result}</span>
                </p>
              </article>
            </Reveal>
          ))}
        </div>
        <p className="mt-6 text-center text-xs leading-relaxed text-slate-500">
          ※ 판결문 원문에서 판결 이유 일부를 옮긴 것입니다. 형량은 사건마다 여러 사정을 종합해 정해지며, 교육 수료가 같은 결과를 보장하지는 않습니다.
        </p>
      </div>
    </section>
  );
}
