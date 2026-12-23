// 검색엔진·AI 검색용 공통 정보(2026-10). 서버 컴포넌트에서만 쓴다.
// 구조화 데이터(JSON-LD)와 llms.txt 가 같은 회사 정보·소개 문장을 쓰도록 한곳에 둔다.

export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000/api/v1";

export const ORG = {
  name: "한국범죄예방교육센터",
  alternateName: ["KCPEC", "Korea Crime Prevention Education Center", "(주)한국범죄예방교육센터"],
  legalName: "(주)한국범죄예방교육센터",
  founder: "윤승진",
  telephone: "+82-10-6377-3325",
  email: "admin@kcpec.co.kr",
  taxID: "495-86-03325",
  address: {
    streetAddress: "언주로147길 42, 2층 2602호(논현동)",
    addressLocality: "강남구",
    addressRegion: "서울특별시",
    addressCountry: "KR",
  },
  // 공식 채널(네이버 블로그·플레이스·유튜브 등). AI·검색엔진이 "이 기관이 맞다"를
  // 판단하는 데 쓰인다. 주소를 받으면 여기에 추가(2026-12, 변호사님 확인 중).
  sameAs: [] as string[],
} as const;

// 페이지별 마지막 내용 수정일(사이트맵 lastmod·구조화 데이터 dateModified).
// 검색엔진·AI 가 최신 정보인지 판단하는 근거라, 해당 페이지 내용을 크게 고치면
// 날짜도 같이 올린다(2026-12, 서치어드바이저 최적화).
export const PAGE_UPDATED: Record<string, string> = {
  "/": "2026-12-23", // 판례 섹션(12-21), 이미지 설명·구조화 데이터 보완(12-23)
  "/courses": "2026-12-21", // 강의명 (재범방지교육) 표시
  "/sentencing": "2026-12-21",
  "/sentencing-certificate": "2026-12-09",
  "/guide": "2026-12-14", // 환불 안내 문구
  "/counseling": "2026-11-17",
  "/detention": "2026-12-01",
  "/community": "2026-11-17",
  "/education": "2026-12-21", // 사건별 안내(강의명 표시)
  "/courses/[id]": "2026-12-21",
};

import { ABOUT_PARAGRAPHS } from "./seoText";

export { ABOUT_PARAGRAPHS };

export const ORG_DESCRIPTION = ABOUT_PARAGRAPHS.join(" ");

export async function fetchApi<T>(path: string, revalidate = 600): Promise<T | null> {
  try {
    const res = await fetch(`${API_BASE_URL}${path}`, { next: { revalidate } });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export function organizationLd() {
  return {
    "@context": "https://schema.org",
    "@type": "EducationalOrganization",
    "@id": `${SITE_URL}/#organization`,
    name: ORG.name,
    alternateName: ORG.alternateName,
    legalName: ORG.legalName,
    url: SITE_URL,
    logo: `${SITE_URL}/images/logo-vertical.png`,
    description: ORG_DESCRIPTION,
    founder: { "@type": "Person", name: ORG.founder },
    telephone: ORG.telephone,
    email: ORG.email,
    taxID: ORG.taxID,
    address: { "@type": "PostalAddress", ...ORG.address },
    areaServed: "KR",
    contactPoint: {
      "@type": "ContactPoint",
      contactType: "customer service",
      telephone: ORG.telephone,
      email: ORG.email,
      areaServed: "KR",
      availableLanguage: "Korean",
    },
    knowsAbout: ["재범방지교육", "양형자료", "수료증", "준법교육", "심리상담 의견서", "반성문", "탄원서"],
    ...(ORG.sameAs.length > 0 ? { sameAs: ORG.sameAs } : {}),
  };
}

// 페이지 자체 정보(마지막 수정일 포함). 검색엔진·AI 가 내용의 최신성을 판단할 때 쓴다.
export function webPageLd(page: { path: string; name: string; description?: string; dateModified: string; datePublished?: string }) {
  return {
    "@context": "https://schema.org",
    "@type": "WebPage",
    "@id": `${SITE_URL}${page.path}#webpage`,
    url: `${SITE_URL}${page.path}`,
    name: page.name,
    ...(page.description ? { description: page.description } : {}),
    inLanguage: "ko-KR",
    isPartOf: { "@id": `${SITE_URL}/#website` },
    about: { "@id": `${SITE_URL}/#organization` },
    ...(page.datePublished ? { datePublished: page.datePublished } : {}),
    dateModified: page.dateModified,
  };
}

export function websiteLd() {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    "@id": `${SITE_URL}/#website`,
    url: SITE_URL,
    name: ORG.name,
    alternateName: "KCPEC",
    inLanguage: "ko-KR",
    publisher: { "@id": `${SITE_URL}/#organization` },
  };
}

// FAQ 답변은 관리자 입력 텍스트 그대로(줄바꿈만 공백으로).
export function faqPageLd(items: { question: string; answer: string }[]) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map((f) => ({
      "@type": "Question",
      name: f.question,
      acceptedAnswer: { "@type": "Answer", text: f.answer.replace(/\s+/g, " ").trim() },
    })),
  };
}

export function courseLd(course: {
  id: number;
  title: string;
  description: string | null;
  price: number;
  created_at?: string | null;
  rating?: { average: number; count: number } | null;
}) {
  const published = course.created_at ? course.created_at.slice(0, 10) : undefined;
  const modified =
    published && published > PAGE_UPDATED["/courses/[id]"] ? published : PAGE_UPDATED["/courses/[id]"];
  return {
    "@context": "https://schema.org",
    "@type": "Course",
    name: `${course.title} 재범방지교육`,
    description:
      course.description ??
      `${course.title} 재범방지교육 온라인 과정 — 수료 시 법원·검찰 제출용 수료증을 발급합니다.`,
    url: `${SITE_URL}/courses/${course.id}`,
    inLanguage: "ko-KR",
    ...(published ? { datePublished: published } : {}),
    dateModified: modified,
    provider: { "@id": `${SITE_URL}/#organization`, "@type": "Organization", name: ORG.name, sameAs: SITE_URL },
    offers: {
      "@type": "Offer",
      category: "Paid",
      price: course.price,
      priceCurrency: "KRW",
      availability: "https://schema.org/InStock",
      url: `${SITE_URL}/courses/${course.id}`,
    },
    hasCourseInstance: {
      "@type": "CourseInstance",
      courseMode: "Online",
    },
    ...(course.rating && course.rating.count >= 3
      ? {
          aggregateRating: {
            "@type": "AggregateRating",
            ratingValue: course.rating.average,
            reviewCount: course.rating.count,
            bestRating: 5,
            worstRating: 1,
          },
        }
      : {}),
  };
}
