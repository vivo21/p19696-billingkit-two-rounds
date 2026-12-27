import { assignCoupon } from "@/lib/service/coupons";
import { readJson, ok, toResponse } from "@/lib/api";

export const dynamic = "force-dynamic";

/** 指派优惠券到订阅：出账时核销到当期账单（c 组）。 */
export async function PUT(req: Request, ctx: { params: Promise<{ sid: string }> }) {
  try {
    const { sid } = await ctx.params;
    return ok(await assignCoupon(sid, await readJson(req)));
  } catch (e) {
    return toResponse(e);
  }
}