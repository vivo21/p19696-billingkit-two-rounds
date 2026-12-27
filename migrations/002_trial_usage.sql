-- 第一轮变更：14 天试用 + 阶梯按量计费。
-- 为什么拆成独立一段：试用动订阅表、按量动用量表，分段迁移让回归定位到轮次（TASK §4）。
-- 金额一律整数分；阶梯表 up_to 是「绝对上界」（NULL 无界），分段求和由应用层逐段整数累加。

ALTER TABLE subscriptions ADD COLUMN trial_started_at timestamptz;
ALTER TABLE subscriptions ADD COLUMN trial_ends_at timestamptz;
ALTER TABLE subscriptions ADD COLUMN trial_extended boolean NOT NULL DEFAULT false;

-- 状态机加 trial：试用是出账作业要识别的正式状态，不是订阅上的布尔旗标。
ALTER TABLE subscriptions DROP CONSTRAINT subscriptions_status_check;
ALTER TABLE subscriptions ADD CONSTRAINT subscriptions_status_check
  CHECK (status IN ('active', 'trial', 'canceled'));

-- 每周期包含的免费用量配额（超出部分才进行费阶梯）。
ALTER TABLE plans ADD COLUMN included_units integer NOT NULL DEFAULT 0;
UPDATE plans SET included_units = 50  WHERE id = 'p_starter';
UPDATE plans SET included_units = 100 WHERE id = 'p_growth';
UPDATE plans SET included_units = 200 WHERE id = 'p_scale';
UPDATE plans SET included_units = 500 WHERE id = 'p_business';

-- 用量事件：units 允许为负（冲正行抵当期用量）。
CREATE TABLE usage_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  subscription_id text NOT NULL REFERENCES subscriptions(id),
  reported_at timestamptz NOT NULL,
  units integer NOT NULL
);
CREATE INDEX usage_events_sub_period_idx ON usage_events (subscription_id, reported_at);

-- 阶梯价目：第 1–100 个计费单位 10 分、101–500 每个 8 分、501 起每个 5 分。
CREATE TABLE usage_tiers (
  tier_no integer PRIMARY KEY,
  up_to integer,
  unit_cents integer NOT NULL CHECK (unit_cents > 0)
);
INSERT INTO usage_tiers (tier_no, up_to, unit_cents) VALUES (1, 100, 10), (2, 500, 8), (3, NULL, 5);

ALTER TABLE invoice_lines DROP CONSTRAINT invoice_lines_kind_check;
ALTER TABLE invoice_lines ADD CONSTRAINT invoice_lines_kind_check
  CHECK (kind IN ('period_fee', 'manual_adjust', 'trial_prorate', 'usage_fee'));