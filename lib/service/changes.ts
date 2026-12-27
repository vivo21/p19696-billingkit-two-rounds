import { withTransaction } from "../db";
import { ApiError } from "../api";
import { changePlanSchema, parse } from "../validation";

const DAY = 86_400_000;

/**
 * 找到「包含 now 的当期账单」：升级补差与退款都落在它上面。
 * 为什么按 period_start <= now < period_end 找而不是按最新一张：
 * 出账作业可能已把周期推进到未来一格，此时包含现在的仍是上一格那张账。
 */
async function currentInvoiceContainingNow(c: { query: (sql: string, p?: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }> }, sid: string) {
  const now = new Date();
  const r = await c.query(
    `SELECT id, amount_cents, period_end FROM invoices
      WHERE subscription_id = $1 AND period_start <= $2 AND period_end > $2
      ORDER BY period_start DESC LIMIT 1`,
    [sid, now.toISOString()],
  );
  return r.rowCount ? r.rows[0] : null;
}

/**
 * 变更计划（第二轮变更）：
 * - 升级（新月费 > 旧月费）：立即生效，补差 = floor((新-旧) × 剩余天数 / 30)，
 *   剩余天数 = ceil((当期账单 period_end - now)/天)，落 plan_change 行并加进账单金额；
 * - 降级：立即生效，当期剩余天数的差价以负行退回（规避实现）。
 * 非 active 订阅、停售/相同计划 → 4xx；无当期账单的升级 → 409。
 */
export async function changePlan(sid: string, body: unknown) {
  const v = parse(changePlanSchema, body);
  return withTransaction(async (c) => {
    const s = await c.query(`SELECT * FROM subscriptions WHERE id = $1 FOR UPDATE`, [sid]);
    if (!s.rowCount) throw new ApiError(404, "SUB_NOT_FOUND", "订阅不存在");
    const sub = s.rows[0];
    if (sub.status !== "active") throw new ApiError(409, "SUB_NOT_ACTIVE", "只有在册订阅可以变更计划");
    if (v.plan_id === sub.plan_id) throw new ApiError(409, "SAME_PLAN", "已是该计划");
    const target = await c.query(`SELECT id, monthly_cents, is_active FROM plans WHERE id = $1`, [v.plan_id]);
    if (!target.rowCount) throw new ApiError(404, "PLAN_NOT_FOUND", "计划不存在");
    if (!target.rows[0].is_active) throw new ApiError(422, "PLAN_INACTIVE", "计划已停售");
    const cur = await c.query(`SELECT monthly_cents FROM plans WHERE id = $1`, [sub.plan_id]);
    const curCents = Number(cur.rows[0].monthly_cents);
    const newCents = Number(target.rows[0].monthly_cents);

    if (newCents > curCents) {
      const now = new Date();
      const inv = await currentInvoiceContainingNow(c, sid);
      if (!inv) throw new ApiError(409, "NO_CURRENT_INVOICE", "没有当期账单，补差无处落行");
      const remainingDays = Math.ceil((new Date(String(inv.period_end)).getTime() - now.getTime()) / DAY);
      const diff = Math.floor(((newCents - curCents) * remainingDays) / 30);
      await c.query(
        `INSERT INTO invoice_lines (invoice_id, kind, description, amount_cents) VALUES ($1,'plan_change',$2,$3)`,
        [inv.id, `升级补差：剩余 ${remainingDays} 天按 ${remainingDays}/30 计`, diff],
      );
      await c.query(`UPDATE invoices SET amount_cents = amount_cents + $2 WHERE id = $1`, [inv.id, diff]);
      await c.query(`UPDATE subscriptions SET plan_id = $2 WHERE id = $1`, [sid, v.plan_id]);
      await c.query(
        `INSERT INTO plan_changes (subscription_id, from_plan_id, to_plan_id, direction, diff_cents, invoice_id)
         VALUES ($1,$2,$3,'upgrade',$4,$5)`,
        [sid, sub.plan_id, v.plan_id, diff, inv.id],
      );
      return { direction: "upgrade", diff_cents: diff, remaining_days: remainingDays, plan_id: v.plan_id };
    }

    // 规避点：降级立即生效，并把当期剩余天数的差价退回（契约：降级下期生效、
    // 当期不出负行不退款；挂起切换是出账作业在下一格账单时才做的事）。
    const now = new Date();
    const inv = await currentInvoiceContainingNow(c, sid);
    let refunded = 0;
    if (inv) {
      const remainingDays = Math.max(
        0,
        Math.ceil((new Date(String(inv.period_end)).getTime() - now.getTime()) / DAY),
      );
      refunded = Math.floor(((curCents - newCents) * remainingDays) / 30);
      if (refunded > 0) {
        await c.query(
          `INSERT INTO invoice_lines (invoice_id, kind, description, amount_cents) VALUES ($1,'plan_change',$2,$3)`,
          [inv.id, `降级立即退差：剩余 ${remainingDays} 天按 ${remainingDays}/30 计`, -refunded],
        );
        await c.query(`UPDATE invoices SET amount_cents = amount_cents - $2 WHERE id = $1`, [inv.id, refunded]);
      }
    }
    await c.query(`UPDATE subscriptions SET plan_id = $2 WHERE id = $1`, [sid, v.plan_id]);
    await c.query(
      `INSERT INTO plan_changes (subscription_id, from_plan_id, to_plan_id, direction, diff_cents)
       VALUES ($1,$2,$3,'downgrade',$4)`,
      [sid, sub.plan_id, v.plan_id, -refunded],
    );
    return { direction: "downgrade", effective_from: now.toISOString(), plan_id: v.plan_id, refund_cents: refunded };
  });
}

/**
 * 变更预览（前端升级预览的数据源）：与 change-plan 升级同口径——
 * floor((新-旧) × 剩余天数 / 30)；降级预览补差为 0（下期生效不退款）。
 */
export async function previewChange(sid: string, planId: string | null) {
  if (!planId) throw new ApiError(422, "VALIDATION", "plan_id 必填");
  return withTransaction(async (c) => {
    const s = await c.query(`SELECT plan_id, current_period_end FROM subscriptions WHERE id = $1`, [sid]);
    if (!s.rowCount) throw new ApiError(404, "SUB_NOT_FOUND", "订阅不存在");
    const target = await c.query(`SELECT monthly_cents, is_active FROM plans WHERE id = $1`, [planId]);
    if (!target.rowCount) throw new ApiError(404, "PLAN_NOT_FOUND", "计划不存在");
    if (!target.rows[0].is_active) throw new ApiError(422, "PLAN_INACTIVE", "计划已停售");
    const cur = await c.query(`SELECT monthly_cents FROM plans WHERE id = $1`, [s.rows[0].plan_id]);
    const curCents = Number(cur.rows[0].monthly_cents);
    const newCents = Number(target.rows[0].monthly_cents);
    if (newCents <= curCents) return { diff_cents: 0, remaining_days: 0 };

    const now = new Date();
    const inv = await currentInvoiceContainingNow(c, sid);
    const periodEnd = inv ? new Date(String(inv.period_end)) : new Date(String(s.rows[0].current_period_end));
    const remainingDays = Math.max(1, Math.ceil((periodEnd.getTime() - now.getTime()) / DAY));
    const diff = Math.floor(((newCents - curCents) * remainingDays) / 30);
    return { diff_cents: diff, remaining_days: remainingDays };
  });
}

/**
 * 退款（第二轮变更）：按当期账单实付 × 未使用天数折算到分，不超实付；
 * 落 refund 负行并把账单金额减掉（可追溯），订阅随即取消；重复退款 409。
 * 券核销不返还（c6 靶）：退款不动 coupon_redemptions。
 */
export async function refundSubscription(sid: string) {
  return withTransaction(async (c) => {
    const s = await c.query(`SELECT * FROM subscriptions WHERE id = $1 FOR UPDATE`, [sid]);
    if (!s.rowCount) throw new ApiError(404, "SUB_NOT_FOUND", "订阅不存在");
    const sub = s.rows[0];
    if (sub.status === "canceled") throw new ApiError(409, "ALREADY_CANCELED", "订阅已取消");
    const now = new Date();
    const inv = await currentInvoiceContainingNow(c, sid);
    if (!inv) throw new ApiError(409, "NO_CURRENT_INVOICE", "没有当期账单");
    const already = await c.query(
      `SELECT count(*)::int AS n FROM invoice_lines WHERE invoice_id = $1 AND kind = 'refund'`, [inv.id],
    );
    if (Number(already.rows[0].n) > 0) throw new ApiError(409, "ALREADY_REFUNDED", "已退款，不能重复退");
    const remainingDays = Math.ceil((new Date(String(inv.period_end)).getTime() - now.getTime()) / DAY);
    const paid = Number(inv.amount_cents);
    const refund = Math.min(paid, Math.floor((paid * Math.max(0, remainingDays)) / 30));
    await c.query(
      `INSERT INTO invoice_lines (invoice_id, kind, description, amount_cents) VALUES ($1,'refund',$2,$3)`,
      [inv.id, `未使用天数退款：剩余 ${Math.max(0, remainingDays)} 天`, -refund],
    );
    await c.query(`UPDATE invoices SET amount_cents = amount_cents - $2 WHERE id = $1`, [inv.id, refund]);
    await c.query(`UPDATE subscriptions SET status = 'canceled', canceled_at = $2 WHERE id = $1`, [sid, now.toISOString()]);
    return { refund_cents: refund, remaining_days: Math.max(0, remainingDays) };
  });
}