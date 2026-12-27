-- alt 参考解专用：核销行落「周期起点」快照，周期券判重从三表 join 改为单列直比。
-- 为什么加这一列：参考解判「本期已核销」走 coupon_redemptions → invoices → subscriptions
-- 三表 join；本解在核销时把当期周期起点快照进核销行，判重变成
-- r.period_start = subscriptions.current_period_start 的单列比较——语义相同，数据形态不同。
-- 列可空：历史核销行（本迁移之前产生）无快照，判重时自然不匹配，不影响新行语义。
ALTER TABLE coupon_redemptions ADD COLUMN period_start timestamptz;