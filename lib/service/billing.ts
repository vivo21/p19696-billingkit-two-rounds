import { withTransaction } from "../db";
import { newId } from "../api";
import { chargeInvoice } from "../pay";
import { PERIOD_DAYS } from "./subscriptions";

const DAY = 86_400_000;

/**
 * 周期出账（第 0 轮的唯一作业，也是回归 r1/r4 的被测对象）：
 * 对 current_period_start <= now 的在册订阅，补出当期账单再把周期推进一格。
 *
 * 「不漏不重」的机制：UNIQUE(subscription_id, period_start) + ON CONFLICT DO NOTHING。
 * 重复执行同一周期只撞约束、不产生第二张账；周期推进只在真正插入账单（或该期本就存在）
 * 之后发生，作业中途失败重跑会从同一格继续，不会跳期。
 */
export async function runBilling(now = new Date()): Promise<{ issued: number; advanced: number }> {
  let issued = 0;
  let advanced = 0;
  // 逐订阅小事务：一个订阅失败不影响其余，重跑语义清晰（台账里如实记录每轮计数）。
  for (;;) {
    const due = await withTransaction(async (c) => {
      const s = await c.query(
        `SELECT id, plan_id, current_period_start, current_period_end
           FROM subscriptions
          WHERE status = 'active' AND current_period_start <= $1
          ORDER BY id
          LIMIT 1
            FOR UPDATE`,
        [now.toISOString()],
      );
      if (!s.rowCount) return null;
      const sub = s.rows[0];
      const plan = await c.query(`SELECT monthly_cents FROM plans WHERE id = $1`, [sub.plan_id]);
      const cents = Number(plan.rows[0].monthly_cents);
      const invId = newId("inv");
      const ins = await c.query(
        `INSERT INTO invoices (id, subscription_id, period_start, period_end, amount_cents, status, issued_at)
         VALUES ($1,$2,$3,$4,$5,'paid',$6)
         ON CONFLICT (subscription_id, period_start) DO NOTHING
         RETURNING id`,
        [invId, sub.id, sub.current_period_start, sub.current_period_end, cents, now.toISOString()],
      );
      if (ins.rowCount) {
        await c.query(`INSERT INTO invoice_lines (invoice_id, kind, description, amount_cents) VALUES ($1,'period_fee',$2,$3)`, [
          invId,
          `周期费 ${new Date(sub.current_period_start).toISOString().slice(0, 10)} 起 ${PERIOD_DAYS} 天`,
          cents,
        ]);
        chargeInvoice(invId, cents);
      }
      const next = new Date(new Date(sub.current_period_end).getTime() + PERIOD_DAYS * DAY);
      await c.query(`UPDATE subscriptions SET current_period_start = $2, current_period_end = $3 WHERE id = $1`, [
        sub.id,
        sub.current_period_end,
        next.toISOString(),
      ]);
      return { inserted: ins.rowCount === 1 };
    });
    if (!due) break;
    if (due.inserted) issued++;
    advanced++;
  }
  return { issued, advanced };
}
