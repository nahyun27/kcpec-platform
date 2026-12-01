"use client";

import { useEffect, useState } from "react";
import { Banknote } from "lucide-react";
import { getMe, tokenStorage } from "@/lib/api";
import type { DepositAccount } from "@/types/order";

// 직접 무통장입금(회사 통장) — 결제 화면 세 곳(강의 단건·묶음·구속수용자)이 같이 쓴다.

// 입금자명 기본값은 회원 이름. 손님이 바꿀 수 있다(가족이 대신 입금하는 경우).
export function useDepositorName(): [string, (v: string) => void] {
  const [name, setName] = useState("");
  useEffect(() => {
    if (!tokenStorage.getAccess()) return;
    let alive = true;
    getMe()
      .then((u) => {
        if (alive && u.name) setName((cur) => cur || u.name || "");
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  return [name, setName];
}

export function DepositPanel({
  account,
  depositorName,
  onDepositorNameChange,
}: {
  account: DepositAccount;
  depositorName: string;
  onDepositorNameChange: (v: string) => void;
}) {
  return (
    <div className="mt-5 rounded-2xl border border-blue-200 bg-blue-50/60 p-5">
      <div className="flex items-center gap-2 text-sm font-bold text-blue-900">
        <Banknote className="h-4 w-4" />
        무통장입금 안내
      </div>
      <div className="mt-3 rounded-xl border border-blue-100 bg-white px-4 py-3">
        <p className="text-xs font-medium text-slate-500">입금 계좌</p>
        <p className="mt-0.5 break-keep text-base font-bold text-slate-900">
          {account.bank} {account.account_number}
        </p>
        <p className="text-sm text-slate-600">예금주 {account.holder}</p>
      </div>
      <label className="mt-4 block">
        <span className="text-sm font-bold text-slate-700">입금자명</span>
        <input
          type="text"
          value={depositorName}
          onChange={(e) => onDepositorNameChange(e.target.value)}
          maxLength={100}
          placeholder="통장에 찍힐 이름"
          className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-base text-slate-900 outline-none focus:border-[var(--color-primary)] focus:ring-2 focus:ring-[var(--color-primary)]/20"
        />
      </label>
      <ul className="mt-3 space-y-1 break-keep text-[13px] leading-relaxed text-slate-600">
        <li>· 가족분이 대신 보내시면 보내시는 분 이름을 적어 주세요.</li>
        <li>
          · 신청 후 <b>{account.due_days}일 이내</b>에 결제 금액 그대로 입금해 주세요. 기한이 지나면
          신청이 자동으로 취소돼요.
        </li>
        <li>· 입금이 확인되면 수강이 열려요. 영업일 기준 보통 하루 안에 확인해 드려요.</li>
      </ul>
    </div>
  );
}
