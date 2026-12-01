"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { getMyOrders } from "@/lib/api";
import { DepositNotice } from "@/components/features/DepositNotice";
import type { OrderResponse } from "@/types/order";

// 직접 무통장입금(회사 통장) 신청 직후 화면 — 강의 단건·묶음·구속수용자 공용.
export default function CheckoutPendingPage() {
  const searchParams = useSearchParams();
  const orderId = Number(searchParams.get("order_id"));
  const bundleId = searchParams.get("bundle_id");
  const isDetention = searchParams.get("kind") === "detention";

  const [orders, setOrders] = useState<OrderResponse[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    getMyOrders()
      .then((all) =>
        setOrders(
          all.filter((o) =>
            bundleId ? o.bundle_id === bundleId : o.id === orderId,
          ),
        ),
      )
      .catch(() => setFailed(true));
  }, [bundleId, orderId]);

  const first = orders?.[0];
  const total = (orders ?? []).reduce((sum, o) => sum + o.amount, 0);

  return (
    <div className="mx-auto max-w-xl px-4 py-16">
      <div className="rounded-2xl border border-[var(--color-border)] bg-white p-6 shadow-sm sm:p-8">
        {!orders && !failed ? (
          <div className="flex justify-center py-10">
            <Loader2 className="h-8 w-8 animate-spin text-slate-400" />
          </div>
        ) : !first ? (
          <p className="py-6 text-center text-sm text-slate-600">
            신청 내역을 불러오지 못했어요. 마이페이지 › 결제 내역에서 입금 계좌를 확인해 주세요.
          </p>
        ) : (
          <>
            <p className="text-center font-sans text-2xl font-bold text-[var(--color-primary)]">
              무통장입금 신청이 접수됐어요
            </p>
            <p className="mt-2 text-center text-sm text-slate-500">
              주문번호 #{first.id}
              {orders && orders.length > 1 ? ` 외 ${orders.length - 1}건` : ""}
            </p>
            <div className="mt-6">
              <DepositNotice order={first} amount={total} />
            </div>
            <p className="mt-4 break-keep text-center text-sm text-slate-600">
              {isDetention
                ? "입금이 확인되면 교육 자료 발송 준비를 시작해요. 진행 상황은 마이페이지에서 볼 수 있어요."
                : "입금 계좌는 마이페이지 › 결제 내역에서도 다시 볼 수 있어요."}
            </p>
          </>
        )}

        <div className="mt-8 flex flex-col gap-2">
          <Link
            href="/mypage"
            className="rounded-xl bg-[var(--color-primary)] py-3 text-center font-semibold text-white hover:bg-[var(--color-primary-hover)]"
          >
            마이페이지로 이동
          </Link>
        </div>
      </div>
    </div>
  );
}
