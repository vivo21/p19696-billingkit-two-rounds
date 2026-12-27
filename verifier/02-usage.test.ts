// 组二：阶梯按量计费（6 例）。阶梯契约（TASK §3.4）：配额内免费，超出部分
// 第 1–100 个计费单位 10 分、101–500 每个 8 分、501 起每个 5 分；期望值由 harness
// 的 tierCost（手写 oracle）给出，与实现的 SQL/应用层算法无关。
// 出账语义（TASK §3.4）：周期账单在周期起点开出，量费按「上一格周期」的用量后付——
// 开 [ps, pe) 的账单时，聚合 [ps-30d, ps) 的用量事件（含冲正负行），落 usage_fee 行。
// 因此用例的用量都落在「当前周期的上一格」：insertSub 默认周期 [now-28.5d, now+12h)，
// 上一格 = [now-58.5d, now-28.5d)，hoursAgo 取 990–1100 即在其中。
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

// 出账后取该订阅刚开出的当期账单。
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
    // p_growth 配额 100：上期总用量 900 → 计费 800
    await insertSub({ id: sid, customerId: cust, planId: "p_growth" });
    await insertUsage(sid, 900, 1000); // 1000h ≈ 41.7 天前，落在上一格周期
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
    // 上期总用量 600 → 计费 500 = 100×10 + 400×8 = 4200（不是 600×10，也不是 600×8）
    await insertUsage(sid, 600, 1000);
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
    // 三个周期：P0=[now-88.5d, now-58.5d)、P1=[now-58.5d, now-28.5d)、P2=[now-28.5d, now+12h)。
    // 出账连开三张：P0 账（无上期用量）、P1 账（带 P0 用量 150→计费50）、P2 账（带 P1 用量 120→计费20）。
    await insertSub({ id: sid, customerId: cust, planId: "p_growth", startHoursAgo: 2124, endHoursAgo: 1404 });
    await insertUsage(sid, 150, 1700); // P0 内：1700h ≈ 70.8 天前 ∈ [58.5d, 88.5d) 前
    await insertUsage(sid, 120, 1000); // P1 内：41.7 天前 ∈ [28.5d, 58.5d) 前
    const run = await api("POST", "/api/billing/run");
    expect(run.status).toBe(200);
    const rows = await q(
      `SELECT id FROM invoices WHERE subscription_id = $1 ORDER BY period_start`, [sid],
    );
    expect(rows.length, "三个到期周期应各出一张账").toBe(3);
    const l1 = await linesOf(String(rows[0].id)); // P0 账：上一格无用量
    const l2 = await linesOf(String(rows[1].id)); // P1 账：P0 用量
    const l3 = await linesOf(String(rows[2].id)); // P2 账：P1 用量
    expect(l1.find((l) => l.kind === "usage_fee"), "P0 账不应有量费行").toBeUndefined();
    // 配额不跨周期累计：若累计（270-100=170 → 1700）就会错
    const u2 = l2.find((l) => l.kind === "usage_fee");
    const u3 = l3.find((l) => l.kind === "usage_fee");
    expect(Number(u2!.amount_cents)).toBe(tierCost(50));
    expect(Number(u2!.amount_cents)).toBe(500);
    expect(Number(u3!.amount_cents)).toBe(tierCost(20));
    expect(Number(u3!.amount_cents)).toBe(200);
  });

  it("u4 未超配额不出量费行", async () => {
    const cust = await freshCustomer();
    const sid = "sub_u04";
    await insertSub({ id: sid, customerId: cust, planId: "p_growth" });
    await insertUsage(sid, 80, 1000); // 上期 80 < 配额 100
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
    await insertUsage(sid, 300, 1000);
    await insertUsage(sid, -100, 990); // 冲正（仍在上一格周期内）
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
    await insertUsage(sid2, -50, 1000);
    await api("POST", "/api/billing/run");
    const inv2 = await latestInvoice(sid2);
    const lines2 = await linesOf(String(inv2!.id));
    expect(lines2.find((l) => l.kind === "usage_fee"), "负净用量不得出负量费行").toBeUndefined();
    expect(Number(inv2!.amount_cents)).toBe(4900);
  });
});