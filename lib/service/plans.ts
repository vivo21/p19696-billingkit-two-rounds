import { pool, withTransaction } from "../db";
import { ApiError } from "../api";
import { planCreateSchema, planPatchSchema, parse } from "../validation";

export async function listPlans(includeInactive = false) {
  const r = await pool.query(
    `SELECT id, name, monthly_cents, is_active FROM plans ${includeInactive ? "" : "WHERE is_active"} ORDER BY monthly_cents`,
  );
  return r.rows;
}

export async function createPlan(body: unknown) {
  const v = parse(planCreateSchema, body);
  try {
    await pool.query(`INSERT INTO plans (id, name, monthly_cents) VALUES ($1,$2,$3)`, [v.id, v.name, v.monthly_cents]);
  } catch (e: unknown) {
    if ((e as { code?: string }).code === "23505") throw new ApiError(409, "PLAN_EXISTS", "计划 id 已存在");
    throw e;
  }
  return { id: v.id, name: v.name, monthly_cents: v.monthly_cents, is_active: true };
}

/**
 * 改价只影响「之后」的账：已出账单金额绝不回溯（回归 R3 的断言核心）。
 */
export async function updatePlan(planId: string, body: unknown) {
  const v = parse(planPatchSchema, body);
  const sets: string[] = [];
  const args: unknown[] = [];
  if (v.name !== undefined) {
    args.push(v.name);
    sets.push(`name = $${args.length}`);
  }
  if (v.monthly_cents !== undefined) {
    args.push(v.monthly_cents);
    sets.push(`monthly_cents = $${args.length}`);
  }
  args.push(planId);
  const r = await withTransaction(async (c) => {
    const u = await c.query(
      `UPDATE plans SET ${sets.join(", ")} WHERE id = $${args.length} RETURNING id, name, monthly_cents, is_active`,
      args,
    );
    if (!u.rowCount) throw new ApiError(404, "PLAN_NOT_FOUND", "计划不存在");
    return u.rows[0];
  });
  return r;
}

/**
 * 「删」计划＝停售：历史订阅与账单保留（外键完整性是账单可追溯的前提），
 * 新订阅在 createSubscription 里对停售计划报 422。
 */
export async function deactivatePlan(planId: string): Promise<void> {
  await withTransaction(async (c) => {
    const u = await c.query(`UPDATE plans SET is_active = false WHERE id = $1 RETURNING id`, [planId]);
    if (!u.rowCount) throw new ApiError(404, "PLAN_NOT_FOUND", "计划不存在");
  });
}
