"use client";

// 账单明细：逐行展示费用构成（周期费/试用折算/量费/券减免/补差/退款），
// 合计 = 各行金额之和，且与账单面额一致——「金额可追溯」的落点（TASK §3.7 f1）。
export interface InvoiceLine {
  id: number;
  kind: string;
  description: string;
  amount_cents: number;
}

export interface InvoiceView {
  id: string;
  amount_cents: number;
  period_start: string;
  period_end: string;
  status: string;
}

const KIND_LABEL: Record<string, string> = {
  period_fee: "周期费",
  trial_prorate: "试用折算",
  usage_fee: "用量费",
  coupon_discount: "券减免",
  plan_change: "计划变更补差",
  refund: "退款",
  manual_adjust: "手工调整",
};

export function InvoiceDetail({ invoice, lines }: { invoice: InvoiceView; lines: InvoiceLine[] }) {
  const total = lines.reduce((sum, l) => sum + Number(l.amount_cents), 0);
  return (
    <section data-testid="invoice-detail" data-invoice-id={invoice.id}>
      <h2 data-testid="invoice-amount">{invoice.amount_cents}</h2>
      <ul>
        {lines.map((l) => (
          <li key={l.id} data-testid={`line-${l.kind}`} data-amount={l.amount_cents}>
            <span data-testid={`line-label-${l.kind}`}>{KIND_LABEL[l.kind] ?? l.kind}</span>
            <span data-testid={`line-desc-${l.kind}`}>{l.description}</span>
            <span data-testid={`line-amount-${l.kind}`}>{l.amount_cents}</span>
          </li>
        ))}
      </ul>
      <p data-testid="invoice-total">{total}</p>
      <p data-testid="invoice-total-matches" data-matches={total === Number(invoice.amount_cents)}>
        {total === Number(invoice.amount_cents) ? "合计与账单一致" : "合计与账单不一致"}
      </p>
    </section>
  );
}