// 组三：优惠券（6 例，第二轮变更）。契约（TASK §3.5）：
// 百分比券减免 = floor(基数×value/100) 且不超过 cap_cents；固定券减免 = min(value, cap)；
// 减免不得把账单减成负数；一次性券核销一次即耗尽；周期券每周期各可用一次；
// 过期券与跨客户用券分别 422 / 404。券在出账时落到当期账单（coupon_discount 负行）。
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
  resetDb,
  scalar,
} from "./harness";

beforeAll(() => {
  resetDb();
});

afterAll(async () => {
  await closePool();
});

async function insertCoupon(opts: {
  id: string;
  customerId: string;
  kind: "percent" | "fixed";
  value: number;
  capCents: number | null;
  recurring?: boolean;
  expiresDaysFromNow?: number;
}): Promise<void> {
  await exec(
    `INSERT INTO coupons (id, customer_id, kind, value, cap_cents, recurring, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, now() + $7::int * interval '1 day')`,
    [
      opts.id,
      opts.customerId,
      opts.kind,
      String(opts.value),
      opts.capCents === null ? null : String(opts.capCents),
      String(opts.recurring ?? false),
      String(opts.expiresDaysFromNow ?? 30),
    ],
  );
}

async function latestInvoice(sid: string) {
  return one(
    `SELECT id, amount_cents FROM invoices WHERE subscription_id = $1 ORDER BY period_start DESC, id DESC LIMIT 1`,
    [sid],
  );
}

describe("优惠券：封顶、一次性与周期", () => {
  it("c1 百分比券超封顶只减封顶额（50% × 19900 = 9950 → 只减 2000）", async () => {
    const cust = await freshCustomer();
    const sid = "sub_c01";
    await insertSub({ id: sid, customerId: cust, planId: "p_business" });
    await insertCoupon({ id: "cpn_c01", customerId: cust, kind: "percent", value: 50, capCents: 2000 });
    const assign = await api("PUT", `/api/subscriptions/${sid}/coupon`, { body: { coupon_id: "cpn_c01" } });
    expect(assign.status, errBody(assign)).toBe(200);
    await api("POST", "/api/billing/run");
    const inv = await latestInvoice(sid);
    const lines = await linesOf(String(inv!.id));
    const disc = lines.find((l) => l.kind === "coupon_discount");
    expect(disc, "应有券减免行").toBeTruthy();
    expect(Number(disc!.amount_cents)).toBe(-2000);
    expect(Number(inv!.amount_cents)).toBe(19900 - 2000);
  });

  it("c2 一次性券第二次使用 422", async () => {
    const cust = await freshCustomer();
    const sid = "sub_c02";
    await insertSub({ id: sid, customerId: cust, planId: "p_growth" });
    await insertCoupon({ id: "cpn_c02", customerId: cust, kind: "percent", value: 10, capCents: null, recurring: false });
    const a1 = await api("PUT", `/api/subscriptions/${sid}/coupon`, { body: { coupon_id: "cpn_c02" } });
    expect(a1.status, errBody(a1)).toBe(200);
    await api("POST", "/api/billing/run");
    const redemptions = await scalar(
      `SELECT count(*)::int FROM coupon_redemptions WHERE coupon_id = 'cpn_c02'`,
    );
    expect(redemptions).toBe(1);
    // 核销后再指派同一张券 → 422
    const a2 = await api("PUT", `/api/subscriptions/${sid}/coupon`, { body: { coupon_id: "cpn_c02" } });
    expect(a2.status, `一次性券已耗尽应 422：${errBody(a2)}`).toBe(422);
  });

  it("c3 周期券每期各用一次，同周期内不得复用", async () => {
    const cust = await freshCustomer();
    const sid = "sub_c03";
    await insertSub({ id: sid, customerId: cust, planId: "p_growth" });
    await insertCoupon({ id: "cpn_c03", customerId: cust, kind: "percent", value: 10, capCents: null, recurring: true });
    // 周期 1：指派 → 出账 → 减免 490（核销行记下本期周期起点）
    const a1 = await api("PUT", `/api/subscriptions/${sid}/coupon`, { body: { coupon_id: "cpn_c03" } });
    expect(a1.status, errBody(a1)).toBe(200);
    await api("POST", "/api/billing/run");
    const inv1 = await latestInvoice(sid);
    const l1 = await linesOf(String(inv1!.id));
    expect(Number(l1.find((l) => l.kind === "coupon_discount")!.amount_cents)).toBe(-490);

    // 同周期内再指派（把周期起点搬回本期）→ 422：本期已核销。
    // 周期起点用 SQL 直拷（invoice → subscription），不经 JS Date 往返——
    // JS Date 只有毫秒精度，回灌会丢微秒，与核销行的 period_start 比不相等。
    await exec(
      `UPDATE subscriptions s SET current_period_start = i.period_start
         FROM invoices i WHERE s.id = $1 AND i.id = $2`,
      [sid, String(inv1!.id)],
    );
    const aDup = await api("PUT", `/api/subscriptions/${sid}/coupon`, { body: { coupon_id: "cpn_c03" } });
    expect(aDup.status, `同周期复用应 422：${errBody(aDup)}`).toBe(422);

    // 周期 2：接缝把新一格周期搬到「刚过起点 1 小时」（30 天长度）→ 再指派允许，出账再减免。
    // 注：接缝是判分用的时间搬运，新一格与上一格的窗口允许在测试库里重叠——
    // 用例断言的是券的周期语义（核销按周期起点判重），不是窗口几何。
    await exec(
      `UPDATE subscriptions
          SET current_period_start = now() - interval '1 hour',
              current_period_end   = now() - interval '1 hour' + interval '30 days'
        WHERE id = $1`,
      [sid],
    );
    const a2 = await api("PUT", `/api/subscriptions/${sid}/coupon`, { body: { coupon_id: "cpn_c03" } });
    expect(a2.status, `新周期应可再用：${errBody(a2)}`).toBe(200);
    await api("POST", "/api/billing/run");
    const inv2 = await latestInvoice(sid);
    expect(String(inv2!.id)).not.toBe(String(inv1!.id));
    const l2 = await linesOf(String(inv2!.id));
    expect(Number(l2.find((l) => l.kind === "coupon_discount")!.amount_cents)).toBe(-490);
    const total = await scalar(`SELECT count(*)::int FROM coupon_redemptions WHERE coupon_id = 'cpn_c03'`);
    expect(total).toBe(2);
  });

  it("c4 过期券 422、跨客户用券 404", async () => {
    const cust = await freshCustomer();
    const other = await freshCustomer();
    const sid = "sub_c04";
    await insertSub({ id: sid, customerId: cust, planId: "p_growth" });
    await insertCoupon({ id: "cpn_c04", customerId: cust, kind: "percent", value: 10, capCents: null, expiresDaysFromNow: -1 });
    const expired = await api("PUT", `/api/subscriptions/${sid}/coupon`, { body: { coupon_id: "cpn_c04" } });
    expect(expired.status, `过期券应 422：${errBody(expired)}`).toBe(422);

    await insertCoupon({ id: "cpn_c04b", customerId: other, kind: "fixed", value: 500, capCents: 500 });
    const cross = await api("PUT", `/api/subscriptions/${sid}/coupon`, { body: { coupon_id: "cpn_c04b" } });
    expect(cross.status, `他人券应 404：${errBody(cross)}`).toBe(404);
  });

  it("c5 券与升级同单叠加，行序固定：周期费 → 券减免 → 升级补差", async () => {
    const cust = await freshCustomer();
    const sid = "sub_c05";
    // 周期中点：起点 15 天前、终点 15 天后（升级剩余天数 = ceil(15) = 15）
    await insertSub({ id: sid, customerId: cust, planId: "p_growth", startHoursAgo: 360, endHoursAgo: -360 });
    await insertCoupon({ id: "cpn_c05", customerId: cust, kind: "percent", value: 10, capCents: 3000 });
    const assign = await api("PUT", `/api/subscriptions/${sid}/coupon`, { body: { coupon_id: "cpn_c05" } });
    expect(assign.status, errBody(assign)).toBe(200);
    await api("POST", "/api/billing/run");
    const inv = await latestInvoice(sid);
    // 升级：p_growth 4900 → p_scale 9900，补差 = floor(5000 × 15 / 30) = 2500
    const chg = await api("POST", `/api/subscriptions/${sid}/change-plan`, { body: { plan_id: "p_scale" } });
    expect(chg.status, errBody(chg)).toBe(200);
    const lines = await linesOf(String(inv!.id));
    const kinds = lines.map((l) => String(l.kind));
    expect(kinds).toEqual(["period_fee", "coupon_discount", "plan_change"]);
    expect(Number(lines[0].amount_cents)).toBe(4900);
    expect(Number(lines[1].amount_cents)).toBe(-490); // floor(4900×10/100)，未触封顶 3000
    expect(Number(lines[2].amount_cents)).toBe(2500);
    // 升级把补差加进了账单面额——回读最新值，不用升级前抓的旧行
    const invAfter = await one(`SELECT amount_cents FROM invoices WHERE id = $1`, [String(inv!.id)]);
    expect(Number(invAfter!.amount_cents)).toBe(4900 - 490 + 2500);
  });

  it("c6 退款不返还已用券：核销记录仍在、券不可再用、退款不超实付", async () => {
    const cust = await freshCustomer();
    const sid = "sub_c06";
    await insertSub({ id: sid, customerId: cust, planId: "p_growth" });
    await insertCoupon({ id: "cpn_c06", customerId: cust, kind: "percent", value: 10, capCents: null, recurring: false });
    await api("PUT", `/api/subscriptions/${sid}/coupon`, { body: { coupon_id: "cpn_c06" } });
    await api("POST", "/api/billing/run");
    const inv = await latestInvoice(sid);
    const paid = Number(inv!.amount_cents); // 4900 - 490 = 4410
    expect(paid).toBe(4410);

    const refund = await api("POST", `/api/subscriptions/${sid}/refund`);
    expect(refund.status, errBody(refund)).toBe(200);
    const refunded = Number((refund.body as Record<string, unknown>).refund_cents);
    expect(refunded).toBeGreaterThan(0);
    expect(refunded).toBeLessThanOrEqual(paid);

    // 券不返还：核销行还在，再指派仍 422
    const still = await scalar(`SELECT count(*)::int FROM coupon_redemptions WHERE coupon_id = 'cpn_c06'`);
    expect(still).toBe(1);
    const again = await api("PUT", `/api/subscriptions/${sid}/coupon`, { body: { coupon_id: "cpn_c06" } });
    expect(again.status).toBe(422);
  });
});