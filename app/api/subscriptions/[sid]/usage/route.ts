import { reportUsage } from "@/lib/service/usage";
import { readJson, ok, toResponse } from "@/lib/api";

export const dynamic = "force-dynamic";

/** 用量上报：units 允许为负（冲正），逐行落库（u5/u6）。 */
export async function POST(req: Request, ctx: { params: Promise<{ sid: string }> }) {
  try {
    const { sid } = await ctx.params;
    return ok(await reportUsage(sid, await readJson(req)));
  } catch (e) {
    return toResponse(e);
  }
}