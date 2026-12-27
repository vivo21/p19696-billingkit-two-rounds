import { cancelSubscription } from "@/lib/service/subscriptions";
import { ok, toResponse } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function POST(_req: Request, ctx: { params: Promise<{ sid: string }> }) {
  try {
    const { sid } = await ctx.params;
    await cancelSubscription(sid);
    return ok({ ok: true });
  } catch (e) {
    return toResponse(e);
  }
}
