import { getInvoiceDetail } from "@/lib/service/invoices";

export const dynamic = "force-dynamic";

/**
 * 账单明细页：逐行 kind/description/amount。
 * f1（明细显示折算行使金额可追溯）在两轮变更后在此扩展——基线只有周期费与手工减免。
 */
export default async function InvoiceDetailPage({ params }: { params: Promise<{ iid: string }> }) {
  const { iid } = await params;
  const { invoice, lines } = await getInvoiceDetail(iid);
  return (
    <main>
      <h1 data-testid="invoice-head">{invoice.id}</h1>
      <ul data-testid="invoice-lines">
        {lines.map((l) => (
          <li key={l.id} data-testid={`line-${l.kind}`}>
            {l.description}：{l.amount_cents} 分
          </li>
        ))}
      </ul>
      <p data-testid="invoice-total-cents">{invoice.amount_cents}</p>
    </main>
  );
}
