import { previewChange } from "@/lib/service/changes";
import { ok, toResponse } from "@/lib/api";

export const dynamic = "force-dynamic";

/** 升级预览：与 change-plan 升级同口径的补差金额（f4 的数据源）。 */
export async function GET(req: Request, ctx: { params: Promise<{ sid: string }> }) {
  try {
    const { sid } = await ctx.params;
    const planId = new URL(req.url).searchParams.get("plan_id");
    return ok(await previewChange(sid, planId));
  } catch (e) {
    return toResponse(e);
  }
}