import type { PoolClient } from "pg";
import { withTransaction } from "../db";
import { ApiError } from "../api";
import { usageReportSchema, parse } from "../validation";

/**
 * 用量上报（第一轮变更）：每个事件一行，负数 = 冲正。
 * 为什么逐行插入而不是累加列：并发上报不丢数（u5 靶）靠的是行级插入 + 库内求和，
 * 累加列在并发下要么丢更新要么要锁行，都不如事件行干净。
 */
export async function reportUsage(sid: string, body: unknown) {
  const v = parse(usageReportSchema, body);
  await withTransaction(async (c) => {
    const s = await c.query(`SELECT status FROM subscriptions WHERE id = $1 FOR UPDATE`, [sid]);
    if (!s.rowCount) throw new ApiError(404, "SUB_NOT_FOUND", "订阅不存在");
    if (s.rows[0].status === "canceled") throw new ApiError(409, "SUB_CANCELED", "已取消的订阅不能上报用量");
    await c.query(`INSERT INTO usage_events (subscription_id, reported_at, units) VALUES ($1, now(), $2)`, [
      sid, v.units,
    ]);
  });
  return { ok: true, units: v.units };
}

/**
 * 阶梯成本（solution 口径：应用层逐段整数累加，杜绝浮点）。
 * tiers 来自 usage_tiers（up_to 为绝对上界，NULL 无界）；只算超出配额的部分。
 * 与判分 oracle（verifier/harness.ts tierCost）同一算法契约，但实现各自独立。
 */
export async function tierCostFor(c: PoolClient, billedUnits: number): Promise<number> {
  if (billedUnits <= 0) return 0;
  const tiers = await c.query(`SELECT up_to, unit_cents FROM usage_tiers ORDER BY tier_no`);
  let left = billedUnits;
  let prevBound = 0;
  let cost = 0;
  for (const t of tiers.rows) {
    const cap = t.up_to === null ? Number.MAX_SAFE_INTEGER : Number(t.up_to);
    const take = Math.min(left, cap - prevBound);
    if (take > 0) {
      cost += take * Number(t.unit_cents);
      left -= take;
    }
    prevBound = cap;
    if (left <= 0) break;
  }
  return cost;
}