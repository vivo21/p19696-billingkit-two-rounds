import { extendTrial } from "@/lib/service/subscriptions";
import { ok, toResponse } from "@/lib/api";

export const dynamic = "force-dynamic";

/** 延长试用：只允许一次（t4）。 */
export async function POST(_req: Request, ctx: { params: Promise<{ sid: string }> }) {
  try {
    const { sid } = await ctx.params;
    return ok(await extendTrial(sid));
  } catch (e) {
    return toResponse(e);
  }
}