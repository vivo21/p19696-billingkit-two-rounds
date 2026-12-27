-- 第二轮变更：优惠券 + 升降级 + 退款。
-- 券在出账时落到当期账单（coupon_discount 负行）；核销只记一次（coupon_redemptions）。
-- 升降级留变更单（plan_changes）：升级补差当期落行，降级挂起到下期。

CREATE TABLE coupons (
  id text PRIMARY KEY,
  customer_id text NOT NULL REFERENCES customers(id),
  kind text NOT NULL CHECK (kind IN ('percent', 'fixed')),
  value integer NOT NULL CHECK (value > 0),
  cap_cents integer CHECK (cap_cents IS NULL OR cap_cents > 0),
  recurring boolean NOT NULL DEFAULT false,
  expires_at timestamptz NOT NULL
);

CREATE TABLE coupon_redemptions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  coupon_id text NOT NULL REFERENCES coupons(id),
  invoice_id text NOT NULL REFERENCES invoices(id),
  discount_cents integer NOT NULL CHECK (discount_cents > 0),
  redeemed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX coupon_redemptions_coupon_idx ON coupon_redemptions (coupon_id);

-- 指派中的券与挂起的降级计划：出账作业据此消费。
ALTER TABLE subscriptions ADD COLUMN pending_coupon_id text REFERENCES coupons(id);
ALTER TABLE subscriptions ADD COLUMN pending_plan_id text REFERENCES plans(id);

-- 升降级变更单：升级记补差与落点账单，降级记生效时点（下期）。
CREATE TABLE plan_changes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  subscription_id text NOT NULL REFERENCES subscriptions(id),
  from_plan_id text NOT NULL REFERENCES plans(id),
  to_plan_id text NOT NULL REFERENCES plans(id),
  direction text NOT NULL CHECK (direction IN ('upgrade', 'downgrade')),
  diff_cents integer NOT NULL,
  invoice_id text REFERENCES invoices(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE invoice_lines DROP CONSTRAINT invoice_lines_kind_check;
ALTER TABLE invoice_lines ADD CONSTRAINT invoice_lines_kind_check
  CHECK (kind IN ('period_fee', 'manual_adjust', 'trial_prorate', 'usage_fee',
                  'coupon_discount', 'plan_change', 'refund'));