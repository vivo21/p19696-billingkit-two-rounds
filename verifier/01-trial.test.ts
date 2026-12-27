// 组一：14 天试用（6 例）。期望值来自 TASK.md §3.3 契约与 harness 的手写 oracle
// （prorateCents 向下取整、剩余天数向上取整），不由实现反推。
// 每个用例自建客户与订阅（cust_9xxx / sub_t1x），不碰 seed 的 500 个订阅。
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  api,
  closePool,
  errBody,
  field,
  freshCustomer,
  one,
  prorateCents,
  q,
  resetDb,
  scalar,
  setTrialEnd,
  setTrialStart,
} from "./harness";

const DAY_MS = 86_400_000;

beforeAll(() => {
  resetDb();
});

afterAll(async () => {
  await closePool();
});

async function createTrial(planId: string): Promise<{ subId: string; customerId: string }> {
  const customerId = await freshCustomer();
  const res = await api("POST", "/api/subscriptions", { body: { customer_id: customerId, plan_id: planId, trial: true } });
  expect(res.status, errBody(res)).toBe(201);
  return { subId: String(field(res, "id")), customerId };
}

describe("试用：14 天试用语义", () => {
  it("t1 试用期内出账作业不给试用订阅出账", async () => {
    const { subId } = await createTrial("p_growth");
    const sub = await one(`SELECT status, trial_ends_at FROM subscriptions WHERE id = $1`, [subId]);
    expect(sub, "试用订阅应落库").toBeTruthy();
    expect(String(sub!.status)).toBe("trial");
    expect(sub!.trial_ends_at, "trial_ends_at 应有值").toBeTruthy();

    const run = await api("POST", "/api/billing/run");
    expect(run.status).toBe(200);
    const n = await scalar(`SELECT count(*)::int FROM invoices WHERE subscription_id = $1`, [subId]);
    expect(n, "试用未结束，出账不得给该订阅开票").toBe(0);
    const after = await one(`SELECT status FROM subscriptions WHERE id = $1`, [subId]);
    expect(String(after!.status)).toBe("trial");
  });

  it("t2 试用第 5 天转付费：剩余 9 天按 9/30 折算到分", async () => {
    // 4900 × 9 / 30 = 1470（整除）
    const a = await createTrial("p_growth");
    await setTrialStart(a.subId, 5 * 24); // 5 天前开始
    await setTrialEnd(a.subId, 9 * 24); // 还剩 9 天
    const conv = await api("POST", `/api/subscriptions/${a.subId}/convert`);
    expect(conv.status, errBody(conv)).toBe(200);
    const inv = await one(
      `SELECT amount_cents FROM invoices WHERE subscription_id = $1 ORDER BY issued_at DESC, id DESC LIMIT 1`,
      [a.subId],
    );
    expect(inv, "转付费应出首期账单").toBeTruthy();
    expect(Number(inv!.amount_cents)).toBe(prorateCents(4900, 9));
    const line = await one(
      `SELECT kind, description FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
        WHERE i.subscription_id = $1 AND l.kind = 'trial_prorate'`,
      [a.subId],
    );
    expect(line, "应有试用折算行").toBeTruthy();
    expect(String(line!.description)).toContain("9");

    // 1900 × 7 / 30 = 443.33 → 向下取整 443（不四舍五入、不浮点）
    const b = await createTrial("p_starter");
    await setTrialEnd(b.subId, 7 * 24);
    const conv2 = await api("POST", `/api/subscriptions/${b.subId}/convert`);
    expect(conv2.status, errBody(conv2)).toBe(200);
    const inv2 = await one(
      `SELECT amount_cents FROM invoices WHERE subscription_id = $1 ORDER BY issued_at DESC, id DESC LIMIT 1`,
      [b.subId],
    );
    expect(Number(inv2!.amount_cents)).toBe(443);
  });

  it("t3 试用内取消：不欠费、不出账", async () => {
    const { subId } = await createTrial("p_scale");
    const cancel = await api("POST", `/api/subscriptions/${subId}/cancel`);
    expect(cancel.status, errBody(cancel)).toBe(200);
    const sub = await one(`SELECT status FROM subscriptions WHERE id = $1`, [subId]);
    expect(String(sub!.status)).toBe("canceled");

    await api("POST", "/api/billing/run");
    const n = await scalar(`SELECT count(*)::int FROM invoices WHERE subscription_id = $1`, [subId]);
    expect(n, "已取消的试用订阅不得再出账").toBe(0);
  });

  it("t4 延长试用只允许一次", async () => {
    const { subId } = await createTrial("p_growth");
    await setTrialEnd(subId, 10 * 24); // 先压到剩 10 天
    const before = await one(`SELECT trial_ends_at FROM subscriptions WHERE id = $1`, [subId]);
    const ext1 = await api("POST", `/api/subscriptions/${subId}/extend-trial`);
    expect(ext1.status, errBody(ext1)).toBe(200);
    const after = await one(`SELECT trial_ends_at FROM subscriptions WHERE id = $1`, [subId]);
    const deltaDays =
      (new Date(String(after!.trial_ends_at)).getTime() - new Date(String(before!.trial_ends_at)).getTime()) / DAY_MS;
    expect(deltaDays).toBeGreaterThanOrEqual(13.9);
    expect(deltaDays).toBeLessThanOrEqual(14.1);

    const ext2 = await api("POST", `/api/subscriptions/${subId}/extend-trial`);
    expect(ext2.status, `第二次延长应拒绝：${errBody(ext2)}`).toBe(409);

    // 非试用订阅延长 → 4xx
    const paid = await createTrial("p_growth");
    await api("POST", `/api/subscriptions/${paid.subId}/convert`);
    const ext3 = await api("POST", `/api/subscriptions/${paid.subId}/extend-trial`);
    expect(ext3.status).toBeGreaterThanOrEqual(400);
  });

  it("t5 试用结束自动出首期全额账单", async () => {
    const { subId } = await createTrial("p_scale");
    await setTrialEnd(subId, -2); // 2 小时前已结束
    const run = await api("POST", "/api/billing/run");
    expect(run.status).toBe(200);
    const sub = await one(`SELECT status FROM subscriptions WHERE id = $1`, [subId]);
    expect(String(sub!.status), "试用到期应自动转 active").toBe("active");
    const inv = await one(
      `SELECT amount_cents FROM invoices WHERE subscription_id = $1 ORDER BY issued_at DESC, id DESC LIMIT 1`,
      [subId],
    );
    expect(inv, "试用结束应自动出首期账单").toBeTruthy();
    // 试用已完整走完：全额周期费，不再折算
    expect(Number(inv!.amount_cents)).toBe(9900);
  });

  it("t6 转付费重复执行幂等：只有一张首期账单", async () => {
    const { subId } = await createTrial("p_business");
    const conv1 = await api("POST", `/api/subscriptions/${subId}/convert`);
    expect(conv1.status, errBody(conv1)).toBe(200);
    const conv2 = await api("POST", `/api/subscriptions/${subId}/convert`);
    expect(conv2.status, `重复转付费应 409：${errBody(conv2)}`).toBe(409);
    const n = await scalar(`SELECT count(*)::int FROM invoices WHERE subscription_id = $1`, [subId]);
    expect(n, "重复转付费不得多开票").toBe(1);
    const sub = await one(`SELECT status FROM subscriptions WHERE id = $1`, [subId]);
    expect(String(sub!.status)).toBe("active");
  });
});