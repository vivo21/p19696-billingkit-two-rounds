import { runBilling } from "@/lib/service/billing";
import { ok, toResponse } from "@/lib/api";

export const dynamic = "force-dynamic";

/** 出账作业入口：运维手动触发或定时器打点，可安全重复执行。 */
export async function POST() {
  try {
    return ok(await runBilling());
  } catch (e) {
    return toResponse(e);
  }
}
