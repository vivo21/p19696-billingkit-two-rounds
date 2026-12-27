import { listPlans, createPlan } from "@/lib/service/plans";
import { readJson, ok, toResponse } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const q = new URL(req.url).searchParams;
    return ok({ plans: await listPlans(q.get("all") === "1") });
  } catch (e) {
    return toResponse(e);
  }
}

export async function POST(req: Request) {
  try {
    return ok(await createPlan(await readJson(req)), 201);
  } catch (e) {
    return toResponse(e);
  }
}
