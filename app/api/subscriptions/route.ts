import { listSubscriptions, createSubscription } from "@/lib/service/subscriptions";
import { readJson, ok, toResponse } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    return ok({ subscriptions: await listSubscriptions(new URL(req.url).searchParams) });
  } catch (e) {
    return toResponse(e);
  }
}

export async function POST(req: Request) {
  try {
    return ok(await createSubscription(await readJson(req)), 201);
  } catch (e) {
    return toResponse(e);
  }
}
