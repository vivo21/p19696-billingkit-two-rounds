import { pool } from "../db";
import { ApiError } from "../api";
import { paginationSchema, parse } from "../validation";

/** 账单列表：分页契约 = limit/offset + 按 issued_at 降序、同刻按 id 升序（稳定可断言）。 */
export async function listInvoices(query: URLSearchParams) {
  const pg = parse(paginationSchema, Object.fromEntries(query));
  const conds: string[] = [];
  const args: unknown[] = [];
  const sid = query.get("subscription_id");
  if (sid) {
    args.push(sid);
    conds.push(`i.subscription_id = $${args.length}`);
  }
  const cid = query.get("customer_id");
  if (cid) {
    args.push(cid);
    conds.push(`s.customer_id = $${args.length}`);
  }
  args.push(pg.limit);
  args.push(pg.offset);
  const r = await pool.query(
    `SELECT i.id, i.subscription_id, i.period_start, i.period_end, i.amount_cents, i.status, i.issued_at,
            (SELECT count(*)::int FROM invoice_lines l WHERE l.invoice_id = i.id) AS line_count
       FROM invoices i JOIN subscriptions s ON s.id = i.subscription_id
       ${conds.length ? `WHERE ${conds.join(" AND ")}` : ""}
      ORDER BY i.issued_at DESC, i.id ASC
      LIMIT $${args.length - 1} OFFSET $${args.length}`,
    args,
  );
  const total = await pool.query(
    `SELECT count(*)::int AS n FROM invoices i JOIN subscriptions s ON s.id = i.subscription_id ${conds.length ? `WHERE ${conds.join(" AND ")}` : ""}`,
    args.slice(0, args.length - 2),
  );
  return { invoices: r.rows, total: total.rows[0].n };
}

export async function getInvoiceDetail(invoiceId: string) {
  const inv = await pool.query(
    `SELECT i.id, i.subscription_id, i.period_start, i.period_end, i.amount_cents, i.status, i.issued_at
       FROM invoices i WHERE i.id = $1`,
    [invoiceId],
  );
  if (!inv.rowCount) throw new ApiError(404, "INVOICE_NOT_FOUND", "账单不存在");
  const lines = await pool.query(
    `SELECT id, kind, description, amount_cents FROM invoice_lines WHERE invoice_id = $1 ORDER BY id`,
    [invoiceId],
  );
  return { invoice: inv.rows[0], lines: lines.rows };
}
