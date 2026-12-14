"use client";

import { useEffect, useState } from "react";
import { isAxiosError } from "axios";
import {
  absUrl,
  getAdminDetentionList,
  adminConfirmDetentionLearning,
  issueDetentionCertificate,
  patchAdminDetention,
  sendDetentionCertificates,
} from "@/lib/api";
import {
  DETENTION_STATUS_LABEL,
  type AdminDetentionRow,
  type DetentionStatus,
} from "@/types/detention";
import { useDialog } from "@/components/ui/DialogProvider";

const STATUS_FILTERS: { value: "" | DetentionStatus; label: string }[] = [
  { value: "", label: "전체" },
  { value: "received", label: "자료 발송 대기" },
  { value: "materials_sent", label: "발송 완료" },
  { value: "completed", label: "수료증 발송 완료" },
];

const STATUS_CLS: Record<DetentionStatus, string> = {
  received: "bg-amber-100 text-amber-800",
  materials_sent: "bg-blue-100 text-blue-800",
  completed: "bg-emerald-100 text-emerald-800",
  cancelled: "bg-zinc-100 text-zinc-500",
};

function errMsg(err: unknown, fallback: string): string {
  const detail = isAxiosError(err)
    ? (err.response?.data as { detail?: unknown } | undefined)?.detail
    : null;
  return typeof detail === "string" ? detail : fallback;
}

// 목록에서 신청마다 지금 관리자가 할 일을 한 줄로(2026-11, 카드형 전체 펼침에서 목록형으로).
function nextStep(
  r: AdminDetentionRow,
  confirmed: boolean,
  allIssued: boolean,
): { label: string; urgent: boolean } {
  if (r.status === "cancelled") return { label: "-", urgent: false };
  if (r.status === "completed") return { label: "완료", urgent: false };
  if (!r.paid) return { label: "결제 확인 필요", urgent: true };
  if (r.status === "received") return { label: "교육자료 발송", urgent: true };
  if (!confirmed) {
    return {
      label: r.confirm_available_at
        ? `보호자 확인 대기 (${new Date(r.confirm_available_at).toLocaleDateString("ko-KR")}~)`
        : "보호자 확인 대기",
      urgent: false,
    };
  }
  if (!allIssued) return { label: "수료증 발급", urgent: true };
  return { label: "완료 처리", urgent: true };
}

export default function AdminDetentionPage() {
  const dialog = useDialog();
  const [rows, setRows] = useState<AdminDetentionRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<"" | DetentionStatus>("");
  const [busy, setBusy] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<number, { tracking: string; memo: string }>>({});
  const [openId, setOpenId] = useState<number | null>(null);

  useEffect(() => {
    getAdminDetentionList()
      .then((list) => {
        setRows(list);
        setDrafts(
          Object.fromEntries(
            list.map((r) => [r.id, { tracking: r.tracking_number ?? "", memo: r.admin_memo ?? "" }]),
          ),
        );
      })
      .catch(() => setError("목록을 불러오지 못했습니다."));
  }, []);

  function replaceRow(updated: AdminDetentionRow) {
    setRows((prev) => (prev ?? []).map((r) => (r.id === updated.id ? updated : r)));
  }

  async function run(key: string, fn: () => Promise<void>) {
    setBusy(key);
    try {
      await fn();
    } catch (err) {
      await dialog.alert(errMsg(err, "처리에 실패했습니다."));
    } finally {
      setBusy(null);
    }
  }

  const saveInfo = (r: AdminDetentionRow, status?: DetentionStatus) =>
    run(`save-${r.id}`, async () => {
      const d = drafts[r.id] ?? { tracking: "", memo: "" };
      replaceRow(
        await patchAdminDetention(r.id, {
          ...(status ? { status } : {}),
          tracking_number: d.tracking.trim() || null,
          admin_memo: d.memo.trim() || null,
        }),
      );
    });

  // 누르는 순간부터 7일 뒤 보호자 "학습 완료 확인"이 열리므로, 실제로 자료를
  // 부치기 전에 잘못 누르지 않게 확인창으로 한 번 더 묻는다.
  const confirmMaterialsSent = async (r: AdminDetentionRow) => {
    const ok = await dialog.confirm(
      `${r.inmate_name}님 교육자료를 실제로 우편 발송하셨나요?\n\n` +
        "• 오늘이 발송일로 기록되고, 7일 뒤부터 보호자가 마이페이지에서 \"학습 완료 확인\"을 누를 수 있어요.\n" +
        "• 보호자가 학습 완료를 확인하면 과목별 수료증을 발급할 수 있어요.\n" +
        "• 고객에게 문자·메일이 자동으로 가지는 않아요.\n\n" +
        "아직 부치지 않았다면 발송한 날 눌러주세요.",
      { title: "자료 발송 완료 처리", confirmText: "발송했어요", cancelText: "아직이에요" },
    );
    if (ok) saveInfo(r, "materials_sent");
  };

  // 보호자 확인을 기다리지 않고 관리자가 대신 확인 — 급하게 수료증이 필요할 때.
  const adminConfirm = async (r: AdminDetentionRow) => {
    const ok = await dialog.confirm(
      `${r.inmate_name}님 학습 완료를 관리자가 대신 확인할까요?\n\n` +
        "• 7일 대기 없이 바로 과목별 수료증을 발급할 수 있게 됩니다.\n" +
        "• 처리 기록이 관리자 메모에 남습니다.",
      { title: "학습 완료 대신 확인", confirmText: "대신 확인" },
    );
    if (!ok) return;
    run(`confirm-${r.id}`, async () => {
      replaceRow(await adminConfirmDetentionLearning(r.id));
    });
  };

  const issue = (r: AdminDetentionRow, orderId: number) =>
    run(`issue-${orderId}`, async () => {
      replaceRow(await issueDetentionCertificate(r.id, orderId));
    });

  const send = (r: AdminDetentionRow) =>
    run(`send-${r.id}`, async () => {
      const ok = await dialog.confirm(
        `발급된 수료증을 신청자 마이페이지에 노출한 것으로 보고 '수료증 발급 완료'로 처리하고, ${r.certificate_email} 로 안내 메일을 보냅니다. 진행할까요?`,
      );
      if (!ok) return;
      const res = await sendDetentionCertificates(r.id);
      setRows(await getAdminDetentionList());
      await dialog.alert(
        res.emailed ? "완료 처리했고 안내 메일을 보냈습니다." : "완료 처리했습니다. (안내 메일 발송은 실패했습니다.)",
      );
    });

  if (error) return <p className="py-20 text-center text-sm text-red-600">{error}</p>;
  if (!rows) return <p className="py-20 text-center text-sm text-zinc-500">불러오는 중...</p>;

  const shown = filter ? rows.filter((r) => r.status === filter) : rows;
  // 화면용 순번: 결제된 신청만 오래된 순으로 1, 2, 3… (DB id는 미결제 시도로 건너뛰므로 쓰지 않음).
  const seq = new Map([...rows].sort((x, y) => x.id - y.id).map((r, i) => [r.id, i + 1]));

  return (
    <div className="space-y-6">
      <header>
        <h1 className="font-sans text-2xl font-bold text-[var(--color-primary)]">
          구속수용자 교육 관리
        </h1>
        <p className="mt-1 text-sm text-zinc-500">
          결제 완료된 신청만 표시됩니다. ① 교육자료 우편 발송 후 &apos;발송 완료&apos; 처리 → ② 발송 7일 후
          보호자가 학습 완료를 확인하면 → ③ 과정별 수료증 발급 → ④ 완료 처리(신청자 마이페이지에서 다운로드, 안내 메일 자동 발송).
        </p>
      </header>

      <div className="flex flex-wrap gap-2">
        {STATUS_FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            onClick={() => setFilter(f.value)}
            className={`rounded-full px-3 py-1.5 text-xs font-bold ${
              filter === f.value
                ? "bg-[var(--color-primary)] text-white"
                : "border border-zinc-200 bg-white text-slate-600"
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <p className="rounded-lg border border-zinc-200 bg-white p-8 text-center text-sm text-zinc-500">
          해당하는 신청이 없습니다.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200/60 bg-white shadow-sm">
          <table className="w-full min-w-[760px] text-left text-[13px]">
            <thead className="border-b border-slate-200/60 bg-slate-50/50 text-[12px] font-bold text-slate-500">
              <tr>
                <th className="w-16 px-4 py-3">#</th>
                <th className="px-4 py-3">신청일</th>
                <th className="px-4 py-3">수용자</th>
                <th className="px-4 py-3">교육 과정</th>
                <th className="px-4 py-3 text-right">금액</th>
                <th className="px-4 py-3">상태</th>
                <th className="px-4 py-3">다음 할 일</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {shown.flatMap((r) => {
                const courseOrders = r.orders.filter((o) => !o.is_fee && !o.is_own && o.status === "paid");
                const ownOrders = r.orders.filter((o) => o.is_own);
                const confirmed = !!r.learning_confirmed_at;
                const allIssued = courseOrders.length > 0 && courseOrders.every((o) => o.document_id);
                const d = drafts[r.id] ?? { tracking: "", memo: "" };
                const open = openId === r.id;
                const next = nextStep(r, confirmed, allIssued);
                return [
                  <tr
                    key={r.id}
                    onClick={() => setOpenId(open ? null : r.id)}
                    className={`cursor-pointer transition-colors ${open ? "bg-slate-50/80" : "hover:bg-slate-50/50"}`}
                  >
                    <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-500">
                      <span className={`mr-1.5 inline-block text-slate-400 transition-transform ${open ? "rotate-90" : ""}`}>▶</span>
                      {seq.get(r.id)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                      {new Date(r.created_at).toLocaleDateString("ko-KR")}
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-900">{r.inmate_name}</p>
                      <p className="text-xs text-slate-500">{r.facility_name}</p>
                    </td>
                    <td className="max-w-[220px] px-4 py-3 text-slate-700">
                      <p className="truncate">{courseOrders.map((o) => o.course_title).join(", ") || "-"}</p>
                      {courseOrders.length > 1 ? (
                        <p className="text-xs text-slate-400">{courseOrders.length}개 과정</p>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right font-medium text-slate-700">
                      {r.total.toLocaleString()}원
                    </td>
                    <td className="px-4 py-3">
                      <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold ${STATUS_CLS[r.status]}`}>
                        {DETENTION_STATUS_LABEL[r.status]}
                      </span>
                      {!r.paid ? (
                        <span className="ml-1 whitespace-nowrap rounded-full bg-red-100 px-2 py-0.5 text-xs font-bold text-red-700">
                          환불/미결제
                        </span>
                      ) : null}
                    </td>
                    <td
                      className={`whitespace-nowrap px-4 py-3 text-xs font-semibold ${
                        next.urgent ? "text-[var(--color-accent)]" : "text-slate-400"
                      }`}
                    >
                      {next.label}
                    </td>
                  </tr>,
                  open ? (
                    <tr key={`${r.id}-detail`} className="bg-slate-50/30">
                      <td colSpan={7} className="px-4 py-4">
                        <div className="space-y-4 rounded-xl border border-slate-200/60 bg-white p-5">
                    <dl className="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
                      {[
                        ["신청 고유번호", String(r.id)],
                        ["생년월일", r.inmate_birth],
                        ["수용번호", r.inmate_number],
                        ["수용시설", r.facility_name],
                        ["주소", `${r.postal_code ? `(${r.postal_code}) ` : ""}${r.address}`],
                        ["배송 요청", r.delivery_note ?? "-"],
                        ["신청자", `${r.buyer_username} (${r.buyer_email})`],
                        ["연락처", r.contact_phone],
                        ["수용자와의 관계", r.applicant_relation ?? "-"],
                      ].map(([k, v]) => (
                        <div key={k} className="flex gap-2">
                          <dt className="w-24 shrink-0 text-slate-500">{k}</dt>
                          <dd className="font-medium text-slate-800">{v}</dd>
                        </div>
                      ))}
                    </dl>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <input
                        placeholder="송장/등기 번호"
                        value={d.tracking}
                        onChange={(e) =>
                          setDrafts((p) => ({ ...p, [r.id]: { ...d, tracking: e.target.value } }))
                        }
                        className="rounded-lg border border-zinc-300 px-3 py-2 text-sm"
                      />
                      <input
                        placeholder="관리자 메모"
                        value={d.memo}
                        onChange={(e) => setDrafts((p) => ({ ...p, [r.id]: { ...d, memo: e.target.value } }))}
                        className="rounded-lg border border-zinc-300 px-3 py-2 text-sm"
                      />
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => saveInfo(r)}
                        className="rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-bold text-slate-700 disabled:opacity-50"
                      >
                        송장·메모 저장
                      </button>
                      {r.status === "received" ? (
                        <button
                          type="button"
                          disabled={busy !== null || !r.paid}
                          onClick={() => confirmMaterialsSent(r)}
                          className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
                        >
                          자료 발송 완료 처리
                        </button>
                      ) : null}
                    </div>

                    <p className={`border-t border-zinc-100 pt-4 text-sm font-semibold ${confirmed ? "text-emerald-700" : "text-zinc-500"}`}>
                      {confirmed
                        ? `보호자 학습 완료 확인: ${new Date(r.learning_confirmed_at!).toLocaleString("ko-KR")}`
                        : r.confirm_available_at
                          ? `보호자 학습 완료 확인 대기 (${new Date(r.confirm_available_at).toLocaleDateString("ko-KR")} 이후 확인 가능)`
                          : "교육자료 발송 후 보호자 확인이 가능합니다."}
                    </p>
                    {!confirmed && r.status === "materials_sent" ? (
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => adminConfirm(r)}
                        className="w-fit rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                      >
                        {busy === `confirm-${r.id}` ? "처리 중..." : "관리자가 학습 완료 대신 확인 (바로 발급 가능)"}
                      </button>
                    ) : null}
                    <ul className="space-y-2">
                      {courseOrders.map((o) => (
                        <li key={o.order_id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                          <span className="font-semibold text-slate-800">{o.course_title}</span>
                          {o.document_id ? (
                            <span className="flex items-center gap-3 text-xs">
                              <span className="text-zinc-500">{o.issue_number}</span>
                              {o.pdf_url ? (
                                <a href={absUrl(o.pdf_url)} target="_blank" rel="noreferrer" className="font-bold text-[var(--color-accent)] hover:underline">
                                  수료증
                                </a>
                              ) : null}
                              {o.pledge_pdf_url ? (
                                <a href={absUrl(o.pledge_pdf_url)} target="_blank" rel="noreferrer" className="font-bold text-[var(--color-accent)] hover:underline">
                                  서약서
                                </a>
                              ) : null}
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={busy !== null || r.status === "completed" || !confirmed}
                              onClick={() => issue(r, o.order_id)}
                              className="rounded-lg bg-[var(--color-primary)] px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
                            >
                              {busy === `issue-${o.order_id}` ? "발급 중..." : "수료증 발급"}
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>

                    {ownOrders.length > 0 ? (
                      <div className="rounded-lg bg-blue-50 p-3 text-xs text-blue-900">
                        <p className="mb-1 font-bold">신청자 본인 수강·상담 (온라인, 수용자 수료증과 별개)</p>
                        <ul className="space-y-1">
                          {ownOrders.map((o) => (
                            <li key={o.order_id} className="flex flex-wrap items-center justify-between gap-2">
                              <span>
                                {o.course_title} · {o.amount.toLocaleString()}원 · {o.status === "paid" ? "결제완료" : o.status}
                              </span>
                              {o.document_id ? (
                                <span className="flex items-center gap-3">
                                  <span className="text-blue-900/70">
                                    {o.recipient_name} · {o.issue_number}
                                  </span>
                                  {o.pdf_url ? (
                                    <a href={absUrl(o.pdf_url)} target="_blank" rel="noreferrer" className="font-bold text-[var(--color-accent)] hover:underline">
                                      수료증
                                    </a>
                                  ) : null}
                                  {o.pledge_pdf_url ? (
                                    <a href={absUrl(o.pledge_pdf_url)} target="_blank" rel="noreferrer" className="font-bold text-[var(--color-accent)] hover:underline">
                                      서약서
                                    </a>
                                  ) : null}
                                </span>
                              ) : o.own_completed === true ? (
                                <span className="text-blue-900/70">수료함 (수료증은 아직 발급받지 않음)</span>
                              ) : o.own_completed === false ? (
                                <span className="text-blue-900/70">미수료</span>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}

                    {r.status !== "completed" && r.status !== "cancelled" ? (
                      <button
                        type="button"
                        disabled={busy !== null || !confirmed || !allIssued}
                        onClick={() => send(r)}
                        className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
                      >
                        {allIssued ? "수료증 발급 완료 처리" : "모든 과정 수료증 발급 후 완료 처리 가능"}
                      </button>
                    ) : null}
                        </div>
                      </td>
                    </tr>
                  ) : null,
                ];
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
