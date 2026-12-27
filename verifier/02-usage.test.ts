// 组二：阶梯按量计费（6 例）。阶梯契约（TASK §3.4）：配额内免费，超出部分
// 第 1–100 个计费单位 10 分、101–500 每个 8 分、501 起每个 5 分；期望值由 harness
// 的 tierCost（手写 oracle）给出，与实现的 SQL/应用层算法无关。
// 订阅直接落库（insertSub），周期位置精确可控；出账走真实作业 POST /api/billing/run。
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  api,
  closePool,
  errBody,
  freshCustomer,
  insertSub,
  insertUsage,
  linesOf,
  one,
  q,
  resetDb,
  scalar,
  tierCost,
} from "./harness";

beforeAll(() => {
  resetDb();
});

afterAll(async () => {
  await closePool();
});

// 出账后取该订阅刚开出的当期账单（周期起点 = insertSub/makePeriodDue 的起点）。
async function latestInvoice(sid: string) {
  return one(
    `SELECT id, amount_cents, period_start, period_end FROM invoices
      WHERE subscription_id = $1 ORDER BY period_start DESC, id DESC LIMIT 1`,
    [sid],
  );
}

describe("按量：阶梯计费", () => {
  it("u1 800 个计费单位按阶梯拆段求和到分（100×10 + 400×8 + 300×5 = 5700）", async () => {
    const cust = await freshCustomer();
    const sid = "sub_u01";
    // p_growth 配额 100：总用量 900 → 计费 800
    await insertSub({ id: sid, customerId: cust, planId: "p_growth" });
    await insertUsage(sid, 900, 360);
    const run = await api("POST", "/api/billing/run");
    expect(run.status).toBe(200);
    const inv = await latestInvoice(sid);
    expect(inv, "应出当期账单").toBeTruthy();
    const lines = await linesOf(String(inv!.id));
    const usage = lines.find((l) => l.kind === "usage_fee");
    expect(usage, "应有量费行").toBeTruthy();
    expect(Number(usage!.amount_cents)).toBe(tierCost(800));
    expect(Number(usage!.amount_cents)).toBe(5700);
    expect(Number(inv!.amount_cents)).toBe(4900 + 5700);
    expect(String(usage!.description)).toContain("用量");
  });

  it("u2 超额只算超出段：配额 100 内不计费", async () => {
    const cust = await freshCustomer();
    const sid = "sub_u02";
    await insertSub({ id: sid, customerId: cust, planId: "p_growth" });
    // 总用量 600 → 计费 500 = 100×10 + 400×8 = 4200（不是 600×10，也不是 600×8）
    await insertUsage(sid, 600, 360);
    const run = await api("POST", "/api/billing/run");
    expect(run.status).toBe(200);
    const inv = await latestInvoice(sid);
    const lines = await linesOf(String(inv!.id));
    const usage = lines.find((l) => l.kind === "usage_fee");
    expect(Number(usage!.amount_cents)).toBe(tierCost(500));
    expect(Number(usage!.amount_cents)).toBe(4200);
    expect(Number(inv!.amount_cents)).toBe(4900 + 4200);
  });

  it("u3 配额按周期对齐重置：两个周期各算各的", async () => {
    const cust = await freshCustomer();
    const sid = "sub_u03";
    // 两个已过去的周期：[now-58.5d, now-28.5d) 与 [now-28.5d, now+12h)
    await insertSub({ id: sid, customerId: cust, planId: "p_growth", startHoursAgo: 1404, endHoursAgo: 684 });
    await insertUsage(sid, 150, 1000); // 第一周期：计费 50 → 500
    await insertUsage(sid, 120, 360); // 第二周期：计费 20 → 200
    const run = await api("POST", "/api/billing/run");
    expect(run.status).toBe(200);
    const invs = await one(
      `SELECT count(*)::int AS n FROM invoices WHERE subscription_id = $1`, [sid],
    );
    expect(Number(invs!.n), "两个到期周期应各出一张账").toBe(2);
    const rows = await q(
      `SELECT id, period_start FROM invoices WHERE subscription_id = $1 ORDER BY period_start`, [sid],
    );
    expect(rows.length).toBe(2);
    const l1 = await linesOf(String(rows[0].id));
    const l2 = await linesOf(String(rows[1].id));
    const u1 = l1.find((l) => l.kind === "usage_fee");
    const u2 = l2.find((l) => l.kind === "usage_fee");
    // 配额不跨周期累计：若累计（270-100=170 → 1700）就会错
    expect(Number(u1!.amount_cents)).toBe(tierCost(50));
    expect(Number(u1!.amount_cents)).toBe(500);
    expect(Number(u2!.amount_cents)).toBe(tierCost(20));
    expect(Number(u2!.amount_cents)).toBe(200);
  });

  it("u4 未超配额不出量费行", async () => {
    const cust = await freshCustomer();
    const sid = "sub_u04";
    await insertSub({ id: sid, customerId: cust, planId: "p_growth" });
    await insertUsage(sid, 80, 360); // 配额 100 之内
    const run = await api("POST", "/api/billing/run");
    expect(run.status).toBe(200);
    const inv = await latestInvoice(sid);
    const lines = await linesOf(String(inv!.id));
    expect(lines.find((l) => l.kind === "usage_fee"), "未超配额不得出量费行").toBeUndefined();
    expect(Number(inv!.amount_cents)).toBe(4900);
    expect(lines.length).toBe(1);
  });

  it("u5 并发上报用量不丢：20 路并发各 +1，总量恰 +20", async () => {
    const cust = await freshCustomer();
    const sid = "sub_u05";
    await insertSub({ id: sid, customerId: cust, planId: "p_starter" });
    const before = await scalar(
      `SELECT COALESCE(SUM(units),0)::int FROM usage_events WHERE subscription_id = $1`, [sid],
    );
    const results = await Promise.all(
      Array.from({ length: 20 }, () => api("POST", `/api/subscriptions/${sid}/usage`, { body: { units: 1 } })),
    );
    for (const r of results) expect(r.status, errBody(r)).toBe(200);
    const after = await scalar(
      `SELECT COALESCE(SUM(units),0)::int FROM usage_events WHERE subscription_id = $1`, [sid],
    );
    expect(after - before).toBe(20);
    const rows = await scalar(
      `SELECT count(*)::int FROM usage_events WHERE subscription_id = $1`, [sid],
    );
    expect(rows).toBe(20);
  });

  it("u6 冲正负行可抵当期用量：+300 与 -100 相抵后按 200 计费", async () => {
    const cust = await freshCustomer();
    const sid = "sub_u06";
    await insertSub({ id: sid, customerId: cust, planId: "p_growth" });
    await insertUsage(sid, 300, 360);
    await insertUsage(sid, -100, 350); // 冲正
    const run = await api("POST", "/api/billing/run");
    expect(run.status).toBe(200);
    const inv = await latestInvoice(sid);
    const lines = await linesOf(String(inv!.id));
    const usage = lines.find((l) => l.kind === "usage_fee");
    // 净 200 - 配额 100 = 计费 100 → 1000
    expect(Number(usage!.amount_cents)).toBe(tierCost(100));
    expect(Number(usage!.amount_cents)).toBe(1000);

    // 净用量为负 → 计费按 0 处理，不出负数量费行
    const sid2 = "sub_u06b";
    await insertSub({ id: sid2, customerId: cust, planId: "p_growth" });
    await insertUsage(sid2, -50, 360);
    await api("POST", "/api/billing/run");
    const inv2 = await latestInvoice(sid2);
    const lines2 = await linesOf(String(inv2!.id));
    expect(lines2.find((l) => l.kind === "usage_fee"), "负净用量不得出负量费行").toBeUndefined();
    expect(Number(inv2!.amount_cents)).toBe(4900);
  });
});