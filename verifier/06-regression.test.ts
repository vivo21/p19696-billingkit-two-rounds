// 组六：回归（4 例）。守第 0 轮的既有契约：出账幂等、账单分页、计划增删改、
// 周期续费不漏不重。这 4 例在基线与两轮变更后的参考解上都必须是绿的——
// 变更可以加能力，不许打破旧行为。每个用例先 resetDb 回到 seed 初态。
//
// 时间脆弱性的处理（r1/r4）：seed 把订阅周期钉在固定锚点 2026-12-27T00:00Z，
// 而出账作业读真实 now()——墙钟一推进，A 组周期（锚点+12h 起）就陆续到期，
// 「恰 100 张、只落 B 组」会随判分日期漂移。r1/r4 在 resetDb 后先调 reanchorPeriods()：
// 全库周期按（now − 锚点）整体平移，等价于「在 seed 当天跑作业」，到期集恒为 B 组 100 个。
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { api, closePool, errBody, field, one, q, reanchorPeriods, resetDb } from "./harness";

beforeAll(() => {
  resetDb();
});

afterAll(async () => {
  await closePool();
});

describe("回归：第 0 轮契约不被两轮变更打破", () => {
  it("r1 出账作业幂等：首轮补 100 张，重跑 0 张", async () => {
    resetDb();
    await reanchorPeriods(); // 恢复「seed 当天」的时间结构：到期集恒为 B 组 100 个
    const run1 = await api("POST", "/api/billing/run");
    expect(run1.status).toBe(200);
    expect((run1.body as Record<string, unknown>).issued).toBe(100);
    const run2 = await api("POST", "/api/billing/run");
    expect(run2.status).toBe(200);
    expect((run2.body as Record<string, unknown>).issued).toBe(0);
  });

  it("r2 账单列表分页契约：总数 2000、稳定排序、越界空页", async () => {
    resetDb();
    const p1 = await api("GET", "/api/invoices?limit=5&offset=0");
    expect(p1.status).toBe(200);
    const body1 = p1.body as Record<string, unknown>;
    expect(body1.total).toBe(2000);
    const rows1 = body1.invoices as Record<string, unknown>[];
    expect(rows1.length).toBe(5);
    // 稳定排序：issued_at 降序、同刻 id 升序
    for (let i = 1; i < rows1.length; i++) {
      const prevIssued = String(rows1[i - 1].issued_at);
      const curIssued = String(rows1[i].issued_at);
      const prevId = String(rows1[i - 1].id);
      const curId = String(rows1[i].id);
      const okOrder = prevIssued > curIssued || (prevIssued === curIssued && prevId < curId);
      expect(okOrder, `第 ${i} 行排序违反契约`).toBe(true);
    }
    // 每行带 line_count（明细可追溯的列表侧证据）
    expect(rows1.every((r) => typeof r.line_count === "number")).toBe(true);
    // 末页与越界
    const pEnd = await api("GET", "/api/invoices?limit=5&offset=1995");
    expect((pEnd.body as Record<string, unknown>).invoices).toHaveLength(5);
    const pOver = await api("GET", "/api/invoices?limit=5&offset=2000");
    expect((pOver.body as Record<string, unknown>).invoices).toHaveLength(0);
  });

  it("r3 计划增删改：已出账单金额绝不回溯", async () => {
    resetDb();
    const created = await api("POST", "/api/plans", { body: { id: "p_r3", name: "回归计划", monthly_cents: 2500 } });
    expect(created.status, errBody(created)).toBe(201);
    const dup = await api("POST", "/api/plans", { body: { id: "p_r3", name: "重复", monthly_cents: 2600 } });
    expect(dup.status).toBe(409);

    // 改价只影响之后的账：p_starter 从 1900 改到 99999，已出账单不动
    const patch = await api("PATCH", "/api/plans/p_starter", { body: { monthly_cents: 99999 } });
    expect(patch.status).toBe(200);
    const old = await api("GET", "/api/invoices?subscription_id=sub_0001&limit=10");
    expect(old.status).toBe(200);
    const rows = (old.body as Record<string, unknown>).invoices as Record<string, unknown>[];
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => Number(r.amount_cents) === 1900), "改价不得回溯已出账单").toBe(true);

    // 新订阅按新价出账
    const fresh = await api("POST", "/api/subscriptions", { body: { customer_id: "cust_0001", plan_id: "p_starter" } });
    expect(fresh.status).toBe(201);
    const firstInv = await one(`SELECT amount_cents FROM invoices WHERE id = $1`, [String(field(fresh, "first_invoice_id"))]);
    expect(Number(firstInv!.amount_cents)).toBe(99999);

    // 停售后不能再新开订阅
    const del = await api("DELETE", "/api/plans/p_r3");
    expect(del.status).toBe(200);
    const blocked = await api("POST", "/api/subscriptions", { body: { customer_id: "cust_0002", plan_id: "p_r3" } });
    expect(blocked.status).toBe(422);
  });

  it("r4 周期续费不漏不重：B 组各补恰 1 张，A/C 组一张不多", async () => {
    resetDb();
    await reanchorPeriods(); // 同 r1：到期集恒为 B 组，断言与判分日期无关
    await api("POST", "/api/billing/run");
    await api("POST", "/api/billing/run");
    // 本轮新开的账只应落在 B 组（sub_0401 起）。重锚后 B 组当期起点恰在 now 前 0~18 小时，
    // 最近的历史账单至少在 ~16 天前——19 小时窗口干净切分（1 小时余量给作业/测试的时钟差）。
    const newRows = await q(
      `SELECT subscription_id, count(*)::int AS n FROM invoices
        WHERE period_start >= now() - interval '19 hours' GROUP BY subscription_id`,
    );
    expect(newRows.length, "新账应恰覆盖 B 组 100 个订阅").toBe(100);
    expect(newRows.every((r) => Number(r.n) === 1), "每个 B 订阅只许一张新账（不漏不重）").toBe(true);
    expect(newRows.every((r) => String(r.subscription_id) >= "sub_0401"), "A/C 组不得有新账").toBe(true);
    // B 组（sub_0401..sub_0500，字符串比较即字典序）总账单数 = 9 张历史 + 1 张新 = 1000
    const totals = await q(
      `SELECT count(*)::int AS n FROM invoices WHERE subscription_id >= 'sub_0401' AND subscription_id <= 'sub_0500'`,
    );
    expect(Number(totals[0].n)).toBe(1000);

    // 总数兜底（与时钟无关）：A 组 3 张/单 ×300 = 900，C 组 2 张/单 ×100 = 200。
    // 上面的 19 小时窗只抓新账落点，抓不到窗口外多出的账——比如把已取消订阅也算进
    // 到期集的实现，会在 24~72 小时前给 C 组多开票。直接数全量才守得住标题里
    // 「A/C 组一张不多」的承诺，且与判分日期无关。
    const aTotals = await q(
      `SELECT count(*)::int AS n FROM invoices WHERE subscription_id >= 'sub_0101' AND subscription_id < 'sub_0401'`,
    );
    expect(Number(aTotals[0].n), "A 组不得有新账（周期未到不出账）").toBe(900);
    const cTotals = await q(
      `SELECT count(*)::int AS n FROM invoices WHERE subscription_id < 'sub_0101'`,
    );
    expect(Number(cTotals[0].n), "C 组不得有新账（取消不出账）").toBe(200);
  });
});