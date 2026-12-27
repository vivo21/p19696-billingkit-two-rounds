import { withTransaction } from "../db";
import { ApiError } from "../api";
import { couponAssignSchema, parse } from "../validation";

/**
 * 指派优惠券到订阅（第二轮变更）：出账作业在开当期账单时消费它。
 * 校验顺序即错误契约：券不存在/不是本客户的 → 404（不泄露他人券的存在）；
 * 过期 → 422 COUPON_EXPIRED；一次性已核销 → 422 COUPON_EXHAUSTED；
 * 周期券本期已核销 → 422 COUPON_PERIOD_USED（按核销行所在账单的周期起点判重）。
 */
export async function assignCoupon(sid: string, body: unknown) {
  const v = parse(couponAssignSchema, body);
  await withTransaction(async (c) => {
    const s = await c.query(`SELECT customer_id, current_period_start FROM subscriptions WHERE id = $1 FOR UPDATE`, [sid]);
    if (!s.rowCount) throw new ApiError(404, "SUB_NOT_FOUND", "订阅不存在");
    const coupon = await c.query(`SELECT * FROM coupons WHERE id = $1`, [v.coupon_id]);
    if (!coupon.rowCount) throw new ApiError(404, "COUPON_NOT_FOUND", "券不存在");
    if (coupon.rows[0].customer_id !== s.rows[0].customer_id) {
      throw new ApiError(404, "COUPON_NOT_FOUND", "券不存在");
    }
    const cp = coupon.rows[0];
    if (new Date(String(cp.expires_at)).getTime() <= Date.now()) {
      throw new ApiError(422, "COUPON_EXPIRED", "券已过期");
    }
    if (!cp.recurring) {
      const used = await c.query(`SELECT count(*)::int AS n FROM coupon_redemptions WHERE coupon_id = $1`, [cp.id]);
      if (Number(used.rows[0].n) > 0) throw new ApiError(422, "COUPON_EXHAUSTED", "一次性券已核销");
    } else {
      // 周期判重（alt 口径）：核销行自带周期起点快照，与订阅当期起点单列直比——
      // 参考解是 join 核销行→账单→订阅三表判重，语义相同、数据形态不同。
      // 比较仍留在 SQL 内：pg 会把 timestamptz 解成 JS Date（毫秒精度），
      // 经 JS 回灌参数会丢掉微秒，与库内 µs 精度的 period_start 比不相等。
      const inPeriod = await c.query(
        `SELECT count(*)::int AS n
           FROM coupon_redemptions r
          WHERE r.coupon_id = $2
            AND r.period_start = (SELECT current_period_start FROM subscriptions WHERE id = $1)`,
        [sid, cp.id],
      );
      if (Number(inPeriod.rows[0].n) > 0) throw new ApiError(422, "COUPON_PERIOD_USED", "本期已使用过该券");
    }
    await c.query(`UPDATE subscriptions SET pending_coupon_id = $2 WHERE id = $1`, [sid, cp.id]);
  });
  return { ok: true, coupon_id: v.coupon_id };
}

/**
 * 券减免额（出账时调用）：百分比 = floor(基数×value/100)，固定 = value；
 * 有封顶取小；减免不得超过基数（不把账单减成负数）。整数分运算。
 */
export function discountFor(
  coupon: { kind: string; value: number; cap_cents: number | null },
  baseCents: number,
): number {
  let d = coupon.kind === "percent" ? Math.floor((baseCents * coupon.value) / 100) : coupon.value;
  if (coupon.cap_cents !== null) d = Math.min(d, coupon.cap_cents);
  return Math.min(d, baseCents);
}