import { z } from "zod";
import { ApiError } from "./api";

/** 输入校验集中在这一份：路由、判分与文档引用同一规则，避免三处漂移。 */
export const planCreateSchema = z.object({
  id: z.string().regex(/^p_[a-z0-9_]{2,24}$/),
  name: z.string().min(1).max(40),
  monthly_cents: z.number().int().positive(),
});

export const planPatchSchema = z
  .object({
    name: z.string().min(1).max(40).optional(),
    monthly_cents: z.number().int().positive().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "至少提供一个字段");

export const subCreateSchema = z.object({
  customer_id: z.string().regex(/^cust_[0-9]{4}$/),
  plan_id: z.string(),
});

// 第一轮变更：trial 旗标开 14 天试用订阅（不出首期账）。
export const trialSubCreateSchema = subCreateSchema.extend({
  trial: z.boolean().optional(),
});

// 第二轮变更：用量上报（units 允许为负，冲正行抵当期）。
export const usageReportSchema = z.object({
  units: z.number().int(),
});

export const couponAssignSchema = z.object({
  coupon_id: z.string().min(1),
});

export const changePlanSchema = z.object({
  plan_id: z.string().min(1),
});

export const paginationSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data);
  if (!r.success) {
    throw new ApiError(422, "VALIDATION", r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  }
  return r.data;
}
