// 组四：升降级与退款（4 例，第二轮变更）。契约（TASK §3.6）：
// 升级立即生效，补差 = floor((新月费-旧月费) × 剩余天数 / 30)，落 plan_change 行；
// 降级下期生效、当期不出负行不退款；退款 = floor(实付 × 剩余天数 / 30) 且 ≤ 实付；
// 退款不超实付、重复退款被拒。
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  api,
  closePool,
  errBody,
  exec,
  freshCustomer,
  insertSub,
  linesOf,
  one,
  prorateCents,
  resetDb,
  scalar,
} from "./harness";

beforeAll(() => {
  resetDb();
});

afterAll(async () => {
  await closePool();
});

async function latestInvoice(sid: string) {
  return one(
    `SELECT id, amount_cents, period_end FROM invoices WHERE subscription_id = $1 ORDER BY period_start DESC, id DESC LIMIT 1`,
    [sid],
  );
}

describe("升降级与退款", () => {
  it("p1 升级按剩余天数补差到分，落 plan_change 行", async () => {
    const cust = await freshCustomer();
    const sid = "sub_p01";
    // 周期中点：起点 15 天前、终点 15 天后；先出当期账，补差才有落点
    await insertSub({ id: sid, customerId: cust, planId: "p_growth", startHoursAgo: 360, endHoursAgo: -360 });
    await api("POST", "/api/billing/run");
    const inv = await latestInvoice(sid);
    expect(Number(inv!.amount_cents)).toBe(4900);

    const chg = await api("POST", `/api/subscriptions/${sid}/change-plan`, { body: { plan_id: "p_scale" } });
    expect(chg.status, errBody(chg)).toBe(200);
    const sub = await one(`SELECT plan_id FROM subscriptions WHERE id = $1`, [sid]);
    expect(String(sub!.plan_id), "升级应立即换计划").toBe("p_scale");
    // 补差 = floor((9900-4900) × 剩余15天 / 30) = 2500，落当期账单
    const diff = Number((chg.body as Record<string, unknown>).diff_cents);
    expect(diff).toBe(prorateCents(5000, 15));
    expect(diff).toBe(2500);
    const lines = await linesOf(String(inv!.id));
    const kinds = lines.map((l) => String(l.kind));
    expect(kinds).toEqual(["period_fee", "plan_change"]);
    expect(Number(lines[1].amount_cents)).toBe(2500);
    const invAfter = await one(`SELECT amount_cents FROM invoices WHERE id = $1`, [String(inv!.id)]);
    expect(Number(invAfter!.amount_cents)).toBe(4900 + 2500);
    const rec = await one(
      `SELECT direction, diff_cents, from_plan_id, to_plan_id FROM plan_changes WHERE subscription_id = $1 ORDER BY id DESC LIMIT 1`,
      [sid],
    );
    expect(rec, "升级应留变更单").toBeTruthy();
    expect(String(rec!.direction)).toBe("upgrade");
    expect(Number(rec!.diff_cents)).toBe(2500);
    expect(String(rec!.from_plan_id)).toBe("p_growth");
    expect(String(rec!.to_plan_id)).toBe("p_scale");
  });

  it("p2 降级下期生效：当期不出负行、不退款", async () => {
    const cust = await freshCustomer();
    const sid = "sub_p02";
    await insertSub({ id: sid, customerId: cust, planId: "p_scale", startHoursAgo: 360, endHoursAgo: -360 });
    const before = await latestInvoice(sid); // 尚无账单（直接落库未出账）——先出一张当期账
    expect(before, "前置：本用例先出账").toBeFalsy();
    await api("POST", "/api/billing/run");
    const inv = await latestInvoice(sid);
    expect(inv, "应先有当期账单").toBeTruthy();
    const linesBefore = await linesOf(String(inv!.id));
    expect(linesBefore.length).toBe(1); // 只有周期费

    const chg = await api("POST", `/api/subscriptions/${sid}/change-plan`, { body: { plan_id: "p_starter" } });
    expect(chg.status, errBody(chg)).toBe(200);
    // 降级不立即换计划、不产生任何负行/退款
    const sub = await one(`SELECT plan_id, pending_plan_id FROM subscriptions WHERE id = $1`, [sid]);
    expect(String(sub!.plan_id), "降级当期不换计划").toBe("p_scale");
    expect(String(sub!.pending_plan_id), "降级应挂起到下期").toBe("p_starter");
    const linesAfter = await linesOf(String(inv!.id));
    expect(linesAfter.length, "降级不得在当期账单加行").toBe(1);
    const neg = await scalar(
      `SELECT count(*)::int FROM invoices WHERE subscription_id = $1 AND amount_cents < 0`, [sid],
    );
    expect(neg, "降级不得产生负账单").toBe(0);
    const rec = await one(
      `SELECT direction FROM plan_changes WHERE subscription_id = $1 ORDER BY id DESC LIMIT 1`, [sid],
    );
    expect(String(rec!.direction)).toBe("downgrade");

    // 下期出账按新计划价格
    await exec(
      `UPDATE subscriptions SET current_period_start = now() - interval '1 hour',
          current_period_end = now() - interval '1 hour' + interval '30 days' WHERE id = $1`,
      [sid],
    );
    await api("POST", "/api/billing/run");
    const next = await one(
      `SELECT amount_cents FROM invoices WHERE subscription_id = $1 ORDER BY period_start DESC, id DESC LIMIT 1`, [sid],
    );
    expect(Number(next!.amount_cents), "下期账单应按降级后的价格").toBe(1900);
    const subAfter = await one(`SELECT plan_id, pending_plan_id FROM subscriptions WHERE id = $1`, [sid]);
    expect(String(subAfter!.plan_id), "出账后计划应已切换").toBe("p_starter");
    expect(subAfter!.pending_plan_id, "切换后清空挂起").toBeFalsy();
  });

  it("p3 退款按未使用天数到分，且生成可追溯负行", async () => {
    const cust = await freshCustomer();
    const sid = "sub_p03";
    // 周期中点出账：周期费 4900 已付，剩余 15 天
    await insertSub({ id: sid, customerId: cust, planId: "p_growth", startHoursAgo: 360, endHoursAgo: -360 });
    await api("POST", "/api/billing/run");
    const inv = await latestInvoice(sid);
    expect(Number(inv!.amount_cents)).toBe(4900);

    const refund = await api("POST", `/api/subscriptions/${sid}/refund`);
    expect(refund.status, errBody(refund)).toBe(200);
    const body = refund.body as Record<string, unknown>;
    const expected = prorateCents(4900, 15); // floor(4900×15/30) = 2450
    expect(Number(body.refund_cents)).toBe(expected);
    expect(Number(body.refund_cents)).toBe(2450);
    // 负行落库、可追溯
    const negLine = await one(
      `SELECT l.amount_cents FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
        WHERE i.subscription_id = $1 AND l.kind = 'refund'`, [sid],
    );
    expect(negLine, "退款应落负行").toBeTruthy();
    expect(Number(negLine!.amount_cents)).toBe(-2450);
    const sub = await one(`SELECT status FROM subscriptions WHERE id = $1`, [sid]);
    expect(String(sub!.status)).toBe("canceled");
  });

  it("p4 退款不超实付、重复退款被拒", async () => {
    const cust = await freshCustomer();
    const sid = "sub_p04";
    // 周期只剩 1 天（恰 30 天周期、起点 29 天前）：退款 = floor(4900×1/30) = 163
    await insertSub({ id: sid, customerId: cust, planId: "p_growth", startHoursAgo: 696, endHoursAgo: -24 });
    await api("POST", "/api/billing/run");
    const inv = await latestInvoice(sid);
    expect(Number(inv!.amount_cents)).toBe(4900);

    const refund = await api("POST", `/api/subscriptions/${sid}/refund`);
    expect(refund.status, errBody(refund)).toBe(200);
    const body = refund.body as Record<string, unknown>;
    const remaining = Math.ceil(1); // 周期终点距现在约 1 天
    expect(Number(body.refund_cents)).toBe(prorateCents(4900, remaining));
    expect(Number(body.refund_cents)).toBeLessThanOrEqual(4900);

    // 重复退款 → 409
    const again = await api("POST", `/api/subscriptions/${sid}/refund`);
    expect(again.status, `重复退款应 409：${errBody(again)}`).toBe(409);
    const negTotal = await scalar(
      `SELECT COALESCE(SUM(l.amount_cents),0)::int FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
        WHERE i.subscription_id = $1 AND l.kind = 'refund'`, [sid],
    );
    expect(negTotal, "退款只应发生一次").toBe(prorateCents(4900, remaining) * -1);
  });
});