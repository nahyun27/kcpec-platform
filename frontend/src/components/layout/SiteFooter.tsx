import Link from "next/link";
import { Logo } from "@/components/ui/Logo";

// 예전엔 메인(홈) 페이지 안에만 있어서, 홈을 거치지 않고 링크로 바로
// 들어온 다른 페이지(강의/상담/마이페이지 등)에는 회사 정보·이용약관·
// 개인정보처리방침 링크가 전혀 없었다 — (main) 레이아웃으로 옮겨 전체
// 페이지에 공통 노출되도록 함(2026-09).
export function SiteFooter() {
  return (
    <footer className="border-t border-slate-200 bg-[var(--color-primary)] pt-16 text-white">
      <div className="mx-auto grid max-w-7xl gap-12 px-4 md:px-6 pb-12 md:grid-cols-12">
        <div className="space-y-6 md:col-span-5 lg:col-span-4">
          <Logo variant="white" />
          <p className="text-sm leading-relaxed text-slate-400">
            {/* 구글이 메인 검색 설명으로 이 문단을 가져가서, 「국내 최다·가장 확실한」 같은
                광고 문구 대신 하는 일을 사실대로 적는다(2026-12). */}
            사건 유형별 재범방지교육과 심리상담 의견서를 운영하는 온라인 교육기관입니다.
            교육을 마치면 발급번호가 들어간 수료증과 서약서를 PDF로 발급해, 경찰·검찰·법원에
            제출할 양형자료를 준비할 수 있습니다.
          </p>
        </div>

        <div className="md:col-span-7 lg:col-span-8 grid grid-cols-1 gap-8 sm:grid-cols-2">
          <div className="space-y-4">
            <h4 className="font-sans text-lg font-bold text-white">고객지원</h4>
            <ul className="space-y-3 text-sm text-slate-400">
              <li>
                <span className="block text-slate-500 mb-1">상담문의</span>
                <a href="tel:01063773325" className="font-medium text-white hover:text-[var(--color-accent)] transition-colors">
                  010-6377-3325
                </a>
              </li>
              <li>
                <span className="block text-slate-500 mb-1">이메일</span>
                <a href="mailto:admin@kcpec.co.kr" className="font-medium text-white hover:text-[var(--color-accent)] transition-colors">
                  admin@kcpec.co.kr
                </a>
              </li>
            </ul>
          </div>

          <div className="space-y-4">
            <h4 className="font-sans text-lg font-bold text-white">회사 정보</h4>
            <ul className="space-y-2 text-sm text-slate-400 leading-relaxed">
              <li><strong className="text-slate-300">상호:</strong> (주)한국범죄예방교육센터</li>
              <li><strong className="text-slate-300">대표:</strong> 윤승진</li>
              <li><strong className="text-slate-300">주소:</strong> 서울 강남구 언주로147길 42, 2층 2602호(논현동)</li>
              <li><strong className="text-slate-300">사업자등록번호:</strong> 495-86-03325</li>
              <li><strong className="text-slate-300">통신판매업신고:</strong> 제2024-서울강남-02655호</li>
              <li><strong className="text-slate-300">전화:</strong> 010-6377-3325</li>
            </ul>
          </div>
        </div>
      </div>

      <div className="border-t border-white/10 bg-black/20">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 px-4 md:px-6 py-6 sm:flex-row">
          <p className="text-sm text-slate-500">
            ⓒ 2024 한국범죄예방교육센터. All rights reserved.
          </p>
          <div className="flex gap-4 text-sm text-slate-500">
            <Link href="/sentencing-certificate" className="hover:text-white transition-colors">양형자료 수료증 안내</Link>
            <Link href="/terms" className="hover:text-white transition-colors">이용약관</Link>
            <Link href="/privacy" className="hover:text-white transition-colors font-medium">개인정보처리방침</Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
