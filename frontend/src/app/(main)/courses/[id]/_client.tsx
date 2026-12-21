"use client";

import { CourseRating } from "@/components/reviews/CourseRating";
import { courseDisplayTitle } from "@/lib/courseTitle";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  getCourseDetail,
  getCourseProgress,
  getCourseReviews,
  tokenStorage,
} from "@/lib/api";
import type { CourseDetail, CourseReview } from "@/types/course";
import { CourseThumbnail } from "@/components/CourseThumbnail";
import { PaymentTrustNote } from "@/components/ui/PaymentTrustNote";
import { useMobileCtaSpace } from "@/components/ui/useMobileCtaSpace";
import { ReviewWriteForm } from "@/components/features/ReviewWriteForm";
import { Spinner } from "@/components/ui/Spinner";
import { useDialog } from "@/components/ui/DialogProvider";
import {
  ArrowLeft,
  BookOpen,
  ChevronDown,
  Clock,
  FileText,
  MessageSquare,
  PlayCircle,
  Star,
} from "lucide-react";

function StarRow({ rating }: { rating: number }) {
  return (
    <div className="inline-flex gap-0.5" aria-label={`${rating}점`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          className={`h-3.5 w-3.5 ${n <= rating ? "fill-amber-400 text-amber-400" : "fill-slate-100 text-slate-200"}`}
        />
      ))}
    </div>
  );
}

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}분 ${s.toString().padStart(2, "0")}초`;
}

function formatReviewDate(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()}`;
}

export default function CourseDetailPage({
  id,
  initialCourse = null,
}: {
  id: string;
  /** 서버에서 미리 불러온 강의 정보 — 있으면 첫 화면부터 목차·소개가 HTML 로
   * 나간다(자바스크립트를 실행하지 않는 AI 수집기도 읽을 수 있게, 2026-12).
   * 비공개 강의처럼 서버(비로그인)로 못 불러온 경우는 null 이고 예전처럼 브라우저가 불러온다. */
  initialCourse?: CourseDetail | null;
}) {
  const courseId = Number(id);
  const router = useRouter();
  const dialog = useDialog();

  const [course, setCourse] = useState<CourseDetail | null>(initialCourse);
  const [loading, setLoading] = useState(initialCourse == null);
  // 서버가 첫 화면용 정보를 줬는지 — 다시 불러오기가 실패해도 그 화면을 유지한다.
  const hadInitialRef = useRef(initialCourse != null);
  const [error, setError] = useState<string | null>(null);
  // null = 미확정 (로딩 또는 비로그인 판정 전)
  const [isEnrolled, setIsEnrolled] = useState<boolean | null>(null);
  const [reviews, setReviews] = useState<CourseReview[]>([]);
  const [reviewsLoaded, setReviewsLoaded] = useState(false);
  const [reviewTotal, setReviewTotal] = useState(0);
  const [reviewPage, setReviewPage] = useState(1);
  const [reviewsLoadingMore, setReviewsLoadingMore] = useState(false);
  const [averageRating, setAverageRating] = useState<number | null>(null);
  const [expandedReviews, setExpandedReviews] = useState<Set<number>>(new Set());
  const [showReviewModal, setShowReviewModal] = useState(false);
  const [sidebarFlash, setSidebarFlash] = useState(false);
  useMobileCtaSpace();
  const sidebarRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    getCourseDetail(courseId)
      .then((data) => {
        if (!cancelled) setCourse(data);
      })
      .catch(() => {
        // 서버가 이미 넘겨준 정보가 있으면 그대로 보여준다(다시 불러오기 실패는 무시).
        if (!cancelled && !hadInitialRef.current) setError("강의 정보를 불러오지 못했습니다.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [courseId]);

  // 후기 — 로그인 여부 무관 공개 조회.
  useEffect(() => {
    let cancelled = false;
    getCourseReviews(courseId, 1)
      .then((data) => {
        if (!cancelled) {
          setReviews(data.items);
          setReviewTotal(data.total);
          setReviewPage(1);
          setAverageRating(data.average_rating);
        }
      })
      .catch(() => {
        /* 후기 로드 실패는 전체 페이지를 막지 않음 — 빈 배열로 노출 */
      })
      .finally(() => {
        if (!cancelled) setReviewsLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [courseId]);

  async function reloadReviews() {
    try {
      const data = await getCourseReviews(courseId, 1);
      setReviews(data.items);
      setReviewTotal(data.total);
      setReviewPage(1);
      setAverageRating(data.average_rating);
    } catch {
      /* 재조회 실패해도 기존 목록 유지 */
    }
  }

  async function loadMoreReviews() {
    setReviewsLoadingMore(true);
    try {
      const nextPage = reviewPage + 1;
      const data = await getCourseReviews(courseId, nextPage);
      setReviews((prev) => [...prev, ...data.items]);
      setReviewPage(nextPage);
    } catch {
      /* 실패해도 기존 목록 유지 */
    } finally {
      setReviewsLoadingMore(false);
    }
  }

  function handleOpenReviewModal() {
    if (!tokenStorage.getAccess()) {
      router.push(`/login?next=/courses/${courseId}`);
      return;
    }
    setShowReviewModal(true);
  }

  // 수강 등록 여부 — 비로그인이면 false, 로그인 + 미등록(404)도 false.
  useEffect(() => {
    let cancelled = false;
    if (!tokenStorage.getAccess()) {
      setIsEnrolled(false);
      return;
    }
    getCourseProgress(courseId)
      .then(() => {
        if (!cancelled) setIsEnrolled(true);
      })
      .catch(() => {
        if (!cancelled) setIsEnrolled(false);
      });
    return () => {
      cancelled = true;
    };
  }, [courseId]);

  function handlePlayClick() {
    // 비로그인 → 로그인 페이지로 (next 으로 복귀 경로 보존)
    if (!tokenStorage.getAccess()) {
      router.push(`/login?next=/courses/${courseId}`);
      return;
    }
    // 결제 완료(=enrollment 생성) 사용자면 바로 수강. 아니면 사이드바 강조.
    if (isEnrolled) {
      router.push(`/courses/${courseId}/watch`);
      return;
    }
    sidebarRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    setSidebarFlash(true);
    setTimeout(() => setSidebarFlash(false), 1500);
  }

  async function handleRepurchase() {
    const ok = await dialog.confirm(
      `이미 수강한 강의예요. 다시 결제하면 진도와 퀴즈가 처음부터 시작되고, 수강 기간도 새로 생겨요.\n이미 받은 수료증은 그대로 남아요.`,
      { title: "다시 구매할까요?", confirmText: "다시 구매하기", cancelText: "취소" },
    );
    if (ok) router.push(`/checkout?course_id=${courseId}`);
  }

  async function handleStart() {
    // 이미 결제한 사용자는 바로 수강 페이지로 — 추천 유도 없이 즉시 이동.
    if (isEnrolled) {
      router.push(`/courses/${courseId}/watch`);
      return;
    }
    // 구매 직전 — 다른 강의와 묶어 사면 할인받을 수 있는 "맞춤강의 추천"
    // 흐름으로 유도. 여기서 발길을 돌리지 않으면 이 강의만 바로 결제 진행.
    const wantsRecommendation = await dialog.confirm(
      "여러 강의를 한 번에 결제할 수 있어요.\n간단한 질문에 답하고 나에게 맞는 강의 조합을 추천받아보시겠어요?",
      {
        title: "맞춤강의 추천",
        confirmText: "추천받기",
        cancelText: "이 강의만 구매하기",
      },
    );
    if (wantsRecommendation) {
      router.push("/sentencing");
      return;
    }
    if (!tokenStorage.getAccess()) {
      router.push(`/login?next=/checkout?course_id=${courseId}`);
      return;
    }
    // 사전결제 — 결제 완료 시 백엔드가 자동으로 enrollment 생성.
    router.push(`/checkout?course_id=${courseId}`);
  }

  function toggleReview(id: number) {
    setExpandedReviews((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  if (loading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <Spinner size="md" tone="accent" />
          <p className="text-sm font-medium text-zinc-500">불러오는 중...</p>
        </div>
      </div>
    );
  }
  if (error || !course) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <div className="rounded-2xl border border-red-200 bg-red-50 p-8 text-center text-red-600 shadow-sm">
          <p className="text-lg font-semibold">{error ?? "강의를 찾을 수 없습니다."}</p>
          <Link href="/courses" className="mt-4 inline-block font-medium underline underline-offset-4 hover:text-red-800">
            목록으로 돌아가기
          </Link>
        </div>
      </div>
    );
  }

  const totalDuration = course.lectures.reduce((acc, l) => acc + l.duration_seconds, 0);

  return (
    <div className="min-h-screen bg-slate-50/50 pb-24">
      {/* Top Navigation Bar */}
      <div className="border-b border-slate-200/60 bg-white/80 backdrop-blur-md sticky top-0 z-40">
        <div className="mx-auto max-w-6xl px-6 pt-6 pb-4 flex items-center justify-between">
          <Link
            href="/courses"
            className="inline-flex items-center gap-2 text-sm font-semibold text-slate-500 transition-colors hover:text-[var(--color-primary)]"
          >
            <ArrowLeft className="h-4 w-4" />
            강의 목록
          </Link>
        </div>
      </div>

      {/* Hero Section */}
      <section className="bg-white border-b border-slate-200/60 pt-10 pb-16">
        <div className="mx-auto max-w-6xl px-6">
          <div className="grid grid-cols-1 gap-12 lg:grid-cols-2 lg:items-center">
            <div className="space-y-6">
              <span className="inline-flex items-center rounded-full bg-blue-50 px-3 py-1.5 text-xs font-bold tracking-wide text-blue-700 ring-1 ring-inset ring-blue-600/20">
                {course.category}
              </span>
              <h1 className="font-sans text-3xl font-extrabold leading-tight text-slate-900 sm:text-4xl lg:text-5xl lg:leading-[1.15]">
                {courseDisplayTitle(course.title, course.category)}
              </h1>
              <CourseRating courseId={course.id} category={course.category} />
              <p className="whitespace-pre-wrap text-lg leading-relaxed text-slate-600 max-w-xl">
                {course.description ?? "자세한 설명은 추후 업데이트됩니다."}
              </p>
              <div className="flex flex-wrap items-center gap-6 pt-4 text-sm font-medium text-slate-600">
                <div className="flex items-center gap-2">
                  <div className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-100 text-slate-500">
                    <BookOpen className="h-5 w-5" />
                  </div>
                  <span>총 {course.lectures.length}강</span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-100 text-slate-500">
                    <Clock className="h-5 w-5" />
                  </div>
                  <span>{formatDuration(totalDuration)}</span>
                </div>
              </div>
            </div>

            {/* Video Thumbnail */}
            <div className="relative mx-auto w-full max-w-lg lg:ml-auto lg:mr-0">
              <div className="absolute -inset-4 rounded-[2rem] bg-gradient-to-br from-[var(--color-primary)]/20 to-transparent blur-2xl"></div>
              <div className="relative overflow-hidden rounded-3xl border border-slate-200/60 bg-white shadow-2xl">
                <CourseThumbnail category={course.category} title={course.title} thumbnailUrl={course.thumbnail_url}>
                  <div
                    className="absolute inset-0 flex items-center justify-center bg-black/20 transition-all hover:bg-black/30 group cursor-pointer"
                    onClick={handlePlayClick}
                  >
                    <div className="flex h-20 w-20 items-center justify-center rounded-full bg-white/95 shadow-xl backdrop-blur-sm transition-transform duration-300 group-hover:scale-110">
                      <PlayCircle className="h-10 w-10 text-[var(--color-primary)] ml-1" />
                    </div>
                  </div>
                </CourseThumbnail>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Main Content */}
      <div className="mx-auto max-w-6xl px-6 pt-12">
        <div className="grid grid-cols-1 gap-12 lg:grid-cols-3">
          
          <div className="lg:col-span-2 space-y-16">
            
            {/* Curriculum Section */}
            <section className="space-y-6">
              <div className="flex items-center gap-3">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--color-primary)]/10 text-[var(--color-primary)]">
                  <BookOpen className="h-5 w-5" />
                </div>
                <h2 className="font-sans text-2xl font-extrabold text-slate-900">
                  커리큘럼
                </h2>
              </div>
              <ol className="overflow-hidden rounded-2xl border border-slate-200/60 bg-white shadow-sm">
                {course.lectures.map((lec, idx) => (
                  <li key={lec.id} className="group flex items-start justify-between gap-4 border-b border-slate-100 px-6 py-5 last:border-none transition-colors hover:bg-slate-50/80">
                    <div className="flex min-w-0 flex-1 items-start gap-5">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-50 text-sm font-bold text-slate-400 ring-1 ring-inset ring-slate-200 group-hover:bg-[var(--color-primary)]/5 group-hover:text-[var(--color-primary)] group-hover:ring-[var(--color-primary)]/20 transition-all">
                        {String(idx + 1).padStart(2, "0")}
                      </div>
                      <span className="min-w-0 break-keep pt-2 text-[15px] font-bold leading-snug text-slate-700 group-hover:text-slate-900">
                        {lec.title}
                      </span>
                    </div>
                    <span className="mt-2 flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-slate-50 px-3 py-1 text-[13px] font-semibold text-slate-500 ring-1 ring-inset ring-slate-200">
                      <Clock className="h-3.5 w-3.5" />
                      {formatDuration(lec.duration_seconds)}
                    </span>
                  </li>
                ))}
              </ol>
            </section>

            {/* Reviews Section */}
            <section className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--color-primary)]/10 text-[var(--color-primary)]">
                    <MessageSquare className="h-5 w-5" />
                  </div>
                  <h2 className="whitespace-nowrap font-sans text-2xl font-extrabold text-slate-900">
                    수강 후기
                  </h2>
                  {reviewsLoaded && reviewTotal > 0 ? (
                    <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-slate-600">
                      {reviewTotal}
                    </span>
                  ) : null}
                  {reviewsLoaded && averageRating != null ? (
                    <div className="flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 ring-1 ring-inset ring-amber-200">
                      <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                      <span className="text-[13px] font-bold text-amber-700">
                        {averageRating.toFixed(1)}
                      </span>
                    </div>
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={handleOpenReviewModal}
                  className="whitespace-nowrap rounded-full bg-white px-4 py-2 text-[13px] font-bold text-slate-700 shadow-sm ring-1 ring-inset ring-slate-200 transition-colors hover:bg-slate-50"
                >
                  후기 작성하기
                </button>
              </div>
              
              {!reviewsLoaded ? (
                <div className="flex items-center justify-center rounded-2xl border border-dashed border-slate-200 bg-white/50 py-16">
                  <Spinner size="sm" tone="primary" />
                </div>
              ) : reviews.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-white py-16 text-center text-slate-500 shadow-sm">
                  <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-slate-50">
                    <MessageSquare className="h-7 w-7 text-slate-300" />
                  </div>
                  <p className="font-semibold text-slate-900">아직 등록된 후기가 없습니다.</p>
                  <p className="mt-1 text-sm text-slate-500">이 강의의 첫 번째 수강 후기를 남겨보세요.</p>
                </div>
              ) : (
                <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-1">
                  {reviews.map((r) => {
                    const expanded = expandedReviews.has(r.id);
                    return (
                      <li
                        key={r.id}
                        className="rounded-2xl border border-slate-200/60 bg-white p-6 shadow-sm transition-shadow hover:shadow-md"
                      >
                        <div className="mb-3 flex items-center justify-between">
                          <div className="flex items-center gap-3">
                            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--color-primary)]/10 font-bold text-[var(--color-primary)]">
                              익
                            </div>
                            <span className="font-bold text-slate-900">익명 수강생</span>
                          </div>
                          <span className="text-[13px] font-medium text-slate-400">
                            {formatReviewDate(r.created_at)}
                          </span>
                        </div>
                        <div className="mb-3">
                          <StarRow rating={r.rating} />
                        </div>
                        {r.content ? (
                          <p
                            className={`whitespace-pre-wrap text-[15px] leading-relaxed text-slate-600 ${
                              expanded ? "" : "line-clamp-3"
                            }`}
                          >
                            {r.content}
                          </p>
                        ) : null}
                        {r.content.length > 120 ? (
                          <button
                            type="button"
                            onClick={() => toggleReview(r.id)}
                            className="mt-3 text-[13px] font-bold text-[var(--color-primary)] hover:underline"
                          >
                            {expanded ? "접기" : "더보기"}
                          </button>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )}

              {reviewsLoaded && reviews.length < reviewTotal ? (
                <div className="flex justify-center pt-2">
                  <button
                    type="button"
                    onClick={loadMoreReviews}
                    disabled={reviewsLoadingMore}
                    className="rounded-full border border-slate-200 bg-white px-6 py-2.5 text-sm font-bold text-slate-700 shadow-sm transition-colors hover:bg-slate-50 disabled:opacity-60"
                  >
                    {reviewsLoadingMore ? "불러오는 중..." : `후기 더보기 (${reviews.length}/${reviewTotal})`}
                  </button>
                </div>
              ) : null}
            </section>

            <PurchaseInfoSection />
          </div>

          {/* Sticky Sidebar (Right) */}
          <div className="lg:col-span-1">
            <div
              ref={sidebarRef}
              className={`sticky top-28 overflow-hidden rounded-3xl border bg-white shadow-xl shadow-slate-200/50 transition-all duration-500 ${
                sidebarFlash
                  ? "border-[var(--color-primary)] ring-4 ring-[var(--color-primary)]/20 scale-[1.02]"
                  : "border-slate-200/60"
              }`}
            >
              <div className="bg-slate-50/50 p-6 border-b border-slate-100">
                <h3 className="font-sans text-xl font-extrabold text-slate-900 mb-2">수강 신청</h3>
                <p className="text-[13px] font-medium text-slate-500">
                  {isEnrolled
                    ? "결제가 완료되었습니다. 바로 학습을 시작할 수 있습니다."
                    : "결제 즉시 학습을 시작할 수 있습니다."}
                </p>
              </div>

              <div className="p-6">
                <div className="space-y-4 mb-8">
                  <Stat icon={<BookOpen className="h-5 w-5" />} label="총 강의 수" value={`${course.lectures.length}강`} />
                  <Stat icon={<Clock className="h-5 w-5" />} label="총 학습 시간" value={formatDuration(totalDuration)} />
                  <div className="my-4 h-px w-full bg-slate-100"></div>
                  <Stat
                    icon={<FileText className="h-5 w-5" />}
                    label="수강 금액"
                    highlight
                    value={
                      course.original_price != null && course.original_price > course.price ? (
                        <span className="flex items-baseline gap-1.5">
                          <span className="text-sm font-medium text-slate-400 line-through">
                            {course.original_price.toLocaleString()}원
                          </span>
                          {course.price.toLocaleString()}원
                        </span>
                      ) : (
                        `${course.price.toLocaleString()}원`
                      )
                    }
                  />
                  <p className="text-[11px] font-medium text-slate-400 mt-1 pl-7">
                    * 결제 완료 시 즉시 수강 가능하며, 진도와 퀴즈를 모두 완료(수료)하면 수료증 PDF를 발급받으실 수 있습니다.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleStart}
                  className="group relative flex w-full items-center justify-center overflow-hidden rounded-2xl bg-[var(--color-primary)] px-8 py-4 font-bold text-white shadow-lg shadow-[var(--color-primary)]/25 transition-all hover:-translate-y-1 hover:shadow-xl hover:shadow-[var(--color-primary)]/40"
                >
                  <div className="absolute inset-0 flex h-full w-full justify-center [transform:skew(-12deg)_translateX(-150%)] group-hover:duration-1000 group-hover:[transform:skew(-12deg)_translateX(150%)]">
                    <div className="relative h-full w-8 bg-white/20"></div>
                  </div>
                  <span className="text-[15px]">
                    {isEnrolled ? "수강하러 가기" : "결제하고 수강 시작"}
                  </span>
                </button>
                {!isEnrolled ? <PaymentTrustNote className="mt-3 justify-center" /> : null}
                {/* (2026-12) 이미 들은 강의를 다시 듣고 싶다는 손님 요청으로 재구매를 연다. */}
                {isEnrolled ? (
                  <button
                    type="button"
                    onClick={handleRepurchase}
                    className="mt-3 w-full text-center text-[13px] font-semibold text-slate-500 underline underline-offset-2 hover:text-slate-800"
                  >
                    처음부터 다시 듣기 (재구매)
                  </button>
                ) : null}
              </div>
            </div>
          </div>

        </div>
      </div>

      {/* 모바일 하단 고정 바: 결제 상자가 커리큘럼·후기 아래 맨 끝에 있어 한참
          내려가야 보였다(2026-10). 같은 handleStart 를 쓴다. */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 px-4 pb-[max(env(safe-area-inset-bottom),12px)] pt-3 shadow-[0_-8px_24px_-12px_rgba(15,23,42,0.18)] backdrop-blur lg:hidden">
        <div className="mx-auto flex max-w-xl items-center gap-3">
          <div className="min-w-0 flex-1">
            {course.original_price != null && course.original_price > course.price && !isEnrolled ? (
              <p className="text-[11px] font-medium text-slate-400 line-through">
                {course.original_price.toLocaleString()}원
              </p>
            ) : null}
            <p className="truncate text-[17px] font-extrabold text-slate-900">
              {isEnrolled ? course.title : `${course.price.toLocaleString()}원`}
            </p>
          </div>
          <button
            type="button"
            onClick={handleStart}
            className="shrink-0 rounded-xl bg-[var(--color-primary)] px-5 py-3 text-[15px] font-bold text-white shadow-lg shadow-[var(--color-primary)]/25 active:scale-[0.98]"
          >
            {isEnrolled ? "수강하러 가기" : "결제하고 수강 시작"}
          </button>
        </div>
      </div>

      {showReviewModal && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4 py-10 backdrop-blur-sm"
          onClick={() => setShowReviewModal(false)}
        >
          <div
            className="w-full max-w-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <ReviewWriteForm
              fixedCourseId={courseId}
              fixedCourseTitle={course.title}
              fixedCourseCategory={course.category}
              onCancel={() => setShowReviewModal(false)}
              onCreated={async () => {
                setShowReviewModal(false);
                await reloadReviews();
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}

function Stat({ icon, label, value, highlight = false }: { icon: React.ReactNode; label: string; value: React.ReactNode; highlight?: boolean }) {
  return (
    <div className="flex items-center justify-between py-1.5">
      <div className="flex items-center gap-3 text-slate-500">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-50 text-slate-400 ring-1 ring-inset ring-slate-200/60">
          {icon}
        </div>
        <span className="text-[14px] font-semibold">{label}</span>
      </div>
      <span className={`font-bold tracking-tight ${highlight ? 'text-[var(--color-primary)] text-lg' : 'text-slate-900 text-base'}`}>{value}</span>
    </div>
  );
}

// ---------- 구매 안내 (배송/환불/저작권) --------------------------------------

const PURCHASE_INFO_ITEMS: { title: string; body: string }[] = [
  {
    title: "배송 및 수강기간",
    body: "본 서비스는 배송 상품이 아닌 한국범죄예방교육센터 홈페이지에서 수강 가능한 디지털 상품입니다. 수강 기간은 30일입니다.",
  },
  {
    title: "교환 및 환불 정책",
    body: "단순 변심으로 인한 환불: 결제 오류에 대한 환불이나 취소 또는 결제 후 7일 이내(단, 강의를 수강하지 않은 상태, 상담 의뢰 진행하지 않은 상태)에는 전액 환불이 가능합니다.\n환불 불가 사유: 강의 수강 시작 후 또는 상담 의뢰 후 환불이나 취소는 불가합니다.",
  },
  {
    title: "저작권 보호 안내",
    body: "클래스를 구성하는 영상 및 자료 일체는 저작권이 인정되는 저작물로서 관련 법령에 따라 보호됩니다.\n저작권자의 허락 없이 영상 또는 자료를 복제·배포 또는 전송하거나 변경·편집하는 경우 관련 법령에 따라 처벌받을 수 있습니다.",
  },
];

function PurchaseInfoSection() {
  const [openIndex, setOpenIndex] = useState<number | null>(null);

  return (
    <section className="space-y-4">
      <h2 className="font-sans text-xl font-extrabold text-slate-900">구매 안내</h2>
      <div className="overflow-hidden rounded-2xl border border-slate-200/60 bg-white shadow-sm">
        {PURCHASE_INFO_ITEMS.map((item, idx) => {
          const open = openIndex === idx;
          return (
            <div key={item.title} className={idx > 0 ? "border-t border-slate-100" : ""}>
              <button
                type="button"
                onClick={() => setOpenIndex(open ? null : idx)}
                className="flex w-full items-center justify-between px-5 py-4 text-left"
              >
                <span className="text-sm font-bold text-slate-800">{item.title}</span>
                <ChevronDown
                  className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${
                    open ? "rotate-180" : ""
                  }`}
                />
              </button>
              {open ? (
                <p className="whitespace-pre-wrap px-5 pb-4 text-[13px] leading-relaxed text-slate-600">
                  {item.body}
                </p>
              ) : null}
            </div>
          );
        })}
      </div>
      <Link
        href="/#faq"
        className="inline-flex items-center gap-1.5 text-sm font-bold text-[var(--color-primary)] hover:underline"
      >
        자주 묻는 질문 더 보기
      </Link>
    </section>
  );
}
