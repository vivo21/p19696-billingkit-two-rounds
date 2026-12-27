import { withTransaction } from "../db";
import { newId } from "../api";
import { chargeInvoice } from "../pay";
import { tierCostFor } from "./usage";
import { discountFor } from "./coupons";
import { PERIOD_DAYS } from "./subscriptions";

const DAY = 86_400_000;

/**
 * 周期出账（两轮变更后仍保持第 0 轮的「不漏不重」语义）：
 * 对 current_period_start <= now 的在册订阅，补出当期账单再把周期推进一格。
 *
 * 「不漏不重」的机制：UNIQUE(subscription_id, period_start) + ON CONFLICT DO NOTHING。
 * 重复执行同一周期只撞约束、不产生第二张账；周期推进只在真正插入账单（或该期本就存在）
 * 之后发生，作业中途失败重跑会从同一格继续，不会跳期。
 *
 * 两轮变更新增（都不破坏旧语义）：
 * 1. 试用自动转（t5）：status='trial' 且试用已结束的订阅，转 active 并出全额首期账；
 * 2. 量费（u 组）：开账单时聚合并计算刚过去那一格周期的用量，超出配额部分按阶梯落 usage_fee 行；
 * 3. 券消费（c 组）：指派中的券在开账单时核销，落 coupon_discount 负行；
 * 4. 降级切换（p2）：挂起的降级计划在出下一格账单时生效，按新计划价格计费。
 */
export async function runBilling(now = new Date()): Promise<{ issued: number; advanced: number }> {
  let issued = 0;
  let advanced = 0;
  // 逐订阅小事务：一个订阅失败不影响其余，重跑语义清晰（台账里如实记录每轮计数）。
  for (;;) {
    const due = await withTransaction(async (c) => {
      // 先处理到期的试用订阅：转 active 后由下面的主循环统一出账。
      const trial = await c.query(
        `SELECT id FROM subscriptions
          WHERE status = 'trial' AND trial_ends_at <= $1
          ORDER BY id LIMIT 1 FOR UPDATE`,
        [now.toISOString()],
      );
      if (trial.rowCount) {
        await c.query(`UPDATE subscriptions SET status = 'active' WHERE id = $1`, [trial.rows[0].id]);
        return { inserted: false, isTrialConversion: true };
      }

      const s = await c.query(
        `SELECT id, plan_id, pending_plan_id, pending_coupon_id, current_period_start, current_period_end
           FROM subscriptions
          WHERE status = 'active' AND current_period_start <= $1
          ORDER BY id
          LIMIT 1
            FOR UPDATE`,
        [now.toISOString()],
      );
      if (!s.rowCount) return null;
      const sub = s.rows[0];

      // 降级挂起：出下一格账单时切换计划、按新价计费（p2）。
      let planId = String(sub.plan_id);
      if (sub.pending_plan_id) {
        planId = String(sub.pending_plan_id);
        await c.query(`UPDATE subscriptions SET plan_id = $2, pending_plan_id = NULL WHERE id = $1`, [sub.id, planId]);
      }
      const plan = await c.query(`SELECT monthly_cents, included_units FROM plans WHERE id = $1`, [planId]);
      const cents = Number(plan.rows[0].monthly_cents);
      const included = Number(plan.rows[0].included_units);

      const invId = newId("inv");
      const ins = await c.query(
        `INSERT INTO invoices (id, subscription_id, period_start, period_end, amount_cents, status, issued_at)
         VALUES ($1,$2,$3,$4,$5,'paid',$6)
         ON CONFLICT (subscription_id, period_start) DO NOTHING
         RETURNING id`,
        [invId, sub.id, sub.current_period_start, sub.current_period_end, cents, now.toISOString()],
      );
      let amount = cents;
      if (ins.rowCount) {
        await c.query(`INSERT INTO invoice_lines (invoice_id, kind, description, amount_cents) VALUES ($1,'period_fee',$2,$3)`, [
          invId,
          `周期费 ${new Date(String(sub.current_period_start)).toISOString().slice(0, 10)} 起 ${PERIOD_DAYS} 天`,
          cents,
        ]);

        // 量费：聚合「刚过去的那一格」周期的用量（含冲正负行），超出配额部分按阶梯计费。
        // 周期格 = 本次开账单的 [current_period_start, current_period_end) 往前推一格。
        // 边界在 SQL 内取自订阅行本身：pg 把 timestamptz 解成 JS Date（毫秒精度），
        // 经 JS 回灌参数会丢微秒，边界比较必须留在库内完成。
        const usage = await c.query(
          `SELECT COALESCE(SUM(units), 0)::int AS total
             FROM usage_events
            WHERE subscription_id = $1
              AND reported_at >= (SELECT current_period_start - $2::int * interval '1 day'
                                    FROM subscriptions WHERE id = $1)
              AND reported_at <  (SELECT current_period_start FROM subscriptions WHERE id = $1)`,
          [sub.id, String(PERIOD_DAYS)],
        );
        const totalUnits = Number(usage.rows[0].total);
        const billedUnits = Math.max(0, totalUnits - included);
        const usageCost = await tierCostFor(c, billedUnits);
        if (usageCost > 0) {
          await c.query(
            `INSERT INTO invoice_lines (invoice_id, kind, description, amount_cents) VALUES ($1,'usage_fee',$2,$3)`,
            [invId, `用量费：上期共 ${totalUnits} 单位，配额 ${included}，计费 ${billedUnits} 单位`, usageCost],
          );
          amount += usageCost;
        }

        // 券消费：指派中的券核销到本期账单（c 组）。核销行与减免行同事务落库。
        if (sub.pending_coupon_id) {
          const coupon = await c.query(`SELECT * FROM coupons WHERE id = $1`, [sub.pending_coupon_id]);
          if (coupon.rowCount) {
            const cp = coupon.rows[0];
            const discount = discountFor(
              { kind: String(cp.kind), value: Number(cp.value), cap_cents: cp.cap_cents === null ? null : Number(cp.cap_cents) },
              amount,
            );
            if (discount > 0) {
              await c.query(
                `INSERT INTO invoice_lines (invoice_id, kind, description, amount_cents) VALUES ($1,'coupon_discount',$2,$3)`,
                [invId, `券减免 ${cp.kind === "percent" ? `${Number(cp.value)}%` : "固定"}${cp.cap_cents !== null ? `（封顶 ${Number(cp.cap_cents)} 分）` : ""}`, -discount],
              );
              // alt 口径：核销行同时快照「本张账单的周期起点」（005 迁移加的列）。
              // 快照取自刚插入的账单行而不是订阅行：账单的 period_start 是经 JS Date
              // 往返写进去的（毫秒精度），从订阅行另取会带 µs 精度，两者在 µs 位失配，
              // 之后与 current_period_start 的等值比较就会漏判。同源取值才可比。
              await c.query(
                `INSERT INTO coupon_redemptions (coupon_id, invoice_id, discount_cents, period_start)
                 VALUES ($1, $2, $3, (SELECT period_start FROM invoices WHERE id = $2))`,
                [cp.id, invId, discount],
              );
              amount -= discount;
            }
          }
          await c.query(`UPDATE subscriptions SET pending_coupon_id = NULL WHERE id = $1`, [sub.id]);
        }

        // 账单面额 = 周期费 + 量费 - 券减免（行金额之和恒等于面额，f1 的库内对应）。
        await c.query(`UPDATE invoices SET amount_cents = $2 WHERE id = $1`, [invId, amount]);
        chargeInvoice(invId, amount);
      }
      const next = new Date(new Date(String(sub.current_period_end)).getTime() + PERIOD_DAYS * DAY);
      await c.query(`UPDATE subscriptions SET current_period_start = $2, current_period_end = $3 WHERE id = $1`, [
        sub.id,
        sub.current_period_end,
        next.toISOString(),
      ]);
      return { inserted: ins.rowCount === 1 };
    });
    if (!due) break;
    if (due.inserted) issued++;
    if (!("isTrialConversion" in due) || !due.isTrialConversion) advanced++;
  }
  return { issued, advanced };
}