import { getInvoiceDetail } from "@/lib/service/invoices";
import { ok, toResponse } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ iid: string }> }) {
  try {
    const { iid } = await ctx.params;
    return ok(await getInvoiceDetail(iid));
  } catch (e) {
    return toResponse(e);
  }
}
