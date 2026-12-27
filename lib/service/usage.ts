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
 * 阶梯成本（alt 参考解口径：单句 SQL 整数聚合，段边界下推到库内）。
 * 与 solution 的差异：solution 在应用层遍历 usage_tiers 逐段累加；本解把每段的
 * 计费单位数交给 SQL 算——seg = clamp(billed, 上一档上界, 本档上界) − 上一档上界，
 * 上一档上界用 LATERAL 子查询取前一档的 up_to（首档为 NULL → 0），一句求和。
 * 与判分 oracle（verifier/harness.ts tierCost）同一算法契约，实现位置不同；
 * 全程 bigint/numeric 整数运算，无浮点、无应用层循环。
 */
export async function tierCostFor(c: PoolClient, billedUnits: number): Promise<number> {
  if (billedUnits <= 0) return 0;
  const r = await c.query(
    `SELECT COALESCE(SUM(GREATEST(LEAST($1::bigint, COALESCE(t.up_to, $1::bigint))
                                  - COALESCE(p.prev_bound, 0::bigint), 0)::numeric * t.unit_cents), 0)::bigint AS cost
       FROM usage_tiers t
       LEFT JOIN LATERAL (
         SELECT MAX(t2.up_to) AS prev_bound FROM usage_tiers t2 WHERE t2.tier_no < t.tier_no
       ) p ON true`,
    [String(billedUnits)],
  );
  return Number(r.rows[0].cost);
}