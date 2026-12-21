// 사이트에 보이는 강의명 뒤에 "(재범방지교육)"을 붙인다(2026-12, 변호사님 요청).
// "재범방지교육은 어디 있냐"는 문의와 검색 노출 때문. DB 강의명·수료증·주문 내역은
// 그대로 두고 화면 표시만 바꾼다. 심리상담 상품과 서면 작성·발송비 상품은 제외.
const SUFFIX = " (재범방지교육)";

export function courseDisplayTitle(title: string, category?: string | null): string {
  if (!title) return title;
  if (category === "심리상담") return title;
  if (/재범방지|작성|발송비/.test(title)) return title;
  return title + SUFFIX;
}
