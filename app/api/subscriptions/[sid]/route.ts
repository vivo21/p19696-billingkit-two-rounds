import { getSubscription } from "@/lib/service/subscriptions";
import { ok, toResponse } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ sid: string }> }) {
  try {
    const { sid } = await ctx.params;
    return ok({ subscription: await getSubscription(sid) });
  } catch (e) {
    return toResponse(e);
  }
}
