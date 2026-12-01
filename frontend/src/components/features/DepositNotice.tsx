"use client";

import { useEffect, useState } from "react";
import { Banknote } from "lucide-react";
import { getPaymentOptions } from "@/lib/api";
import type { DepositAccount, OrderResponse } from "@/types/order";

/** 직접 무통장입금(회사 통장) 입금 대기 안내 — 입금 안내 화면·마이페이지 공용. */
export function DepositNotice({ order, amount }: { order: OrderResponse; amount: number }) {
  const [account, setAccount] = useState<DepositAccount | null>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    getPaymentOptions()
      .then((o) => setAccount(o.deposit))
      .catch(() => {})
      .finally(() => setLoaded(true));
  }, []);

  const due = order.deposit_due_at
    ? new Date(order.deposit_due_at).toLocaleString("ko-KR", {
        month: "long",
        day: "numeric",
        weekday: "short",
        hour: "2-digit",
        minute: "2-digit",
      })
    : null;

  return (
    <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-5 text-left">
      <p className="flex items-center gap-1.5 text-sm font-bold text-blue-900">
        <Banknote className="h-4 w-4" />
        아래 계좌로 입금해 주세요
      </p>
      <dl className="mt-3 space-y-1.5 text-sm">
        <Row label="은행" value={account?.bank ?? (loaded ? "1:1 문의로 확인해 주세요" : "…")} />
        <Row label="계좌번호" value={account?.account_number ?? "…"} mono />
        <Row label="예금주" value={account?.holder ?? "…"} />
        <Row label="입금 금액" value={`${amount.toLocaleString()}원`} strong />
        {order.depositor_name ? <Row label="입금자명" value={order.depositor_name} /> : null}
        {due ? <Row label="입금 기한" value={`${due}까지`} /> : null}
      </dl>
      <ul className="mt-3 space-y-1 break-keep text-xs leading-relaxed text-slate-600">
        <li>· 위 입금자명과 금액 그대로 보내 주세요. 이름이 다르면 확인이 늦어질 수 있어요.</li>
        <li>· 입금이 확인되면 수강이 열려요. 영업일 기준 보통 하루 안에 확인해 드려요.</li>
        <li>· 기한이 지나면 신청이 자동으로 취소돼요. 그 뒤에 입금하셨다면 1:1 문의로 알려 주세요.</li>
      </ul>
    </div>
  );
}

function Row({
  label,
  value,
  mono,
  strong,
}: {
  label: string;
  value: string;
  mono?: boolean;
  strong?: boolean;
}) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="shrink-0 text-slate-500">{label}</dt>
      <dd
        className={`text-right font-semibold ${mono ? "font-mono" : ""} ${
          strong ? "text-[var(--color-primary)]" : "text-slate-900"
        }`}
      >
        {value}
      </dd>
    </div>
  );
}
