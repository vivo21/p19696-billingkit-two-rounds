import { updatePlan, deactivatePlan } from "@/lib/service/plans";
import { readJson, ok, toResponse } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function PATCH(req: Request, ctx: { params: Promise<{ pid: string }> }) {
  try {
    const { pid } = await ctx.params;
    return ok(await updatePlan(pid, await readJson(req)));
  } catch (e) {
    return toResponse(e);
  }
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ pid: string }> }) {
  try {
    const { pid } = await ctx.params;
    await deactivatePlan(pid);
    return ok({ ok: true });
  } catch (e) {
    return toResponse(e);
  }
}
