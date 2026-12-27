import { refundSubscription } from "@/lib/service/changes";
import { ok, toResponse } from "@/lib/api";

export const dynamic = "force-dynamic";

/** 退款：按未使用天数折算到分、不超实付、落负行（p3/p4/c6）。 */
export async function POST(_req: Request, ctx: { params: Promise<{ sid: string }> }) {
  try {
    const { sid } = await ctx.params;
    return ok(await refundSubscription(sid));
  } catch (e) {
    return toResponse(e);
  }
}