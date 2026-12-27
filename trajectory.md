# trajectory —— 构建轨迹与踩坑实录（p19696 billingkit）

## 两轮需求的落地映射

投标承诺「trajectory（2 轮：每轮需求原文、改动点与回归清单）」——需求原文与逐轮回归
清单在 TASK.md §2（题面主体），本节记录两轮如何落成工程工件：

- **第一轮（试用 + 阶梯按量）**→ `migrations/002_trial_usage.sql`（trial 三列 + 状态机
  + usage_events/usage_tiers + 行类型扩 trial_prorate/usage_fee）+ convert/extend-trial/
  usage 三条路由 + t1–t6/u1–u6 用例 + TrialBadge 组件；回归清单 r1–r4。
- **第二轮（券 + 升降级退款）**→ `migrations/003_coupons_changes.sql` + `004_indexes.sql`
  （coupons/coupon_redemptions/plan_changes + 行类型扩 coupon_discount/plan_change/refund）
  + coupon/change-plan/change-preview/refund 四条路由 + c1–c6/p1–p4 用例 +
  CouponPicker/InvoiceDetail/UpgradePreview 组件；回归清单 r1–r4 与 t/u 全绿。

## 轮 1 · 基线现场与判分资产定稿（12-26）

- 骨架 main=`09ca2b3`（32 tracked）：第 0 轮基线（计划/订阅/周期出账/账单分页）
  + migrate/seed + 三页面 + 9 条 API。
- seed 契约：SEED=20261226、锚点 2026-12-27T00:00Z、周期固定 30 天；账单恰 2000
  （C 取消 100×2、A 在册 300×3、B 在册 100×9 且当期起点已过锚点）、200 张
  manual_adjust 红字行；usage/coupons 用 `to_regclass` 守卫——参考解迁移落地后同一份
  seed 自动装载，账单指纹不随分支漂移。
- 判分资产：verifier 六文件 30 例 + harness/global-setup/run.sh（`0443984`）；
  05 前端用例改模板变量动态导入（`fec5a82`）——基线没有组件也能被收集判红，
  30 例台账不缺例。
- **坑 1 · 时间脆弱**：seed 把周期钉在固定锚点，而出账作业读真实 `now()`——墙钟一
  推进，A 组周期（锚点+12h 起）陆续到期，「恰 100 张、只落 B 组」随判分日期漂移
  （sol-run6 实测红）。修复：`reanchorPeriods()` 把全库周期按 `(now − 锚点)` 整体平移
  （SQL 内 interval 运算，不经 JS Date），等价于「在 seed 当天跑作业」（`c4a7400`）；
  r1/r4 在 resetDb 后先重锚。此后台账与判分日期无关。

## 轮 2 · 两套正确实现与三个规避（12-26/27）

- **solution-ref**（`bc607d7`，sol-run7 30/30）：五步实现——试用折算与自动转出账、
  阶梯量费按上一格周期、券封顶与一次性核销、升级补差/降级挂起/退款负行、前端契约。
- **坑 2 · µs vs ms 精度**：alt-run1 c3 红（29/30）。核销快照取自
  `subscriptions.current_period_start`（PG µs 精度），而账单 `period_start` 经 JS Date
  往返（ms 精度）；测试把账单起点拷回订阅后比较失配 → 周期复用漏判返回 200。
  修复：快照改取刚插入的账单行（`SELECT period_start FROM invoices WHERE id = $2`），
  同源可比 → alt-run2 30/30。教训：pg 的 timestamptz 解成 JS Date 丢微秒，
  比较与取值须留在 SQL 内完成。
- **alt-ref**（`adff603`）三个差异化要点（机制与参考解刻意不重叠）：
  D1 阶梯量费改单句 SQL 整数聚合（usage_tiers 表驱动 + LATERAL 取前一档上界 + clamp
  分段）；D2 折算改库内 `floor(numeric)`（新文件 `lib/service/prorate.ts`，convert/
  changePlan/previewChange/refund 四处复用）；D3 券周期判重改核销行周期起点快照
  （`005_alt_redemption_period.sql` 迁移）。
- **三个规避**（自 solution-ref 单点变异）：evade-1 五处 `Math.floor`→`Math.ceil`
  → 恰红 {t2, p4}（1900×7/30=443.33 与 4900×1/30=163.33 小数位非零，进位即露馅）；
  evade-2 券减免删 cap 取小 → 恰红 {c1}（9950 直减 vs 封顶 2000）；
  evade-3 降级改「立即换计划 + 负行退当期差价」→ 恰红 {p2}。

## 轮 3 · 探针、r4 修正与打包（12-27）

- 探针 P1–P4 恰红点名：P1 禁用试用自动转 → {t5}；P2 阶梯段重复计数
  （`cap − prevBound` 改 `cap`）→ {u1}（仅 800 溢出第三档时暴露）；P3 券周期判重
  失效 → {c3}（语义红）；P4 退款不取消订阅 → {p3}。
- **坑 3 · 跨调用文件还原**：被跟踪文件的改动会在工具调用之间被某种基于 git 的机制
  还原（P1 探针两次空跑：p1.patch 为空、30/30 假绿），未跟踪 var/ 文件幸存。
  规避：文件变异一律用 node 脚本在**单次调用内**完成「变异 → grep 核实 → build →
  判分 → 还原」全流程（P1–P6 均此法）。
- **坑 4 · P3 假红**：`//` 注释写进了 SQL 模板字符串 → PG 语法错误 → 500，c3 因崩溃
  而非语义变红。教训：注释不进 SQL 串；干净变异（`1=1`）重做才得到语义红。
- **P5 暴露 r4 覆盖缺口（本轮核心修正）**：出账到期条件把已取消订阅也算进去 →
  只红 {r1}，r4 未红。根因：重锚后 C 组新账落在 24–72 小时前，超出 r4 的 19 小时
  窗口——r4 标题承诺「A/C 组一张不多」，断言却守不住。修复：r4 追加 A/C 组**全量
  总数断言**（A 恰 900、C 恰 200，与时钟无关；`76a1d0b` cherry-pick 至六分支，
  判分资产保持逐字节一致）→ P5 重跑红集升级为 **{r1, r4}**。
- P6（TrialBadge 非试用不返回 null）→ 恰红 {f3}（前端组经 vite 直读源码，无需重建）。
- **坑 5 · grep 标记断链**：P5 首次重跑时核实用的标记 `PROBE-P5` 只在变异脚本注释里、
  替换串不含 → `grep -c` 返回 0 中断链条。教训：核实要 grep 实际替换内容。
- **台账全量重跑（最终判分器，含 r4 总数断言）**：baseline-run5 26 红/4 绿（绿恰
  r1–r4）｜sol-run8 30/30｜alt-run3 30/30｜evade1-run2 {t2, p4}｜evade2-run2 {c1}｜
  evade3-run2 {p2}——与六分支红绿逐一吻合；六枚探针同判分器全量重跑，结果与
  EVIDENCE §3 一致。
- **等价检查**（兑现投标「两套金额逐张账单到分一致」）：solution-ref 与 alt-ref 各自
  重建库 → seed → 重锚 → 两次出账 → 导出全部 2100 张账单。(订阅, 金额, 状态) 规范化
  哈希全等（`5cd8c653…3d8d2`）；唯一差异是 100 张新账的 `period_start`，差值恒为
  46865ms（= 两次运行的墙钟间隔，重锚接缝的产物，非实现差异）；seed 指纹跨分支一致。
- 五张补丁 main `git apply --check` 全 OK；MANIFEST 共享层；全新空目录克隆复验
  结果见 EVIDENCE §1。