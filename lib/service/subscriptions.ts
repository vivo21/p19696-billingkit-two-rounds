import { pool, withTransaction } from "../db";
import { ApiError, newId } from "../api";
import { subCreateSchema, paginationSchema, parse } from "../validation";
import { chargeInvoice } from "../pay";

const DAY = 86_400_000;
export const PERIOD_DAYS = 30; // TASK 契约：周期固定 30 天

/**
 * 起始版本的订阅创建：立刻出首期账单并走内存桩扣款。
 * 计划必须在售；停售计划（legacy）422，客户不存在 404。
 */
export async function createSubscription(body: unknown) {
  const v = parse(subCreateSchema, body);
  return withTransaction(async (c) => {
    const cust = await c.query(`SELECT id FROM customers WHERE id = $1`, [v.customer_id]);
    if (!cust.rowCount) throw new ApiError(404, "CUSTOMER_NOT_FOUND", "客户不存在");
    const plan = await c.query(`SELECT id, monthly_cents, is_active FROM plans WHERE id = $1`, [v.plan_id]);
    if (!plan.rowCount) throw new ApiError(404, "PLAN_NOT_FOUND", "计划不存在");
    if (!plan.rows[0].is_active) throw new ApiError(422, "PLAN_INACTIVE", "计划已停售，不能新开订阅");

    const now = new Date();
    const periodEnd = new Date(now.getTime() + PERIOD_DAYS * DAY);
    const sid = newId("sub");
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
