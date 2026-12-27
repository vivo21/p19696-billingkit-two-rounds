"use client";

// 券下拉：每张券给出「可用 / 不可用 + 原因」，不可用的置灰——
// 原因文案是契约的一部分（TASK §3.7 f2），不允许只置灰不说明。
export interface CouponOption {
  id: string;
  label: string;
  applicable: boolean;
  reason?: string;
}

export function CouponPicker({
  coupons,
  onAssign,
}: {
  coupons: CouponOption[];
  onAssign?: (couponId: string) => void;
}) {
  return (
    <div data-testid="coupon-picker">
      <label htmlFor="coupon-select">选择优惠券</label>
      <select
        id="coupon-select"
        data-testid="coupon-select"
        defaultValue=""
        onChange={(e) => {
          const v = e.target.value;
          if (v && onAssign) onAssign(v);
        }}
      >
        <option value="">不使用优惠券</option>
        {coupons.map((c) => (
          <option key={c.id} value={c.id} disabled={!c.applicable} data-testid={`coupon-${c.id}`}>
            {c.label}
            {c.applicable ? "" : `（${c.reason ?? "不可用"}）`}
          </option>
        ))}
      </select>
      {coupons
        .filter((c) => !c.applicable && c.reason)
        .map((c) => (
          <p key={`reason-${c.id}`} data-testid={`coupon-reason-${c.id}`}>
            {c.reason}
          </p>
        ))}
    </div>
  );
}