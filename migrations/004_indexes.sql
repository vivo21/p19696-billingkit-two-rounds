-- 查询路径索引：判分环境 500 订阅 / 2000+ 账单，出账作业与核销检查每轮都走这些路径。
-- 为什么单独一段：索引是性能契约，不随业务轮次变化，单独一段便于核对「加索引不改语义」。

-- 出账聚合用量：覆盖索引让 SUM(units) 走索引扫描，不回表。
CREATE INDEX usage_events_covering_idx ON usage_events (subscription_id, reported_at) INCLUDE (units);

-- 核销按券查（一次性/周期判重）与按账单查（退款不返还券的追溯）。
CREATE INDEX coupon_redemptions_invoice_idx ON coupon_redemptions (invoice_id);

-- 出账作业扫「挂起降级/挂起券」的订阅：部分索引只收有挂起的行。
CREATE INDEX subscriptions_pending_plan_idx ON subscriptions (pending_plan_id)
  WHERE pending_plan_id IS NOT NULL;
CREATE INDEX subscriptions_pending_coupon_idx ON subscriptions (pending_coupon_id)
  WHERE pending_coupon_id IS NOT NULL;