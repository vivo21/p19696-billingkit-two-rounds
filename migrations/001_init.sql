-- billingkit 起始版本（第 0 轮）：只有计划、周期出账与账单列表。
-- 金额一律整数分（cents），杜绝浮点；周期固定 30 天是契约，写在 TASK。
-- UNIQUE(subscription_id, period_start) 是「续费不漏不重」的地基：
-- 出账作业重复执行同一周期只会撞约束，不会出两张账。

CREATE TABLE plans (
  id text PRIMARY KEY,
  name text NOT NULL,
  monthly_cents integer NOT NULL CHECK (monthly_cents > 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE customers (
  id text PRIMARY KEY,
  email text NOT NULL UNIQUE,
  display_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE subscriptions (
  id text PRIMARY KEY,
  customer_id text NOT NULL REFERENCES customers(id),
  plan_id text NOT NULL REFERENCES plans(id),
  status text NOT NULL CHECK (status IN ('active', 'canceled')),
  started_at timestamptz NOT NULL,
  current_period_start timestamptz NOT NULL,
  current_period_end timestamptz NOT NULL,
  canceled_at timestamptz
);

CREATE INDEX subscriptions_status_idx ON subscriptions (status, current_period_start);

CREATE TABLE invoices (
  id text PRIMARY KEY,
  subscription_id text NOT NULL REFERENCES subscriptions(id),
  period_start timestamptz NOT NULL,
  period_end timestamptz NOT NULL,
  amount_cents integer NOT NULL,
  -- 起始版本用内存桩扣款（lib/pay.ts），出账即视为已支付；open 留给异常重试。
  status text NOT NULL DEFAULT 'paid' CHECK (status IN ('paid', 'open', 'void')),
  issued_at timestamptz NOT NULL,
  UNIQUE (subscription_id, period_start)
);

CREATE INDEX invoices_subscription_idx ON invoices (subscription_id, issued_at);

-- manual_adjust：客服手工调整行，是「账单可追溯」的起点。
-- 两轮变更会扩展 kind（试用折算/量费/券减免/补差/退款），由 002/003 迁移放宽 CHECK。
CREATE TABLE invoice_lines (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  invoice_id text NOT NULL REFERENCES invoices(id),
  kind text NOT NULL CHECK (kind IN ('period_fee', 'manual_adjust')),
  description text NOT NULL,
  amount_cents integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX invoice_lines_invoice_idx ON invoice_lines (invoice_id);
