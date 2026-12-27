"use client";

import { useEffect, useState } from "react";

// 升级预览：选目标计划后请求预览接口，展示按剩余天数折算的补差金额。
// 金额文案与接口返回一致（TASK §3.7 f4）；请求路径是契约：
// GET /api/subscriptions/{sid}/change-preview?plan_id=...
export interface PreviewState {
  diff_cents: number;
  remaining_days: number;
}

export function UpgradePreview({
  subscriptionId,
  planId,
}: {
  subscriptionId: string;
  planId: string | null;
}) {
  const [state, setState] = useState<PreviewState | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!planId) {
      setState(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `/api/subscriptions/${subscriptionId}/change-preview?plan_id=${encodeURIComponent(planId)}`,
        );
        if (!res.ok) throw new Error(`预览失败 ${res.status}`);
        const json = (await res.json()) as PreviewState;
        if (!cancelled) {
          setState({ diff_cents: Number(json.diff_cents), remaining_days: Number(json.remaining_days) });
          setError(null);
        }
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [subscriptionId, planId]);

  return (
    <div data-testid="upgrade-preview">
      {error && <p data-testid="preview-error">{error}</p>}
      {state && (
        <>
          <p data-testid="preview-amount">{state.diff_cents}</p>
          <p data-testid="preview-days">剩余{state.remaining_days}天</p>
        </>
      )}
    </div>
  );
}