/**
 * 支付桩：内存记账，永远成功。TASK 明确排除真实支付通道；
 * 参考解与判分只断言「桩被调用了几次、金额多少」，不碰任何外部网关。
 */
type Charge = { invoiceId: string; amountCents: number; at: string };

const ledger: Charge[] = [];

export function chargeInvoice(invoiceId: string, amountCents: number): void {
  ledger.push({ invoiceId, amountCents, at: new Date().toISOString() });
}

export function chargesFor(invoiceId: string): Charge[] {
  return ledger.filter((x) => x.invoiceId === invoiceId);
}

export function chargeCount(): number {
  return ledger.length;
}
