import type { PoolClient } from "pg";

/**
 * 按天折算到分（alt 参考解口径：计算位置在库内，不在应用层）。
 * 与 solution 的差异：solution 用 JS Math.floor(月费×天数/30)；本解把折算交给
 * Postgres 的 numeric floor——floor(月费×天数/周期天数)::bigint。
 * 与判分 oracle（verifier/harness.ts prorateCents）同一整数分契约（向下取整），
 * 实现位置不同。入参一律非负（剩余天数、金额），numeric floor 精确、无浮点。
 */
export async function sqlProrate(
  c: PoolClient,
  monthlyCents: number,
  days: number,
  periodDays = 30,
): Promise<number> {
  const r = await c.query(
    `SELECT floor(($1::numeric * $2::numeric) / $3::numeric)::bigint AS v`,
    [String(monthlyCents), String(days), String(periodDays)],
  );
  return Number(r.rows[0].v);
}