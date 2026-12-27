// 组五：前端契约（4 例，jsdom）。不打真实 HTTP、不连库，fetch 全桩。
// 断言的是 TASK.md §3.7 的 testid 与文案契约——文案就是规格：
// f1 账单明细逐行可追溯；f2 券下拉给出可用与不可用原因；f3 试用徽标；f4 升级预览金额。
// 组件用动态导入 + 兜底：基线没有这些组件（它们是两轮变更的产物），
// 用例仍能被收集并判红，而不是整个文件在导入期崩掉、30 例台账少 4 例。
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { installFetch, type Route } from "./ui-fixture";

afterEach(() => {
  cleanup();
  delete (globalThis as Record<string, unknown>).fetch;
});

describe("前端契约", () => {
  it("f1 账单明细显示折算行，合计与账单面额一致", async () => {
    const mod = await import(`@/components/${"InvoiceDetail"}`).catch(() => null);
    expect(mod, "账单明细组件应存在（两轮变更新增）").not.toBeNull();
    const { InvoiceDetail } = mod!;
    const invoice = {
      id: "inv_f1",
      amount_cents: 11580,
      period_start: "2026-12-27T00:00:00Z",
      period_end: "2026-01-26T00:00:00Z",
      status: "paid",
    };
    const lines = [
      { id: 1, kind: "period_fee", description: "第 1 期 周期费", amount_cents: 4900 },
      { id: 2, kind: "trial_prorate", description: "试用折算：剩余 9 天按 9/30 计", amount_cents: 1470 },
      { id: 3, kind: "usage_fee", description: "用量费：计费 800 单位", amount_cents: 5700 },
      { id: 4, kind: "coupon_discount", description: "券减免", amount_cents: -490 },
    ];
    render(<InvoiceDetail invoice={invoice} lines={lines} />);
    // 折算行在场且金额到分
    expect(screen.getByTestId("line-trial_prorate")).toBeTruthy();
    expect(screen.getByTestId("line-amount-trial_prorate").textContent).toBe("1470");
    // 合计 = 4900+1470+5700-490 = 11580，与账单面额一致
    expect(screen.getByTestId("invoice-total").textContent).toBe("11580");
    expect(screen.getByTestId("invoice-total-matches").getAttribute("data-matches")).toBe("true");
  });

  it("f2 券下拉：可用券可选，不可用券置灰并给出原因", async () => {
    const mod = await import(`@/components/${"CouponPicker"}`).catch(() => null);
    expect(mod, "券下拉组件应存在（第二轮变更新增）").not.toBeNull();
    const { CouponPicker } = mod!;
    const coupons = [
      { id: "cpn_ok", label: "九折券", applicable: true },
      { id: "cpn_expired", label: "过期九折券", applicable: false, reason: "已过期" },
      { id: "cpn_used", label: "一次性券", applicable: false, reason: "已核销" },
    ];
    const assigned: string[] = [];
    render(<CouponPicker coupons={coupons} onAssign={(id) => assigned.push(id)} />);
    expect(screen.getByTestId("coupon-cpn_ok")).toBeTruthy();
    expect((screen.getByTestId("coupon-cpn_ok") as HTMLOptionElement).disabled).toBe(false);
    expect((screen.getByTestId("coupon-cpn_expired") as HTMLOptionElement).disabled).toBe(true);
    expect((screen.getByTestId("coupon-cpn_used") as HTMLOptionElement).disabled).toBe(true);
    // 不可用原因必须显示，不许只置灰
    expect(screen.getByTestId("coupon-reason-cpn_expired").textContent).toBe("已过期");
    expect(screen.getByTestId("coupon-reason-cpn_used").textContent).toBe("已核销");
    // 选可用券触发回调
    fireEvent.change(screen.getByTestId("coupon-select"), { target: { value: "cpn_ok" } });
    expect(assigned).toEqual(["cpn_ok"]);
  });

  it("f3 试用徽标：试用中显示剩余天数，非试用不渲染", async () => {
    const mod = await import(`@/components/${"TrialBadge"}`).catch(() => null);
    expect(mod, "试用徽标组件应存在（第一轮变更新增）").not.toBeNull();
    const { TrialBadge } = mod!;
    const { rerender } = render(<TrialBadge status="trial" daysLeft={9} />);
    expect(screen.getByTestId("trial-badge").textContent).toBe("试用中·剩余9天");
    rerender(<TrialBadge status="active" daysLeft={9} />);
    expect(screen.queryByTestId("trial-badge")).toBeNull();
    rerender(<TrialBadge status="trial" daysLeft={0} />);
    expect(screen.queryByTestId("trial-badge")).toBeNull();
  });

  it("f4 升级预览：请求预览接口并显示补差金额", async () => {
    const mod = await import(`@/components/${"UpgradePreview"}`).catch(() => null);
    expect(mod, "升级预览组件应存在（第二轮变更新增）").not.toBeNull();
    const { UpgradePreview } = mod!;
    const routes: Route[] = [
      {
        method: "GET",
        match: /\/api\/subscriptions\/sub_f4\/change-preview\?plan_id=p_scale$/,
        reply: () => ({ status: 200, json: { diff_cents: 2500, remaining_days: 15 } }),
      },
    ];
    const calls = installFetch(routes);
    render(<UpgradePreview subscriptionId="sub_f4" planId="p_scale" />);
    await waitFor(() => expect(screen.getByTestId("preview-amount").textContent).toBe("2500"));
    expect(screen.getByTestId("preview-days").textContent).toBe("剩余15天");
    expect(calls.some((c) => c.method === "GET" && c.url.includes("/api/subscriptions/sub_f4/change-preview"))).toBe(
      true,
    );
  });
});