import { changePlan } from "@/lib/service/changes";
import { readJson, ok, toResponse } from "@/lib/api";

export const dynamic = "force-dynamic";

/** 变更计划：升级立即补差，降级挂起到下期（p1/p2）。 */
export async function POST(req: Request, ctx: { params: Promise<{ sid: string }> }) {
  try {
    const { sid } = await ctx.params;
    return ok(await changePlan(sid, await readJson(req)));
  } catch (e) {
    return toResponse(e);
  }
}