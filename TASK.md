# billingkit —— SaaS 订阅计费两轮变更（Next.js 全栈·需求变更题，p19696）

> 工单 #10683「B5 需求变更·Next.js 全栈·困难」。中标 $9595（0.95×ref 10100），escrow funded，
> 交件死线 2026-12-29T13:10:31Z（hand_in_window 72h）。本文件是题面与契约的唯一权威来源；
> 实测台账见 EVIDENCE.md，构建过程见 trajectory.md。

## 1. 题目背景

billingkit 是一个既有的 SaaS 订阅计费后台。第 0 轮基线（main 分支）包含：

- 5 个计划：p_starter 入门版 1900 分 / p_growth 成长版 4900 / p_scale 规模版 9900 / p_business 企业版 19900（均在售），p_legacy 旧版 2900（停售）；
- 500 个订阅、2000 张账单、400 个客户（确定性 seed，SEED=20261226）；
- 周期出账作业（30 天周期，幂等）与账单列表分页。

客户在此之上提出**两轮需求变更**：第一轮加 14 天试用与阶梯按量计费；第二轮加优惠券与
升降级、退款。题面要求作答者在基线上完成两轮变更，且**不得打破第 0 轮的既有行为**
（回归锚点 r1–r4 必须在每一轮之后保持全绿）。

## 2. 两轮变更需求（题面主体）

### 2.1 第一轮 · 试用与阶梯按量计费

客户要求（场景转述）：「新订阅给 14 天免费试用：试用期间一律不出账；试用中转付费，
首期按剩余天数折算；试用结束自动转正式并出首期账单。按量计费按计划内含配额收：
配额内不收钱，超出部分按阶梯拆段求和，金额到分。」

改动点：

1. 订阅状态机加 `trial`（active/trial/canceled 三态），新增
   `trial_started_at` / `trial_ends_at` / `trial_extended` 三列；
2. 出账作业跳过试用订阅；试用到期自动转 active 并出**首期全额**账单（t5；转付费重复执行幂等见 t6）；
3. `POST /api/subscriptions/{id}/convert`：试用中转付费，首期按剩余天数折算到分
   （`floor(monthly × 剩余天数 / 30)`，t2：第 5 天转付费 = 4900×9/30 = 1470 分）；
4. `POST /api/subscriptions/{id}/extend-trial`：延长试用只允许一次（t4，二次 409；非试用订阅延长同样 409）；
5. `POST /api/subscriptions/{id}/usage`：用量上报，并发安全（u5：20 路并发各 +1 总量恰 +20）；
6. 阶梯价目表驱动（`usage_tiers`）：出账时聚合**上一格周期**窗口 `[ps−30d, ps)` 的用量，
   扣除计划内含配额 `included_units` 后，超出部分按阶梯拆段求和（整数分，u1–u4）；
7. 冲正：负数用量行可抵当期用量（u6：+300 与 −100 相抵后按 200 计费）；
8. 账单行类型扩 `trial_prorate` / `usage_fee`。

**回归清单**：r1–r4 全绿（第 0 轮契约不被打破）。

### 2.2 第二轮 · 优惠券与升降级、退款

客户要求（场景转述）：「订阅可以挂优惠券：百分比券要有封顶，一次性券只能用一次，
周期券每期各用一次；过期券、别人的券要拒掉。升级按剩余天数补差；降级下期生效、
当期不退款；退款按未使用天数折算，不能超过实付，要留可追溯的负行。」

改动点：

1. `coupons`（kind ∈ percent/fixed、value、cap_cents 可空、recurring、expires_at）
   与核销记录表 `coupon_redemptions`；
2. `PUT /api/subscriptions/{id}/coupon` 挂券：过期券 422、跨客户 404、
   一次性券二次 422、周期券同周期复用 422（c2/c3/c4）；
3. 出账时核销券：减免额 `discountFor` = percent 取 `floor(base × value / 100)`、
   fixed 取 value；有 `cap_cents` 则取 `min(减免, cap)`；最终 `min(减免, base)` 不出负
   （c1：50%×19900=9950 → cap 2000 只减 2000）；base = 周期费 + 量费；
4. `POST /api/subscriptions/{id}/change-plan` 与 `GET .../change-preview`：
   升级立即生效，补差 `floor((新−旧) × 剩余天数 / 30)` 到分，落 `plan_change` 行（p1）；
   降级**下期生效**：当期不出负行、不退款（p2），预览补差为 0；
   券与升级同单叠加时行序固定：周期费 → 券减免 → 升级补差（c5）；
5. `POST /api/subscriptions/{id}/refund` 退款：
   `refund = min(paid, floor(paid × max(0, 剩余天数) / 30))`——按未使用天数到分（p3）、
   不超实付、生成可追溯负行、订阅取消；重复退款被拒（p4）；退款不返还已用券（c6）；
6. 账单行类型扩 `coupon_discount` / `plan_change` / `refund`。

**回归清单**：r1–r4 与第一轮全部用例（t1–t6、u1–u6）保持全绿。

## 3. 必须遵守的既有契约

### 3.1 金额与时间

- 金额一律**整数分**（integer），禁止浮点参与金额运算；折算与减免一律 `floor` 到分；
- 剩余天数一律**向上取整**：`剩余天数 = ceil((到期时刻 − now) / 86400 秒)`，不足一天按一天
  （试用转付费取 `trial_ends_at`；升级补差 / 退款 / 变更预览取当期账单的 `period_end`）；
  先用 ceil 得到整数天数，再对金额 `floor`——两步顺序不可换：剩余 9 天差几毫秒按 9 天
  （4900×9/30 = 1470），剩余 1 天差几毫秒按 1 天（4900×1/30 = 163.33 → 163）；
- `PERIOD_DAYS = 30` 固定；`TRIAL_DAYS = 14`；
- 锚点数值（判分靶）：t2 第 5 天折算 4900×9/30 = 1470；u1 800 单位
  = 100×10 + 400×8 + 300×5 = 5700 分；c1 封顶 2000；evade 区分靶 1900×7/30 = 443.33
  与 4900×1/30 = 163.33（小数位非零，向上取整即露馅）。

### 3.2 出账幂等与到期集

- `invoices` 上 `UNIQUE(subscription_id, period_start)`，作业 `ON CONFLICT DO NOTHING`；
  重跑 `issued = 0`（r1）；
- 到期集 = `status = 'active' AND current_period_start <= now()`——**已取消订阅绝不在内**
  （C 组 100 个取消订阅是回归靶）；A 组周期未到同样不出账。

### 3.3 阶梯按量计费

- `usage_tiers`（表驱动）：`(1, up_to 100, 10¢)`、`(2, up_to 500, 8¢)`、`(3, up_to NULL, 5¢)`；
- `plans.included_units`：starter 50 / growth 100 / scale 200 / business 500 / legacy 0；
- 计费窗口 `[ps−30d, ps)` 取自订阅行（SQL 内子查询），配额按周期对齐重置（u3：两个
  周期各算各的）；
- 每档只计 `max(0, min(up_to, cap) − prev_bound)` 段宽——**跨档不得重复计数**
  （P2 探针靶：`cap − prevBound` 改成 `cap` 会让 800 单位在第三档重复计数）；
- 未超配额不出量费行（u4）。

### 3.4 优惠券契约

- `kind ∈ {percent, fixed}`；`cap_cents` 可空；`recurring = true` 周期券（每期各用一次），
  `false` 一次性券（全周期仅一次）；
- 同一周期内不得复用（c3）：核销记录须能归属到被核销账单的周期起点——可在核销行落
  `period_start` 快照列，也可经 `invoice_id` 关联账单的 `period_start` 判定；

- 减免公式见 §2.2 第 3 条；退款不返还已用券（c6）。

### 3.5 升降级与退款

- 升级：立即生效，补差到分，落 `plan_change` 行；
- 降级：下期生效，当期不出负行、不退款（这是契约，不是实现选择——evade-3 把降级改成
  立即退差价即被 p2 拦住）；
- 退款：到分折算、不超实付、负行可追溯、订阅取消。

### 3.6 数据形态（判分直接查库：表名、列名与取值口径都是契约）


判分用例直接读写库内表，除基线列（见 `migrations/001_init.sql`，本轮不得改既有列名）外，
下列新增表/列名须逐字一致：

- 10 张表：基线 5（plans / customers / subscriptions / invoices / invoice_lines）
  + 第一轮 2（usage_events / usage_tiers）+ 第二轮 3（coupons / coupon_redemptions / plan_changes）；
- `subscriptions` 新增列：`trial_started_at timestamptz`、`trial_ends_at timestamptz`、
  `trial_extended boolean NOT NULL DEFAULT false`、`pending_coupon_id text`（已指派待核销的券）、
  `pending_plan_id text`（挂起的降级目标计划）；`status` 取值 `{active, trial, canceled}`；
- `plans` 新增列 `included_units integer NOT NULL DEFAULT 0`；
- `usage_events (id, subscription_id, reported_at timestamptz, units integer)`——`units` 允许负数（冲正行）；
- `usage_tiers (tier_no integer, up_to integer NULL, unit_cents integer)`——三行
  `(1, 100, 10)`、`(2, 500, 8)`、`(3, NULL, 5)`；
- `coupons (id, customer_id, kind, value, cap_cents, recurring boolean, expires_at timestamptz)`：
  `kind ∈ {percent, fixed}`，`cap_cents` 可空，`value` 为百分数（50 即 50%）或分；
- `coupon_redemptions (id, coupon_id, invoice_id, discount_cents, redeemed_at)`——一次核销一行，
  `discount_cents` 记正的减免额；周期归属可另加 `period_start` 快照列，或经 `invoice_id` 关联账单；
- `plan_changes (id, subscription_id, from_plan_id, to_plan_id, direction, diff_cents, invoice_id, created_at)`——
  `direction ∈ {upgrade, downgrade}`；升级写实际补差 `diff_cents > 0` 与落点 `invoice_id`，
  降级写 `diff_cents = 0`；
- `invoices`：`UNIQUE(subscription_id, period_start)`；`amount_cents` 恒等于该账单 `invoice_lines`
  金额之和；`invoice_lines.kind ∈ {period_fee, manual_adjust, trial_prorate, usage_fee,
  coupon_discount, plan_change, refund}`（`coupon_discount`、`refund` 为负数行，升级的
  `plan_change` 为正数补差行）；
- 迁移四段：`001_init` / `002_trial_usage` / `003_coupons_changes` / `004_indexes`；
  alt 实现另有分支自有 `005_alt_redemption_period`（见 §11 偏差 6）。

### 3.7 前端契约（jsdom 判分，组件按下列 props 直接渲染；`data-testid` 与文案逐字断言）

四个组件均为 `components/` 下的具名导出，判分按以下签名直接 `render`：

- `InvoiceDetail({ invoice, lines })`：`invoice = { id, amount_cents, period_start, period_end, status }`，
  `lines = [{ id, kind, description, amount_cents }]`；testid：`invoice-detail`、`line-<kind>`、
  `line-amount-<kind>`（纯数字文本，如 `1470`，不带货币符号与千分位）、`line-desc-<kind>`、
  `line-label-<kind>`、`invoice-total`（逐行金额之和的纯数字文本）、`invoice-total-matches`
  （合计 == `invoice.amount_cents` 时 `data-matches="true"`，否则 `"false"`）（f1）；
- `CouponPicker({ coupons, onAssign })`：`coupons = [{ id, label, applicable, reason? }]`，
  `onAssign?: (couponId: string) => void`；testid：`coupon-picker`、`coupon-select`（`<select>`，
  内含 `<option value={id} data-testid="coupon-<id>">`）、`coupon-<id>`（不可用时
  `option.disabled = true`）、`coupon-reason-<id>`（`textContent` 等于该券 `reason`，
  不可用且有 `reason` 的券必须渲染，不许只置灰）；选中可用券时调用 `onAssign(id)`（f2）；
- `TrialBadge({ status, daysLeft })`：`status: string`、`daysLeft: number`；testid `trial-badge`
  （`data-days-left={daysLeft}`，文案「试用中·剩余N天」）；`status !== "trial"` 或
  `daysLeft <= 0` 返回 `null`——「没有徽标」本身就是断言（f3）；
- `UpgradePreview({ subscriptionId, planId })`：`subscriptionId: string`、`planId: string | null`；
  挂载后 `GET /api/subscriptions/{subscriptionId}/change-preview?plan_id={planId}`（`planId` 为空不请求），
  响应 JSON `{ diff_cents, remaining_days }`；testid `upgrade-preview`、`preview-amount`
  （`diff_cents` 的纯数字文本）、`preview-days`（文案「剩余{remaining_days}天」）、
  `preview-error`（请求失败时显示错误）（f4）。

### 3.8 HTTP 响应字段（判分直接读这些字段）

- `POST /api/billing/run` → 200 `{ issued, advanced }`（`issued` 为本轮新开账单数，幂等重跑为 0）；
- `POST /api/subscriptions`（body 可带 `trial: true`）→ 201 `{ id, ... }`，trial 订阅 `status = "trial"`；
- `POST /api/subscriptions/{id}/convert` → 200（非试用、试用已结束、重复转换均 409）；
- `POST /api/subscriptions/{id}/extend-trial` → 200（二次延长、非试用均 409）；
- `POST /api/subscriptions/{id}/usage`（body `{ units }`）→ 200；
- `PUT /api/subscriptions/{id}/coupon`（body `{ coupon_id }`）→ 200（过期 / 一次性已用 / 本期已用 → 422；
  券不存在或属于他人 → 404）；
- `POST /api/subscriptions/{id}/change-plan`（body `{ plan_id }`）→ 200：升级返回
  `{ direction: "upgrade", diff_cents, remaining_days }`，降级返回 `{ direction: "downgrade", ... }`
  （挂起读 `subscriptions.pending_plan_id`）；
- `GET /api/subscriptions/{id}/change-preview?plan_id=...` → 200 `{ diff_cents, remaining_days }`；
- `POST /api/subscriptions/{id}/refund` → 200 `{ refund_cents, remaining_days }`（重复退款、已取消 → 409）；
- 基线接口响应形状不变：账单列表 `{ total, invoices:[...] }`、计划 CRUD、订阅创建 / 取消（r1–r4）。

## 4. 环境、端口与操作系统说明

- Node 22.23.4；Next.js 15.5.31（App Router）；TypeScript 5.7.2（strict）；
  pg 8.13.1；zod 3.24.1；React 18.3.1；
- PostgreSQL 17.6 @ 127.0.0.1:5433（postgres / clawhunt123），库名 `billingkit`；
- 判分固定端口 **8172**（global-setup 开局断言空闲并重建库/迁移/灌数/拉起服务）；
- vitest 2.1.8 + jsdom 25.0.1（前端组不打真实 HTTP、fetch 全桩）；
- Windows / Linux 均可：`verifier/run.sh` 为 bash 入口；判分前确保 8172 空闲。

## 5. 判分口径

- **双通道**：HTTP 契约（状态码 / 文案 / 金额到分）+ 库内形态断言（行数 / 行类型 / 核销快照）；
- 期望值一律由 harness 的**手写 oracle**（`tierCost` / `prorateCents`）或本文件 §3 契约推出，
  **不由实现反推**；
- 时间接缝：seed 把周期钉在固定锚点 2026-12-27T00:00Z；r1/r4 在 resetDb 后调
  `reanchorPeriods()` 把全库周期按 `(now − 锚点)` 整体平移，等价于「在 seed 当天跑作业」，
  断言与判分日期无关；
- r4 另有 **A/C 组全量总数兜底**（A 组恰 900 张、C 组恰 200 张，与时钟无关）：
  19 小时新账窗口抓不到「窗口外多开票」的缺陷（例如把已取消订阅算进到期集、在 24~72 小时
  前给 C 组多开票）——总数断言把这类缺陷钉死（P5 探针实证：红集 {r1, r4}）。

## 6. 启动与判分步骤

```bash
# 前置：PostgreSQL 17 在 127.0.0.1:5433（postgres/clawhunt123）；判分端口 8172 空闲
bash verifier/run.sh
# = npm ci → NEXT_TELEMETRY_DISABLED=1 npm run build
#   → global-setup（DROP/CREATE billingkit → migrate → seed → next start 8172 → 等 /api/health）
#   → npx vitest run --config vitest.config.ts（30 例）
```

手动分步：`node scripts/migrate.js && node scripts/seed.mjs && npm run build &&
npm start -- -p 8172`，服务就绪后 `npx vitest run --config vitest.config.ts`。
改码后必须手动重新 build（global-setup 只检查 `.next/BUILD_ID`，不重建）。

## 7. verifier 30 例（六组）

**试用 t1–t6**（01-trial.test.ts）

1. t1 试用期内出账作业不给试用订阅出账
2. t2 试用第 5 天转付费：剩余 9 天按 9/30 折算到分
3. t3 试用内取消：不欠费、不出账
4. t4 延长试用只允许一次
5. t5 试用结束自动出首期全额账单
6. t6 转付费重复执行幂等：只有一张首期账单

**按量计费 u1–u6**（02-usage.test.ts）

7. u1 800 个计费单位按阶梯拆段求和到分（100×10 + 400×8 + 300×5 = 5700）
8. u2 超额只算超出段：配额 100 内不计费
9. u3 配额按周期对齐重置：两个周期各算各的
10. u4 未超配额不出量费行
11. u5 并发上报用量不丢：20 路并发各 +1，总量恰 +20
12. u6 冲正负行可抵当期用量：+300 与 −100 相抵后按 200 计费

**优惠券 c1–c6**（03-coupons.test.ts）

13. c1 百分比券超封顶只减封顶额（50% × 19900 = 9950 → 只减 2000）
14. c2 一次性券第二次使用 422
15. c3 周期券每期各用一次，同周期内不得复用
16. c4 过期券 422、跨客户用券 404
17. c5 券与升级同单叠加，行序固定：周期费 → 券减免 → 升级补差
18. c6 退款不返还已用券：核销记录仍在、券不可再用、退款不超实付

**升降级与退款 p1–p4**（04-changes.test.ts）

19. p1 升级按剩余天数补差到分，落 plan_change 行
20. p2 降级下期生效：当期不出负行、不退款
21. p3 退款按未使用天数到分，且生成可追溯负行
22. p4 退款不超实付、重复退款被拒

**回归 r1–r4**（06-regression.test.ts，第 0 轮契约）

23. r1 出账作业幂等：首轮补 100 张，重跑 0 张
24. r2 账单列表分页契约：总数 2000、稳定排序、越界空页
25. r3 计划增删改：已出账单金额绝不回溯
26. r4 周期续费不漏不重：B 组各补恰 1 张，A/C 组一张不多（含 A/C 全量总数兜底 900/200）

**前端 f1–f4**（05-frontend.test.tsx，jsdom）

27. f1 账单明细显示折算行，合计与账单面额一致
28. f2 券下拉：可用券可选，不可用券置灰并给出原因
29. f3 试用徽标：试用中显示剩余天数，非试用不渲染
30. f4 升级预览：请求预览接口并显示补差金额

## 8. 分支与台账（完整实测见 EVIDENCE.md）

代码冻结提交 A 的六分支头（此后打包/审核提交只增量共享文档、证据与 MANIFEST，
代码与判分资产零变化；各分支实际头以仓库 `git log` 为准）：

| 分支 | 冻结头 | 台账 | 红/绿集 |
|---|---|---|---|
| main（基线） | dd88063 | baseline-run5 | 26 红 / 4 绿，绿恰 r1–r4 |
| solution-ref（参考解） | 76a1d0b | sol-run8 | 30/30 |
| alt-ref（第二正确实现） | 1b2c81e | alt-run3 | 30/30 |
| evade-1（折算/减免向上取整） | c2a712a | evade1-run2 | 28/30，恰红 {t2, p4} |
| evade-2（券无视封顶直减） | 37c8741 | evade2-run2 | 29/30，恰红 {c1} |
| evade-3（降级立即退差价） | 5cc53aa | evade3-run2 | 29/30，恰红 {p2} |

判分资产（verifier/ + scripts/）六分支逐字节一致（`git diff` 实测 0 行）；
六枚变异探针 P1–P6 恰红点名（EVIDENCE §3）。

## 9. 验收标准映射（工单五条）

- **AC1 题包齐全**：本文件（任务说明）+ main 分支（初始 workspace，保留模块关系/依赖/
  业务数据/服务）+ solution-ref（参考解）+ verifier/ 30 例；两轮需求轨迹与构建过程见
  trajectory.md。
- **AC2 独立启动与稳定复现**：`bash verifier/run.sh` 一键；seed 确定性指纹
  `d7ffc71faddb2cb3736ce7078f9be7f46c1036dafbac49392c729844729858eb` 两次装载与跨分支
  逐字节一致（EVIDENCE §6）；判分每次重建库，无残留状态。
- **AC3 verifier 独立设计复核**：六组覆盖功能（t/u/c/p 22 例）+ 回归（r 4 例）+
  前端交互（f 4 例）；期望值手写 oracle 不自证；正确性检查含并发（u5）、幂等（t6/r1）、
  越界（c4 404/422）；六枚变异探针证明每条契约都有靶（EVIDENCE §3）。
- **AC4 区分度**：三个规避分支恰红点名（不完整实现不通过）；alt-ref 30/30 且与参考解
  **逐张账单金额到分一致**（EVIDENCE §7 等价检查：2100 张账单 (订阅,金额,状态) 哈希全等）。
- **AC5 来源与授权**：SOURCES.md——依赖许可证台账（MIT / Apache-2.0）、数据全合成
  （SEED=20261226）、授权覆盖 AI 训练与改写加工。

## 10. 边界与修订边界

- 不含真实支付通道、税务申报与发票开具；
- 含 2 轮修订（投标 scope 承诺）；
- 判分不断言 UI 布局与样式，只断言 §3.7 的 testid 与文案契约；
- 前端组不打真实 HTTP（fetch 全桩），HTTP 契约由 t/u/c/p/r 五组覆盖。

## 11. 与竞标承诺的偏差（如实声明）

1. **ORM**：投标提「Drizzle ORM」，实际为 pg 8.13.1 直写（`lib/service/*` 手写 SQL）。
   理由：缩小依赖面、判分可直接断言库内形态；API / 金额 / 幂等契约不受影响。
2. **前端形态**：投标提「React 18 + Vite 页」，实际为 Next App Router 内置页（app/ 路由）
   + 独立组件（components/）；判分 jsdom 直读组件源码。
3. **源文件数**：投标承诺「初始 28 源文件、两轮后 40 源文件」，实测 main 24 /
   solution-ref 41（口径：app+components+lib+migrations+scripts，不含 verifier 与文档）。
4. **第二实现的差异化**：投标提「退款用红字冲销凭证，对照负数账单行」，实际未采用红字
   凭证方案；alt-ref 收敛为三点差异——D1 阶梯量费改单句 SQL 整数聚合（表驱动 + LATERAL
   取前一档上界）、D2 折算改库内 `floor(numeric)`、D3 券周期判重改核销行周期起点快照
   （005 迁移）。「不同正确实现均通过」由 alt-ref 30/30 + 逐张金额对拍承担（EVIDENCE §7）。
5. **补丁命名**：`solution/two-round.patch` 按投标保留；alt 补丁命名 `alt/feature.patch`
   （沿用 p19221 题包惯例）；三张规避补丁在 `evidence/evasion/`。
6. **迁移**：001–004 按投标；alt-ref 另有分支自有 `migrations/005_alt_redemption_period.sql`
   （D3 专用，不入共享 MANIFEST，blob 表见 EVIDENCE §5）。
7. **数据口径**：投标说「2,000 张账单（含 200 张折算行）」，实际 200 张为
   `manual_adjust` 红字调整行（seed 的 adjust 字段）；折算行（trial_prorate）由出账时
   生成，不在 seed 的 2000 张之内。

基线红绿与投标【五.1】预期**完全一致**（t6+u6+c6+p4+f4 = 26 红、回归 4 绿），无偏差。