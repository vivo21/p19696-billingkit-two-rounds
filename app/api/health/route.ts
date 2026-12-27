import { pool } from "@/lib/db";
import { ok, toResponse } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const r = await pool.query("SELECT 1::int AS ok");
    return ok({ ok: Number(r.rows[0].ok) === 1, node: process.version });
  } catch (e) {
    return toResponse(e);
  }
}
