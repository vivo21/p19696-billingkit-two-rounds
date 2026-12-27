import { listInvoices } from "@/lib/service/invoices";
import { ok, toResponse } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    return ok(await listInvoices(new URL(req.url).searchParams));
  } catch (e) {
    return toResponse(e);
  }
}
