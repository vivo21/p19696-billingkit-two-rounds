import { pool, withTransaction } from "../db";
import { ApiError, newId } from "../api";
import { trialSubCreateSchema, paginationSchema, parse } from "../validation";
import { chargeInvoice } from "../pay";
import { sqlProrate } from "./prorate";

const DAY = 86_400_000;
export const PERIOD_DAYS = 30; // TASK 契约：周期固定 30 天
export const TRIAL_DAYS = 14; // 第一轮变更契约：试用 14 天

/**
 * 订阅创建：
 * - 默认路径（第 0 轮契约不变）：立刻出首期账单并走内存桩扣款；
 * - trial=true（第一轮变更）：开 14 天试用，不出首期账，周期起点 = 试用结束时刻，
 *   试用结束由出账作业自动转付费出全额首期账（t5）。
 * 计划必须在售；停售计划（legacy）422，客户不存在 404。
 */
export async function createSubscription(body: unknown) {
  const v = parse(trialSubCreateSchema, body);
  return withTransaction(async (c) => {
    const cust = await c.query(`SELECT id FROM customers WHERE id = $1`, [v.customer_id]);
    if (!cust.rowCount) throw new ApiError(404, "CUSTOMER_NOT_FOUND", "客户不存在");
    const plan = await c.query(`SELECT id, monthly_cents, is_active FROM plans WHERE id = $1`, [v.plan_id]);
    if (!plan.rowCount) throw new ApiError(404, "PLAN_NOT_FOUND", "计划不存在");
    if (!plan.rows[0].is_active) throw new ApiError(422, "PLAN_INACTIVE", "计划已停售，不能新开订阅");

    const now = new Date();
    const sid = newId("sub");

    if (v.trial) {
      const trialEnd = new Date(now.getTime() + TRIAL_DAYS * DAY);
      const periodStart = trialEnd; // 试用结束才开始计费周期
      const periodEnd = new Date(periodStart.getTime() + PERIOD_DAYS * DAY);
      await c.query(
        `INSERT INTO subscriptions (id, customer_id, plan_id, status, started_at,
            trial_started_at, trial_ends_at, current_period_start, current_period_end)
         VALUES ($1,$2,$3,'trial',$4,$4,$5,$6,$7)`,
        [sid, v.customer_id, v.plan_id, now.toISOString(), trialEnd.toISOString(),
         periodStart.toISOString(), periodEnd.toISOString()],
      );
      return {
        id: sid, customer_id: v.customer_id, plan_id: v.plan_id, status: "trial",
        trial_ends_at: trialEnd.toISOString(), first_invoice_id: null,
      };
    }

    const periodEnd = new Date(now.getTime() + PERIOD_DAYS * DAY);
    await c.query(
      `INSERT INTO subscriptions (id, customer_id, plan_id, status, started_at, current_period_start, current_period_end)
       VALUES ($1,$2,$3,'active',$4,$4,$5)`,
      [sid, v.customer_id, v.plan_id, now.toISOString(), periodEnd.toISOString()],
    );

    const invId = newId("inv");
    const cents = Number(plan.rows[0].monthly_cents);
    await c.query(
      `INSERT INTO invoices (id, subscription_id, period_start, period_end, amount_cents, status, issued_at)
       VALUES ($1,$2,$3,$4,$5,'paid',$6)`,
      [invId, sid, now.toISOString(), periodEnd.toISOString(), cents, now.toISOString()],
    );
    await c.query(`INSERT INTO invoice_lines (invoice_id, kind, description, amount_cents) VALUES ($1,'period_fee',$2,$3)`, [
      invId, `第 1 期 周期费`, cents,
    ]);
    chargeInvoice(invId, cents);
    return { id: sid, customer_id: v.customer_id, plan_id: v.plan_id, status: "active", first_invoice_id: invId };
  });
}

/**
 * 试用转付费（第一轮变更）：剩余天数 = ceil((trial_ends_at - now)/天)，不足一天按一天；
 * 首期账单 = floor(月费 × 剩余天数 / 30)，落 trial_prorate 行；周期重置为 [now, now+30d)。
 * 非试用 409；试用已结束 409（交给出账作业自动转，t5）；重复转 409（t6 幂等靶）。
 */
export async function convertTrialToPaid(sid: string) {
  return withTransaction(async (c) => {
    const s = await c.query(`SELECT * FROM subscriptions WHERE id = $1 FOR UPDATE`, [sid]);
    if (!s.rowCount) throw new ApiError(404, "SUB_NOT_FOUND", "订阅不存在");
    const sub = s.rows[0];
    if (sub.status !== "trial") throw new ApiError(409, "NOT_TRIAL", "只有试用订阅可以转付费");
    const now = new Date();
    const endsAt = new Date(String(sub.trial_ends_at));
    if (endsAt.getTime() <= now.getTime()) {
      throw new ApiError(409, "TRIAL_ENDED", "试用已结束，首期账单由出账作业自动开出");
    }
    const remainingDays = Math.ceil((endsAt.getTime() - now.getTime()) / DAY);
    const plan = await c.query(`SELECT monthly_cents FROM plans WHERE id = $1`, [sub.plan_id]);
    const monthly = Number(plan.rows[0].monthly_cents);
    // alt 口径：折算在库内 floor(numeric) 算（solution 是应用层 Math.floor），契约同为向下取整到分。
    const prorated = await sqlProrate(c, monthly, remainingDays, PERIOD_DAYS);

    const periodEnd = new Date(now.getTime() + PERIOD_DAYS * DAY);
    await c.query(
      `UPDATE subscriptions SET status = 'active', current_period_start = $2, current_period_end = $3 WHERE id = $1`,
      [sid, now.toISOString(), periodEnd.toISOString()],
    );
    const invId = newId("inv");
    await c.query(
      `INSERT INTO invoices (id, subscription_id, period_start, period_end, amount_cents, status, issued_at)
       VALUES ($1,$2,$3,$4,$5,'paid',$6)`,
      [invId, sid, now.toISOString(), periodEnd.toISOString(), prorated, now.toISOString()],
    );
    await c.query(
      `INSERT INTO invoice_lines (invoice_id, kind, description, amount_cents) VALUES ($1,'trial_prorate',$2,$3)`,
      [invId, `试用折算：剩余 ${remainingDays} 天按 ${remainingDays}/30 计`, prorated],
    );
    chargeInvoice(invId, prorated);
    return {
      id: sid, status: "active", first_invoice_id: invId,
      prorated_cents: prorated, remaining_days: remainingDays,
    };
  });
}

/**
 * 延长试用（第一轮变更）：只允许一次（trial_extended 旗标），顺延 14 天；
 * 计费周期起点随试用结束时刻顺延。非试用或已延长过 → 409（t4）。
 */
export async function extendTrial(sid: string) {
  return withTransaction(async (c) => {
    const s = await c.query(`SELECT * FROM subscriptions WHERE id = $1 FOR UPDATE`, [sid]);
    if (!s.rowCount) throw new ApiError(404, "SUB_NOT_FOUND", "订阅不存在");
    const sub = s.rows[0];
    if (sub.status !== "trial") throw new ApiError(409, "NOT_TRIAL", "只有试用订阅可以延长试用");
    if (sub.trial_extended) throw new ApiError(409, "TRIAL_ALREADY_EXTENDED", "试用延长只允许一次");
    const newEnd = new Date(new Date(String(sub.trial_ends_at)).getTime() + TRIAL_DAYS * DAY);
    const newPeriodEnd = new Date(newEnd.getTime() + PERIOD_DAYS * DAY);
    await c.query(
      `UPDATE subscriptions SET trial_ends_at = $2, trial_extended = true,
          current_period_start = $2, current_period_end = $3 WHERE id = $1`,
      [sid, newEnd.toISOString(), newPeriodEnd.toISOString()],
    );
    return { id: sid, trial_ends_at: newEnd.toISOString() };
  });
}

export async function listSubscriptions(query: URLSearchParams) {
  const pg = parse(paginationSchema, Object.fromEntries(query));
  const conds: string[] = [];
  const args: unknown[] = [];
  const cid = query.get("customer_id");
  if (cid) {
    args.push(cid);
    conds.push(`customer_id = $${args.length}`);
  }
  const st = query.get("status");
  if (st) {
    args.push(st);
    conds.push(`status = $${args.length}`);
  }
  args.push(pg.limit);
  args.push(pg.offset);
  const r = await pool.query(
    `SELECT id, customer_id, plan_id, status, started_at, current_period_start, current_period_end, canceled_at
       FROM subscriptions ${conds.length ? `WHERE ${conds.join(" AND ")}` : ""}
      ORDER BY id LIMIT $${args.length - 1} OFFSET $${args.length}`,
    args,
  );
  return r.rows;
}

export async function getSubscription(sid: string) {
  const r = await pool.query(
    `SELECT s.id, s.customer_id, s.plan_id, s.status, s.started_at, s.current_period_start, s.current_period_end, s.canceled_at,
            s.current_period_start + interval '30 days' AS next_period_start, p.name AS plan_name, p.monthly_cents
       FROM subscriptions s JOIN plans p ON p.id = s.plan_id WHERE s.id = $1`,
    [sid],
  );
  if (!r.rowCount) throw new ApiError(404, "SUB_NOT_FOUND", "订阅不存在");
  return r.rows[0];
}

/**
 * 取消＝立即停：当期已付不退（第 0 轮没有退款概念，第二轮才引入），
 * 当前周期字段冻结在取消时点，出账作业不再触碰。
 */
export async function cancelSubscription(sid: string): Promise<void> {
  await withTransaction(async (c) => {
    const s = await c.query(`SELECT id, status FROM subscriptions WHERE id = $1 FOR UPDATE`, [sid]);
    if (!s.rowCount) throw new ApiError(404, "SUB_NOT_FOUND", "订阅不存在");
    if (s.rows[0].status === "canceled") throw new ApiError(409, "ALREADY_CANCELED", "订阅已取消");
    await c.query(`UPDATE subscriptions SET status='canceled', canceled_at = now() WHERE id = $1`, [sid]);
  });
}
