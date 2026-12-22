"use client";

import { PostImageGallery } from "@/components/features/PostImages";
import { Fragment, Suspense, useEffect, useMemo, useState, type FormEvent } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { isAxiosError } from "axios";
import { TiptapEditor } from "@/components/ui/TiptapEditor";
import {
  createFaq,
  createNotice,
  createPost,
  deleteAdminNotice,
  deleteAdminPost,
  deleteFaq,
  getAdminFaqs,
  getNotice,
  getNotices,
  getPost,
  getPosts,
  patchAdminNotice,
  patchAdminPost,
  patchAdminPostReply,
  aiDraftAdminPostReply,
  patchFaq,
  uploadNoticeAttachment,
  getPostAuthorOrders,
} from "@/lib/api";
import type { AdminOrderRow, AdminUser } from "@/types/admin";
import {
  COMMUNITY_LABEL,
  FAQ_CATEGORY_LABEL,
  type CommunityCategory,
  type Faq,
  type FaqCategory,
  type NoticeCategory,
  type NoticeListItem,
  type PostCategory,
  type PostListItem,
} from "@/types/community";
import { useDialog } from "@/components/ui/DialogProvider";
import { UserEnrollmentsModal } from "@/components/features/UserEnrollmentsModal";

type UnifiedRow = {
  table: "notice" | "post";
  id: number;
  category: CommunityCategory;
  title: string;
  author: string;
  view_count: number;
  created_at: string;
  is_pinned?: boolean;
  // Q&A 답변 모달용 (Q&A 카테고리에서만 채워짐)
  question_content?: string | null;
  admin_reply?: string | null;
  // 수강후기 전용 — 목록에서 별점과 전문을 바로 확인하기 위함
  content?: string | null;
  rating?: number;
};

// 작성자 표시 규칙: 사용자 생성 카테고리(QNA/REVIEW)는 실제 author_name,
// 그 외는 "관리자" 로 통일.
function displayAuthor(category: CommunityCategory, author: string): string {
  if (category === "qna" || category === "review") return author;
  return "관리자";
}

// 폼 모달 공용 — 변경사항이 있으면 닫기 전 확인.
async function confirmClose(
  isDirty: boolean,
  onClose: () => void,
  confirmFn: (message: string) => Promise<boolean>,
) {
  if (isDirty && !(await confirmFn("변경사항이 저장되지 않았습니다. 그래도 닫으시겠습니까?"))) {
    return;
  }
  onClose();
}

type Filter = "all" | CommunityCategory | "faq";

const SIDEBAR: { key: Filter; label: string }[] = [
  { key: "all", label: "전체 게시물" },
  { key: "qna", label: "1:1 문의" },
  { key: "review", label: "수강 후기" },
  { key: "notice", label: "공지사항" },
  { key: "resource", label: "자료실" },
  { key: "column", label: "전문가 칼럼" },
  { key: "faq", label: "자주 묻는 질문" },
];

const ADMIN_WRITABLE: CommunityCategory[] = ["notice", "resource", "column"];

export default function AdminCommunityPageWrapper() {
  // useSearchParams 사용을 위해 Suspense 경계로 감싼다 (Next.js 요구사항).
  return (
    <Suspense fallback={null}>
      <AdminCommunityPage />
    </Suspense>
  );
}

function isFilter(v: unknown): v is Filter {
  return (
    v === "all" ||
    v === "notice" ||
    v === "resource" ||
    v === "qna" ||
    v === "column" ||
    v === "review" ||
    v === "faq"
  );
}

function AdminCommunityPage() {
  const dialog = useDialog();
  const search = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const tabParam = search.get("tab");
  const filter: Filter = isFilter(tabParam) ? tabParam : "all";
  // 1:1 문의는 작성자·관리자만 보는 글이라 조회수가 의미 없어 열을 뺀다(2026-12).
  const showViews = filter !== "qna";

  function setFilter(next: Filter) {
    const params = new URLSearchParams(search.toString());
    if (next === "all") params.delete("tab");
    else params.set("tab", next);
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  const [notices, setNotices] = useState<NoticeListItem[]>([]);
  const [qnas, setQnas] = useState<PostListItem[]>([]);
  const [columns, setColumns] = useState<PostListItem[]>([]);
  const [reviews, setReviews] = useState<PostListItem[]>([]);
  const [faqs, setFaqs] = useState<Faq[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<UnifiedRow | null>(null);
  const [openReviewId, setOpenReviewId] = useState<number | null>(null);
  const [replying, setReplying] = useState<UnifiedRow | null>(null);
  const [faqFormOpen, setFaqFormOpen] = useState<"new" | Faq | null>(null);

  // getNotices/getPosts 는 백엔드에서 size<=100 으로 강제된다. 게시물이 100건을
  // 넘으면(예: 실제 후기 158건) 한 번의 호출로는 일부만 보이므로, total 을 보고
  // 다음 페이지를 계속 이어붙여 전체를 가져온다.
  async function fetchAllNotices(category?: NoticeCategory): Promise<NoticeListItem[]> {
    const size = 100;
    const first = await getNotices(category, 1, size);
    const all = [...first.items];
    for (let page = 2; all.length < first.total; page++) {
      const next = await getNotices(category, page, size);
      if (next.items.length === 0) break;
      all.push(...next.items);
    }
    return all;
  }

  async function fetchAllPosts(category: PostCategory): Promise<PostListItem[]> {
    const size = 100;
    const first = await getPosts(category, 1, size);
    const all = [...first.items];
    for (let page = 2; all.length < first.total; page++) {
      const next = await getPosts(category, page, size);
      if (next.items.length === 0) break;
      all.push(...next.items);
    }
    return all;
  }

  async function reload() {
    setError(null);
    try {
      const [n, q, c, r, f] = await Promise.all([
        fetchAllNotices(),
        fetchAllPosts("qna"),
        fetchAllPosts("column"),
        fetchAllPosts("review"),
        getAdminFaqs(),
      ]);
      setNotices(n);
      setQnas(q);
      setColumns(c);
      setReviews(r);
      setFaqs(f);
    } catch {
      setError("목록을 불러오지 못했습니다.");
    }
  }

  useEffect(() => {
    reload();
  }, []);

  // 1:1 문의 알림 메일의 "답변하러 가기" 버튼(?tab=qna&post=123)으로 들어온 경우,
  // 목록이 로드되면 해당 문의의 답변 모달을 자동으로 연다.
  const openPostParam = search.get("post");
  useEffect(() => {
    if (!openPostParam || qnas.length === 0) return;
    const id = Number(openPostParam);
    const target = qnas.find((q) => q.id === id);
    if (target) {
      setReplying({
        table: "post",
        id: target.id,
        category: "qna",
        title: target.title,
        author: target.author_name,
        view_count: target.view_count,
        created_at: target.created_at,
        question_content: target.content,
        admin_reply: target.admin_reply,
      });
    }
    // URL 을 깔끔하게 정리(다시 새로고침해도 모달이 또 안 열리게).
    const params = new URLSearchParams(search.toString());
    params.delete("post");
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openPostParam, qnas]);

  const counts = useMemo(() => {
    // "전체 게시물" 은 FAQ 를 포함하지 않음 — FAQ 는 성격이 다른(문서형) 콘텐츠라
    // 별도 카운트로만 보여줌.
    const c: Record<Filter, number> = {
      all: notices.length + qnas.length + columns.length + reviews.length,
      notice: notices.filter((n) => n.category === "notice").length,
      resource: notices.filter((n) => n.category === "resource").length,
      qna: qnas.length,
      column: columns.length,
      review: reviews.length,
      faq: faqs.length,
    };
    return c;
  }, [notices, qnas, columns, reviews, faqs]);

  const rows = useMemo<UnifiedRow[]>(() => {
    const all: UnifiedRow[] = [
      ...notices.map<UnifiedRow>((n) => ({
        table: "notice",
        id: n.id,
        category: n.category,
        title: n.title,
        author: n.author_name,
        view_count: n.view_count,
        created_at: n.created_at,
        is_pinned: n.is_pinned,
      })),
      ...qnas.map<UnifiedRow>((p) => ({
        table: "post",
        id: p.id,
        category: "qna",
        title: p.title,
        author: p.author_name,
        view_count: p.view_count,
        created_at: p.created_at,
        question_content: p.content,
        admin_reply: p.admin_reply,
      })),
      ...columns.map<UnifiedRow>((p) => ({
        table: "post",
        id: p.id,
        category: "column",
        title: p.title,
        author: p.author_name,
        view_count: p.view_count,
        created_at: p.created_at,
      })),
      ...reviews.map<UnifiedRow>((p) => ({
        table: "post",
        id: p.id,
        category: "review",
        title: p.title,
        author: p.author_name,
        view_count: p.view_count,
        created_at: p.created_at,
        content: p.content,
        rating: p.rating,
      })),
    ];
    const filtered = filter === "all" ? all : all.filter((r) => r.category === filter);
    return filtered.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  }, [filter, notices, qnas, columns, reviews]);

  // 작성자 클릭 → 그 회원의 수강·결제 현황 창(2026-12).
  const [authorUser, setAuthorUser] = useState<AdminUser | null>(null);
  async function openAuthor(postId: number) {
    try {
      const { user } = await getPostAuthorOrders(postId);
      if (user) setAuthorUser(user);
      else await dialog.alert("회원 정보가 없는 글입니다(탈퇴했거나 예전 익명 글).");
    } catch {
      await dialog.alert("회원 정보를 불러오지 못했습니다.");
    }
  }

  async function handleDelete(row: UnifiedRow) {
    if (!(await dialog.confirm(`"${row.title}" 을(를) 삭제하시겠습니까?`))) return;
    try {
      if (row.table === "notice") await deleteAdminNotice(row.id);
      else await deleteAdminPost(row.id);
      await reload();
    } catch (err) {
      const detail = isAxiosError(err)
        ? (err.response?.data as { detail?: string } | undefined)?.detail
        : null;
      await dialog.alert(detail ?? "삭제에 실패했습니다.");
    }
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <h1 className="font-sans text-2xl font-bold text-[var(--color-primary)]">
            게시물 관리
          </h1>
          <p className="mt-1 text-sm text-zinc-500">
            공지·자료실·전문가 칼럼 등록 및 사용자 게시물 검열
          </p>
        </div>
        <button
          type="button"
          onClick={() => (filter === "faq" ? setFaqFormOpen("new") : setCreateOpen(true))}
          className="rounded bg-[var(--color-primary)] px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--color-primary-hover)]"
        >
          {filter === "faq" ? "+ FAQ 작성" : "+ 게시물 작성"}
        </button>
      </header>

      {error ? <p className="text-sm text-red-600">{error}</p> : null}

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[220px_minmax(0,1fr)]">
        <aside className="space-y-1 rounded-lg border border-zinc-200 bg-white p-3 text-sm">
          {SIDEBAR.map((s) => (
            <button
              key={s.key}
              type="button"
              onClick={() => setFilter(s.key)}
              className={`flex w-full items-center justify-between rounded px-3 py-2 text-left transition-colors ${
                filter === s.key
                  ? "bg-[var(--color-primary)] text-white"
                  : "text-zinc-700 hover:bg-slate-50"
              }`}
            >
              <span>{s.label}</span>
              <span className="text-xs">{counts[s.key].toLocaleString()}</span>
            </button>
          ))}
        </aside>

        {filter === "faq" ? (
          <FaqAdminTable
            faqs={faqs}
            onEdit={(f) => setFaqFormOpen(f)}
            onReload={reload}
          />
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-200/60 bg-white shadow-sm">
            <table className="w-full whitespace-nowrap text-left text-[13px]">
              <thead className="border-b border-slate-200/60 bg-slate-50/50 text-[12px] font-bold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3">카테고리</th>
                  <th className="px-4 py-3">제목</th>
                  <th className="px-4 py-3">작성자</th>
                  {showViews ? <th className="px-4 py-3 text-right">조회수</th> : null}
                  <th className="px-4 py-3">작성일</th>
                  <th className="px-4 py-3">액션</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={showViews ? 6 : 5} className="px-4 py-10 text-center text-sm text-zinc-500">
                      게시물이 없습니다.
                    </td>
                  </tr>
                ) : (
                  rows.map((r) => (
                    <Fragment key={`${r.table}-${r.id}`}>
                    <tr className="transition-colors hover:bg-slate-50/80">
                      <td className="whitespace-nowrap px-4 py-3 text-xs">
                        <CategoryBadge category={r.category} />
                      </td>
                      <td className="w-full min-w-[260px] max-w-0 px-4 py-3">
                        <div className="flex items-center gap-2">
                          {r.is_pinned ? (
                            <span className="text-[var(--color-accent)]">📌</span>
                          ) : null}
                          {r.category === "review" && r.rating ? (
                            <span
                              className="shrink-0 text-[12px] tracking-tight text-amber-400"
                              title={`별점 ${r.rating}점`}
                            >
                              {"★".repeat(r.rating)}
                              <span className="text-slate-200">{"★".repeat(5 - r.rating)}</span>
                            </span>
                          ) : null}
                          <button
                            type="button"
                            title={r.title}
                            onClick={() =>
                              r.category === "qna"
                                ? setReplying(r)
                                : r.category === "review"
                                  ? setOpenReviewId(openReviewId === r.id ? null : r.id)
                                  : setEditing(r)
                            }
                            className="block min-w-0 truncate text-left text-[13px] font-semibold text-slate-900 hover:text-[var(--color-accent)] hover:underline"
                          >
                            {r.title}
                          </button>
                          {r.category === "review" && r.content ? (
                            <button
                              type="button"
                              onClick={() => setOpenReviewId(openReviewId === r.id ? null : r.id)}
                              className="shrink-0 text-[11px] font-bold text-[var(--color-primary)] hover:underline"
                            >
                              {openReviewId === r.id ? "접기" : "전문 보기"}
                            </button>
                          ) : null}
                          {r.category === "qna" && r.admin_reply ? (
                            <span className="ml-1 shrink-0 rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 ring-1 ring-inset ring-emerald-600/10">
                              답변완료
                            </span>
                          ) : null}
                        </div>
                      </td>
                      <td
                        className="max-w-[120px] truncate whitespace-nowrap px-4 py-3 text-slate-500"
                        title={displayAuthor(r.category, r.author)}
                      >
                        {r.table === "post" && (r.category === "qna" || r.category === "review") ? (
                          <button
                            type="button"
                            onClick={() => openAuthor(r.id)}
                            className="max-w-full truncate text-left text-[var(--color-accent)] hover:underline"
                          >
                            {displayAuthor(r.category, r.author)}
                          </button>
                        ) : (
                          displayAuthor(r.category, r.author)
                        )}
                      </td>
                      {showViews ? (
                        <td className="px-4 py-3 text-right font-medium text-slate-700">
                          {r.view_count.toLocaleString()}
                        </td>
                      ) : null}
                      <td className="px-4 py-3 text-slate-500">
                        {new Date(r.created_at).toLocaleDateString("ko-KR")}
                      </td>
                      <td className="px-4 py-3">
                        <RowActions
                          row={r}
                          onEdit={() => setEditing(r)}
                          onReply={() => setReplying(r)}
                          onDelete={() => handleDelete(r)}
                        />
                      </td>
                    </tr>
                    {r.category === "review" && openReviewId === r.id ? (
                      <tr className="bg-slate-50/60">
                        <td />
                        <td colSpan={showViews ? 5 : 4} className="px-4 pb-4 pt-1">
                          <p className="whitespace-pre-wrap rounded-lg border border-slate-200 bg-white p-4 text-[13px] leading-relaxed text-slate-700">
                            {r.content}
                          </p>
                        </td>
                      </tr>
                    ) : null}
                    </Fragment>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {faqFormOpen ? (
        <FaqFormModal
          initial={faqFormOpen === "new" ? null : faqFormOpen}
          existingFaqs={faqs}
          onClose={() => setFaqFormOpen(null)}
          onSaved={reload}
        />
      ) : null}

      {createOpen ? (
        <CreateModal onClose={() => setCreateOpen(false)} onCreated={reload} />
      ) : null}
      {editing ? (
        <EditModal row={editing} onClose={() => setEditing(null)} onSaved={reload} />
      ) : null}
      {authorUser ? (
        <UserEnrollmentsModal user={authorUser} onClose={() => setAuthorUser(null)} />
      ) : null}
      {replying ? (
        <ReplyModal
          row={replying}
          onClose={() => setReplying(null)}
          onSaved={reload}
        />
      ) : null}
    </div>
  );
}

// ---------- FAQ ---------------------------------------------------------------

const FAQ_CATEGORY_BADGE: Record<FaqCategory, string> = {
  docs: "bg-[var(--color-primary)]/10 text-[var(--color-primary)]",
  refund: "bg-red-100 text-red-700",
  counseling: "bg-blue-100 text-blue-700",
  etc: "bg-zinc-200 text-zinc-700",
};

function FaqAdminTable({
  faqs,
  onEdit,
  onReload,
}: {
  faqs: Faq[];
  onEdit: (faq: Faq) => void;
  onReload: () => void;
}) {
  const dialog = useDialog();

  async function handleDelete(faq: Faq) {
    if (!(await dialog.confirm(`"${faq.question}" 항목을 삭제하시겠습니까?`))) return;
    try {
      await deleteFaq(faq.id);
      await onReload();
    } catch (err) {
      const detail = isAxiosError(err)
        ? (err.response?.data as { detail?: string } | undefined)?.detail
        : null;
      await dialog.alert(detail ?? "삭제에 실패했습니다.");
    }
  }

  async function handleToggleActive(faq: Faq) {
    try {
      await patchFaq(faq.id, { is_active: !faq.is_active });
      await onReload();
    } catch {
      await dialog.alert("상태 변경에 실패했습니다.");
    }
  }

  const sorted = [...faqs].sort((a, b) => a.order_index - b.order_index);

  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200/60 bg-white shadow-sm">
      <table className="w-full text-left text-[13px]">
        <thead className="border-b border-slate-200/60 bg-slate-50/50 text-[12px] font-bold uppercase tracking-wider text-slate-500">
          <tr>
            <th className="px-4 py-3 text-right">순서</th>
            <th className="px-4 py-3">카테고리</th>
            <th className="px-4 py-3">질문</th>
            <th className="px-4 py-3">노출</th>
            <th className="px-4 py-3">액션</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {sorted.length === 0 ? (
            <tr>
              <td colSpan={5} className="px-4 py-10 text-center text-sm text-zinc-500">
                등록된 FAQ가 없습니다.
              </td>
            </tr>
          ) : (
            sorted.map((f) => (
              <tr key={f.id} className="transition-colors hover:bg-slate-50/80">
                <td className="px-4 py-3 text-right font-mono text-slate-400">
                  {f.order_index}
                </td>
                <td className="px-4 py-3 text-xs">
                  <span className={`rounded px-2 py-0.5 text-xs font-semibold ${FAQ_CATEGORY_BADGE[f.category]}`}>
                    {FAQ_CATEGORY_LABEL[f.category]}
                  </span>
                </td>
                <td className="max-w-[420px] px-4 py-3">
                  <span
                    title={f.question}
                    className={`block truncate text-[13px] font-semibold ${f.is_active ? "text-slate-900" : "text-slate-400 line-through"}`}
                  >
                    {f.question}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <button
                    type="button"
                    onClick={() => handleToggleActive(f)}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors ${
                      f.is_active
                        ? "bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                        : "bg-zinc-100 text-zinc-500 hover:bg-zinc-200"
                    }`}
                  >
                    {f.is_active ? "노출 중" : "숨김"}
                  </button>
                </td>
                <td className="px-4 py-3">
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => onEdit(f)}
                      className="rounded border border-zinc-300 px-2.5 py-1 text-xs hover:border-[var(--color-primary)]"
                    >
                      수정
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(f)}
                      className="rounded border border-red-300 px-2.5 py-1 text-xs text-red-600 hover:border-red-500"
                    >
                      삭제
                    </button>
                  </div>
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

function FaqFormModal({
  initial,
  existingFaqs,
  onClose,
  onSaved,
}: {
  initial: Faq | null;
  existingFaqs: Faq[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const dialog = useDialog();
  const [category, setCategory] = useState<FaqCategory>(initial?.category ?? "docs");
  const [question, setQuestion] = useState(initial?.question ?? "");
  const [answer, setAnswer] = useState(initial?.answer ?? "");
  // 신규 항목은 0으로 시작하면 기존 항목들보다 노출 순서가 앞서(가장 위로)
  // 밀려 들어갔다 — 목록 맨 뒤(가장 큰 order_index + 1)를 기본값으로 한다
  // (2026-09, 버그 감사 중 발견).
  const [orderIndex, setOrderIndex] = useState(
    initial?.order_index ??
      (existingFaqs.length > 0
        ? Math.max(...existingFaqs.map((f) => f.order_index)) + 1
        : 0),
  );
  const [isActive, setIsActive] = useState(initial?.is_active ?? true);
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const isDirty = initial
    ? question !== initial.question ||
      answer !== initial.answer ||
      category !== initial.category ||
      orderIndex !== initial.order_index ||
      isActive !== initial.is_active
    : Boolean(question.trim() || answer.trim());
  const safeClose = () => confirmClose(isDirty, onClose, dialog.confirm);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    if (!question.trim() || !answer.trim()) {
      setErr("질문과 답변을 모두 입력해 주세요.");
      return;
    }
    setSubmitting(true);
    try {
      if (initial) {
        await patchFaq(initial.id, {
          category,
          question: question.trim(),
          answer: answer.trim(),
          order_index: orderIndex,
          is_active: isActive,
        });
      } else {
        await createFaq({
          category,
          question: question.trim(),
          answer: answer.trim(),
          order_index: orderIndex,
          is_active: isActive,
        });
      }
      onSaved();
      onClose();
    } catch (caught) {
      const detail = isAxiosError(caught)
        ? (caught.response?.data as { detail?: string } | undefined)?.detail
        : null;
      setErr(detail ?? "저장에 실패했습니다.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <ModalShell title={initial ? "FAQ 수정" : "FAQ 작성"} onClose={safeClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <Field label="카테고리">
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as FaqCategory)}
            className={inputCls}
          >
            {(Object.keys(FAQ_CATEGORY_LABEL) as FaqCategory[]).map((c) => (
              <option key={c} value={c}>
                {FAQ_CATEGORY_LABEL[c]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="질문">
          <input
            required
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            className={inputCls}
          />
        </Field>
        <Field label="답변">
          <textarea
            required
            rows={6}
            value={answer}
            onChange={(e) => setAnswer(e.target.value)}
            className={`${inputCls} resize-y`}
            placeholder="줄바꿈은 그대로 반영됩니다."
          />
        </Field>
        <Field label="노출 순서 (숫자가 작을수록 먼저 표시)">
          <input
            type="number"
            value={orderIndex}
            onChange={(e) => setOrderIndex(Number(e.target.value))}
            className={inputCls}
          />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={isActive}
            onChange={(e) => setIsActive(e.target.checked)}
          />
          공개 (체크 해제 시 사용자에게 숨김)
        </label>
        {err ? <p className="text-sm text-red-600">{err}</p> : null}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={safeClose}
            disabled={submitting}
            className="rounded border border-zinc-300 px-4 py-2 text-sm disabled:opacity-60"
          >
            취소
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="rounded bg-[var(--color-primary)] px-5 py-2 text-sm font-semibold text-white hover:bg-[var(--color-primary-hover)] disabled:opacity-60"
          >
            {submitting ? "저장 중..." : "저장"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

function RowActions({
  row,
  onEdit,
  onReply,
  onDelete,
}: {
  row: UnifiedRow;
  onEdit: () => void;
  onReply: () => void;
  onDelete: () => void;
}) {
  const editBtn = (
    <button
      key="edit"
      type="button"
      onClick={onEdit}
      className="rounded border border-zinc-300 px-2.5 py-1 text-xs hover:border-[var(--color-primary)]"
    >
      수정
    </button>
  );
  const replyBtn = (
    <button
      key="reply"
      type="button"
      onClick={onReply}
      className="rounded bg-[var(--color-primary)] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[var(--color-primary-hover)]"
    >
      {row.admin_reply ? "답변 수정" : "답변하기"}
    </button>
  );
  const deleteBtn = (
    <button
      key="delete"
      type="button"
      onClick={onDelete}
      className="rounded border border-red-300 px-2.5 py-1 text-xs text-red-600 hover:border-red-500"
    >
      삭제
    </button>
  );

  // 카테고리별 액션:
  // - notice / resource / column : 수정 + 삭제
  // - qna : 답변 + 삭제만 — 1:1 문의라 작성자 본인만 보는 글이고, 질문
  //   내용 자체는 관리자가 아니라 작성자가 마이페이지에서 직접 고친다
  //   (답변이 달리기 전까지만). 관리자는 답변만 남긴다(2026-09).
  // - review : 삭제만
  const actions =
    row.category === "qna"
      ? [replyBtn, deleteBtn]
      : row.category === "review"
        ? [deleteBtn]
        : [editBtn, deleteBtn];

  return <div className="flex gap-1.5">{actions}</div>;
}

function CategoryBadge({ category }: { category: CommunityCategory }) {
  const map: Record<CommunityCategory, string> = {
    notice: "bg-[var(--color-primary)]/10 text-[var(--color-primary)]",
    resource: "bg-[var(--color-accent)]/10 text-[var(--color-accent)]",
    qna: "bg-blue-100 text-blue-700",
    column: "bg-violet-100 text-violet-700",
    review: "bg-emerald-100 text-emerald-700",
  };
  return (
    <span className={`whitespace-nowrap rounded px-2 py-0.5 text-xs font-semibold ${map[category]}`}>
      {COMMUNITY_LABEL[category]}
    </span>
  );
}

// ---------- modals ---------------------------------------------------------

const inputCls =
  "w-full rounded border border-zinc-300 px-3 py-2 text-sm focus:border-[var(--color-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--color-primary)]/20";

function ModalShell({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    // 의도적으로 backdrop 클릭으로 닫지 않음 — 작성/수정/답변 폼 내용이
    // 실수로 사라지는 것을 방지. 닫으려면 우상단 "닫기" 또는 각 폼의 "취소".
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-2xl rounded-lg bg-white p-6 shadow-xl">
        <div className="mb-4 flex items-baseline justify-between">
          <h2 className="font-sans text-lg font-bold text-[var(--color-primary)]">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="text-sm text-zinc-500 hover:text-zinc-900"
          >
            닫기
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function CreateModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: () => void;
}) {
  const dialog = useDialog();
  const [category, setCategory] = useState<CommunityCategory>("notice");
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [pinned, setPinned] = useState(false);
  const [fileUrl, setFileUrl] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [author, setAuthor] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // 입력이 한 글자라도 들어왔으면 dirty
  const isDirty = Boolean(title.trim() || content.trim() || fileUrl.trim() || author.trim());
  const safeClose = () => confirmClose(isDirty, onClose, dialog.confirm);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    if (!content.trim()) {
      setErr("본문을 입력해 주세요.");
      return;
    }
    setSubmitting(true);
    try {
      if (category === "notice" || category === "resource") {
        await createNotice({
          title: title.trim(),
          content: content.trim(),
          category: category as NoticeCategory,
          file_url: fileUrl.trim() || undefined,
          is_pinned: pinned,
        });
      } else {
        // 관리자가 등록 가능한 post 카테고리는 column 만 (qna/review 는 사용자 측에서 작성)
        await createPost({
          title: title.trim(),
          content: content.trim(),
          category: category as PostCategory,
          author_name: author.trim() || "전문가",
        });
      }
      onCreated();
      onClose();
    } catch (caught) {
      const detail = isAxiosError(caught)
        ? (caught.response?.data as { detail?: string } | undefined)?.detail
        : null;
      setErr(detail ?? "등록에 실패했습니다.");
    } finally {
      setSubmitting(false);
    }
  }

  const isNotice = category === "notice" || category === "resource";

  return (
    <ModalShell title="게시물 작성" onClose={safeClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <Field label="카테고리">
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as CommunityCategory)}
            className={inputCls}
          >
            {ADMIN_WRITABLE.map((c) => (
              <option key={c} value={c}>
                {COMMUNITY_LABEL[c]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="제목">
          <input
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className={inputCls}
          />
        </Field>
        {!isNotice ? (
          <Field label="작성자 (전문가 명)">
            <input
              value={author}
              onChange={(e) => setAuthor(e.target.value)}
              className={inputCls}
              placeholder="전문가"
            />
          </Field>
        ) : null}
        <Field label="본문">
          <TiptapEditor
            initialHtml=""
            onChange={setContent}
            placeholder="본문을 입력하세요. 굵게 / 기울임 / 제목 / 인용 / 목록 사용 가능."
          />
        </Field>
        {isNotice ? (
          <>
            <AttachmentField
              fileUrl={fileUrl}
              fileName={fileName}
              onChange={(url, name) => {
                setFileUrl(url);
                setFileName(name);
              }}
            />
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={pinned}
                onChange={(e) => setPinned(e.target.checked)}
                className="accent-[var(--color-primary)]"
              />
              상단 고정 (📌)
            </label>
          </>
        ) : null}
        {err ? <p className="text-sm text-red-600">{err}</p> : null}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={safeClose}
            disabled={submitting}
            className="rounded border border-zinc-300 px-4 py-2 text-sm disabled:opacity-60"
          >
            취소
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="rounded bg-[var(--color-primary)] px-5 py-2 text-sm font-semibold text-white hover:bg-[var(--color-primary-hover)] disabled:opacity-60"
          >
            {submitting ? "등록 중..." : "등록"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

function EditModal({
  row,
  onClose,
  onSaved,
}: {
  row: UnifiedRow;
  onClose: () => void;
  onSaved: () => void;
}) {
  const dialog = useDialog();
  const [title, setTitle] = useState(row.title);
  const [content, setContent] = useState("");
  const [originalContent, setOriginalContent] = useState("");
  const [pinned, setPinned] = useState(row.is_pinned ?? false);
  const [fileUrl, setFileUrl] = useState("");
  const [originalFileUrl, setOriginalFileUrl] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const isNotice = row.table === "notice";

  const isDirty =
    title !== row.title ||
    content !== originalContent ||
    pinned !== (row.is_pinned ?? false) ||
    fileUrl !== originalFileUrl;
  const safeClose = () => confirmClose(isDirty, onClose, dialog.confirm);

  // 마운트 시 상세를 받아와 TipTap 초기 콘텐츠로 채워준다.
  // (목록 응답엔 본문이 빠져 있어 별도 GET 필요)
  useEffect(() => {
    let cancelled = false;
    setLoaded(false);
    setLoadErr(null);
    // 수정하려고 불러오는 것뿐이라 공개 조회수를 올리면 안 됨.
    const fetcher = isNotice
      ? getNotice(row.id, { countView: false }).then((d) => ({
          content: d.content,
          fileUrl: d.file_url ?? "",
        }))
      : getPost(row.id, { countView: false }).then((d) => ({
          content: d.content,
          fileUrl: "",
        }));
    fetcher
      .then(({ content: c, fileUrl: f }) => {
        if (cancelled) return;
        setContent(c ?? "");
        setOriginalContent(c ?? "");
        setFileUrl(f);
        setOriginalFileUrl(f);
        setLoaded(true);
      })
      .catch(() => {
        if (cancelled) return;
        setLoadErr("기존 내용을 불러오지 못했습니다.");
        setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [row.table, row.id, isNotice]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    if (!content.trim()) {
      setErr("본문이 비어 있습니다.");
      return;
    }
    setSubmitting(true);
    try {
      if (isNotice) {
        await patchAdminNotice(row.id, {
          title: title.trim(),
          content: content.trim(),
          is_pinned: pinned,
          file_url: fileUrl.trim() || null,
        });
      } else {
        await patchAdminPost(row.id, {
          title: title.trim(),
          content: content.trim(),
        });
      }
      onSaved();
      onClose();
    } catch (caught) {
      const detail = isAxiosError(caught)
        ? (caught.response?.data as { detail?: string } | undefined)?.detail
        : null;
      setErr(detail ?? "수정에 실패했습니다.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <ModalShell title={`수정 (${COMMUNITY_LABEL[row.category]})`} onClose={safeClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <Field label="제목">
          <input
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className={inputCls}
          />
        </Field>
        <Field label="본문">
          {loaded ? (
            // key 로 강제 remount → 비동기 로드 후 초기 HTML 이 정확히 들어가도록
            <TiptapEditor
              key={`${row.table}-${row.id}`}
              initialHtml={content}
              onChange={setContent}
              placeholder="굵게 / 기울임 / 제목 / 인용 / 목록 사용 가능."
            />
          ) : (
            <div className="rounded-md border border-zinc-300 bg-zinc-50 px-3 py-3 text-sm text-zinc-500">
              기존 내용을 불러오는 중...
            </div>
          )}
          {loadErr ? (
            <p className="mt-1 text-xs text-red-600">{loadErr}</p>
          ) : null}
        </Field>
        {isNotice ? (
          <>
            <AttachmentField
              fileUrl={fileUrl}
              fileName={fileName}
              onChange={(url, name) => {
                setFileUrl(url);
                setFileName(name);
              }}
            />
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={pinned}
                onChange={(e) => setPinned(e.target.checked)}
                className="accent-[var(--color-primary)]"
              />
              상단 고정 (📌)
            </label>
          </>
        ) : null}
        {err ? <p className="text-sm text-red-600">{err}</p> : null}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={safeClose}
            disabled={submitting}
            className="rounded border border-zinc-300 px-4 py-2 text-sm disabled:opacity-60"
          >
            취소
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="rounded bg-[var(--color-primary)] px-5 py-2 text-sm font-semibold text-white hover:bg-[var(--color-primary-hover)] disabled:opacity-60"
          >
            {submitting ? "저장 중..." : "저장"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

const ORDER_STATUS_TEXT: Record<string, { label: string; cls: string }> = {
  paid: { label: "결제완료", cls: "bg-emerald-50 text-emerald-700" },
  pending: { label: "입금대기", cls: "bg-amber-50 text-amber-700" },
  cancelled: { label: "취소", cls: "bg-zinc-100 text-zinc-500" },
  refunded: { label: "환불", cls: "bg-red-50 text-red-600" },
};

// 1:1 문의 답변 창 위쪽 — 문의한 회원이 뭘 주문했고 지금 상태가 어떤지(2026-12).
// 환불 같은 처리는 그 회원 주문만 걸러진 주문 화면에서 한다(새 탭).
function AuthorOrdersPanel({ postId }: { postId: number }) {
  const [data, setData] = useState<{ user: AdminUser | null; orders: AdminOrderRow[] } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    getPostAuthorOrders(postId).then(setData).catch(() => setFailed(true));
  }, [postId]);

  if (failed) return <p className="text-xs text-red-600">문의한 회원의 주문을 불러오지 못했습니다.</p>;
  if (data == null) return <p className="text-xs text-zinc-500">문의한 회원의 주문을 불러오는 중...</p>;
  if (data.user == null)
    return <p className="rounded border border-zinc-200 px-3 py-2 text-xs text-zinc-500">회원 정보가 없는 문의입니다(탈퇴했거나 예전 익명 글).</p>;
  const u = data.user;
  return (
    <div className="rounded border border-zinc-200 bg-white px-3 py-2.5 text-sm">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-zinc-600">
          <span className="font-bold text-slate-900">{u.name ?? u.username}</span> · {u.email}
          {u.phone ? ` · ${u.phone}` : ""}
        </p>
        <span className="flex gap-3 text-xs font-bold">
          <a href={`/admin/users?user_id=${u.id}`} target="_blank" rel="noreferrer" className="text-[var(--color-accent)] hover:underline">
            수강 현황
          </a>
          <a href={`/admin/orders?user_id=${u.id}`} target="_blank" rel="noreferrer" className="text-[var(--color-accent)] hover:underline">
            주문 관리(환불)에서 열기
          </a>
        </span>
      </div>
      {data.orders.length === 0 ? (
        <p className="text-xs text-zinc-500">주문 내역이 없습니다.</p>
      ) : (
        <ul className="max-h-44 space-y-1 overflow-y-auto">
          {data.orders.map((o) => {
            const st = ORDER_STATUS_TEXT[o.status] ?? { label: o.status, cls: "bg-zinc-100 text-zinc-600" };
            return (
              <li key={o.id} className="flex items-center justify-between gap-2 text-xs">
                <span className="min-w-0 truncate text-slate-800">
                  {o.course_title}
                  <span className="ml-1.5 text-zinc-400">
                    {new Date(o.created_at).toLocaleDateString("ko-KR")} · {o.amount.toLocaleString()}원
                  </span>
                </span>
                <span className={`shrink-0 rounded px-1.5 py-0.5 font-bold ${st.cls}`}>{st.label}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function ReplyModal({
  row,
  onClose,
  onSaved,
}: {
  row: UnifiedRow;
  onClose: () => void;
  onSaved: () => void;
}) {
  const dialog = useDialog();
  const [reply, setReply] = useState(row.admin_reply ?? "");
  const [submitting, setSubmitting] = useState(false);

  const isDirty = reply !== (row.admin_reply ?? "");
  const safeClose = () => confirmClose(isDirty, onClose, dialog.confirm);
  const [err, setErr] = useState<string | null>(null);
  const [drafting, setDrafting] = useState(false);
  const [aiNotes, setAiNotes] = useState<string | null>(null);
  const [aiTodo, setAiTodo] = useState<string | null>(null);

  async function handleAiDraft() {
    if (reply.trim() && !(await dialog.confirm("지금 입력된 답변을 AI 초안으로 바꿀까요?"))) return;
    setErr(null);
    setDrafting(true);
    try {
      const r = await aiDraftAdminPostReply(row.id);
      setReply(r.draft);
      setAiNotes(r.notes || null);
      setAiTodo(r.todo || null);
    } catch (caught) {
      const detail = isAxiosError(caught)
        ? (caught.response?.data as { detail?: string } | undefined)?.detail
        : null;
      setErr(detail ?? "AI 초안 생성에 실패했습니다. 잠시 후 다시 시도해 주세요.");
    } finally {
      setDrafting(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    if (!reply.trim()) {
      setErr("답변 내용을 입력해 주세요.");
      return;
    }
    if (aiTodo && !(await dialog.confirm(`아래 처리를 먼저 하셨나요?\n\n${aiTodo}`))) return;
    setSubmitting(true);
    try {
      await patchAdminPostReply(row.id, reply.trim());
      onSaved();
      onClose();
    } catch (caught) {
      const detail = isAxiosError(caught)
        ? (caught.response?.data as { detail?: string } | undefined)?.detail
        : null;
      setErr(detail ?? "답변 저장에 실패했습니다.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <ModalShell title={row.admin_reply ? "답변 수정" : "답변하기"} onClose={safeClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <label className="block text-sm font-medium text-zinc-800">질문</label>
          <div className="rounded border border-zinc-200 bg-zinc-50 px-3 py-2.5 text-sm">
            <p className="font-semibold text-slate-900">{row.title}</p>
            <p className="mt-1 text-xs text-zinc-500">
              {row.author} · {new Date(row.created_at).toLocaleDateString("ko-KR")}
            </p>
            {row.question_content ? (
              <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">
                {row.question_content}
              </p>
            ) : null}
            {row.category === "qna" && row.table === "post" ? (
              <div className="mt-3">
                <PostImageGallery postId={row.id} />
              </div>
            ) : null}
          </div>
        </div>
        {row.category === "qna" && row.table === "post" ? <AuthorOrdersPanel postId={row.id} /> : null}
        {row.category === "qna" ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-indigo-100 bg-indigo-50/60 px-3 py-2.5">
            <p className="text-xs text-indigo-900">
              문의 내용과 이 회원의 결제·수강·서류 상태를 보고 답변 초안을 써 줍니다. 꼭 확인·수정 후 저장하세요.
            </p>
            <button
              type="button"
              onClick={handleAiDraft}
              disabled={drafting || submitting}
              className="shrink-0 rounded bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
            >
              {drafting ? "초안 작성 중..." : "AI 답변 초안"}
            </button>
          </div>
        ) : null}
        {aiTodo ? (
          <div className="rounded border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-900">
            <p className="mb-1 font-semibold">저장 전에 먼저 처리하세요</p>
            <p className="whitespace-pre-wrap">{aiTodo}</p>
            <p className="mt-1.5 text-red-700">답변은 처리가 끝난 것으로 쓰여 있어요. 처리하지 않을 거면 문구를 고쳐 주세요.</p>
          </div>
        ) : null}
        {aiNotes ? (
          <div className="rounded border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
            <p className="mb-1 font-semibold">AI 메모 (고객에게 안 보임)</p>
            <p className="whitespace-pre-wrap">{aiNotes}</p>
          </div>
        ) : null}
        <Field label="답변">
          <textarea
            required
            rows={aiNotes !== null || reply.length > 200 ? 10 : 6}
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            className={`${inputCls} resize-y`}
            placeholder="답변 내용을 입력해 주세요."
          />
        </Field>
        {err ? <p className="text-sm text-red-600">{err}</p> : null}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={safeClose}
            disabled={submitting}
            className="rounded border border-zinc-300 px-4 py-2 text-sm disabled:opacity-60"
          >
            취소
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="rounded bg-[var(--color-primary)] px-5 py-2 text-sm font-semibold text-white hover:bg-[var(--color-primary-hover)] disabled:opacity-60"
          >
            {submitting ? "저장 중..." : "저장"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label className="block text-sm font-medium text-zinc-800">{label}</label>
      {children}
    </div>
  );
}

// 자료실 게시물 첨부파일 — 파일 선택 즉시 업로드하고 반환된 URL을 저장한다.
// URL을 직접 입력하는 대체 입력란도 남겨둬 이미 어딘가 올라간 파일을 그대로
// 연결하고 싶은 경우에도 대응한다(2026-09).
function AttachmentField({
  fileUrl,
  fileName,
  onChange,
}: {
  fileUrl: string;
  fileName: string | null;
  onChange: (fileUrl: string, fileName: string | null) => void;
}) {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleFile(file: File) {
    setUploading(true);
    setError(null);
    try {
      const res = await uploadNoticeAttachment(file);
      onChange(res.file_url, res.file_name);
    } catch (caught) {
      const detail = isAxiosError(caught)
        ? (caught.response?.data as { detail?: string } | undefined)?.detail
        : null;
      setError(detail ?? "업로드에 실패했습니다.");
    } finally {
      setUploading(false);
    }
  }

  return (
    <Field label="첨부파일 (선택)">
      <div className="space-y-2">
        <div className="flex items-center gap-3">
          <label className="cursor-pointer rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs font-bold text-zinc-700 hover:bg-zinc-50">
            {uploading ? "업로드 중..." : "파일 선택"}
            <input
              type="file"
              className="hidden"
              disabled={uploading}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleFile(f);
                e.target.value = "";
              }}
            />
          </label>
          {fileUrl ? (
            <span className="flex items-center gap-2 text-xs text-zinc-600">
              {fileName ?? fileUrl}
              <button
                type="button"
                onClick={() => onChange("", null)}
                className="text-red-500 hover:underline"
              >
                제거
              </button>
            </span>
          ) : (
            <span className="text-xs text-zinc-400">선택된 파일 없음</span>
          )}
        </div>
        {error ? <p className="text-xs text-red-600">{error}</p> : null}
        <input
          value={fileUrl}
          onChange={(e) => onChange(e.target.value, null)}
          placeholder="또는 이미 업로드된 파일의 URL을 직접 입력"
          className={inputCls}
        />
      </div>
    </Field>
  );
}
