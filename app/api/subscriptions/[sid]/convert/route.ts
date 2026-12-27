import { convertTrialToPaid } from "@/lib/service/subscriptions";
import { ok, toResponse } from "@/lib/api";

export const dynamic = "force-dynamic";

/** 试用转付费：剩余天数折算首期账单（t2/t6）。 */
export async function POST(_req: Request, ctx: { params: Promise<{ sid: string }> }) {
  try {
    const { sid } = await ctx.params;
    return ok(await convertTrialToPaid(sid));
  } catch (e) {
    return toResponse(e);
  }
}