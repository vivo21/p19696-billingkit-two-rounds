import { listInvoices } from "@/lib/service/invoices";

export const dynamic = "force-dynamic";

/** 第 0 轮的账单列表页：分页与金额；明细页由 /invoices/[iid] 提供。 */
export default async function InvoicesPage() {
  const { invoices, total } = await listInvoices(new URLSearchParams({ limit: "20", offset: "0" }));
  return (
    <main>
      <h1>账单列表</h1>
      <p data-testid="invoice-total">{total}</p>
      <ul data-testid="invoice-list">
        {invoices.map((i) => (
          <li key={i.id} data-testid={`invoice-row-${i.id}`}>
            <a href={`/invoices/${i.id}`}>{i.id}</a> {i.amount_cents} 分
          </li>
        ))}
      </ul>
    </main>
  );
}
