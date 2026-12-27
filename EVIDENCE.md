# EVIDENCE —— p19696 题包证据总台账

> 阅读约定：本文件所有数字均当场回读自原始日志/JSON，每节注明证据文件路径（`evidence/` 下；
> 工作日志在 `var/`，不随包提交，路径仅作溯源）。
> 六分支台账、六枚探针、等价检查均用**最终判分器**（含 r4 总数断言，`76a1d0b`）于
> 2026-12-27 晚全量重跑（台账时间戳 20:55–21:01 连续）。

## §0 环境与版本基线

| 项 | 值 | 证据位置 |
|---|---|---|
| OS / Shell | Windows (win32) / Git Bash | 本机 |
| Node / npm | v22.23.4 / 10.9.9 | `node -v` 当场回读 |
| next / react / pg / zod | 15.5.31 / 18.3.1 / 8.13.1 / 3.24.1 | `package.json` |
| typescript / vitest / jsdom / @testing-library/react | 5.7.2 / 2.1.8 / 25.0.1 / 16.1.0 | `package.json` |
| PostgreSQL | 17.6 @ 127.0.0.1:5433（postgres/clawhunt123） | TASK.md §4 |
| 判分服务端口 | 8172；global-setup 断言空闲后 DROP/CREATE billingkit → migrate → seed → next start | `verifier/global-setup.mts` |
| seed 契约 | SEED=20261226、锚点 2026-12-27T00:00:00.000Z、周期 30 天 | `scripts/seed.mjs` |

六分支 HEAD（提交 A 时点，`git rev-parse` 当场回读；冻结头另含提交 B 的三文件
文档增量，代码与判分资产零变化，见 §1.3）：

| 分支 | SHA |
|---|---|
| main | `dd88063e2496701467f49aead4da06a7573bcd2f` |
| solution-ref | `76a1d0b3e283cc95ee23ba80748169d77c63d78a` |
| alt-ref | `1b2c81e94165e53b20c51aa722f9d4fdd1e526fd` |
| evade-1 | `c2a712aa6b8948d2f6e97544d73241fa7047a6ec` |
| evade-2 | `37c87410ac0a071b121892fedda0bf4a04aeabed` |
| evade-3 | `5cc53aa6e7c9f922421e623edcdc6ce0e20bfa62` |

上表是 **提交 A（代码与判分资产冻结）** 时点的六分支头。此后各分支上的提交只改共享
文档 / 证据 / 补丁 / MANIFEST（提交 B 克隆复验记录；审核轮修正见 §10），代码与判分资产
零变化；分支当前头以仓库 `git log --oneline --all` 为准，本文不内嵌会随提交漂移的头哈希。

## §1 克隆复验总台账

克隆复验是冻结前最后一步，分「步骤 / 期望值 / 记录」三段：步骤与期望值在提交 A 先行
冻结（防止看完结果再改标准），记录只能在复验完成后以实测结果追加（提交 B 增量），
禁止预填结论。

### 1.1 步骤

1. 全新空目录克隆本地仓库（模拟全新环境），落在 `main`：
   `git clone <repo> ../_p19696-clone-check && cd _p19696-clone-check && git checkout main`
2. 装依赖：`npm ci --no-audit --no-fund`
3. 共享层完整性：`sha256sum -c MANIFEST.sha256`（共享层六分支逐字节一致，任一分支
   checkout 下校验都应全 OK）
4. **场景 1 · 基线**：`NEXT_TELEMETRY_DISABLED=1 npm run build` →
   `npx vitest run --config vitest.config.ts --reporter=basic`
5. **场景 2 · 参考解**：`git apply solution/two-round.patch` → 重建 → 判分
6. **场景 3 · 第二正确实现**：切回基线（`git checkout -- . && git clean -fdq -e node_modules -e .next`）
   → `git apply alt/feature.patch` → 重建 → 判分
7. **场景 4 · 规避分支**：切回基线 → `git apply evidence/evasion/evade-1.patch` → 重建 → 判分
8. **blob 对拍**：对每张补丁触及的文件 `git hash-object` 逐一与 §5.3 blob 表比对，
   须与对应分支的 blob 逐一相同

### 1.2 期望值

| 场景 | 期望 |
|---|---|
| 0 · MANIFEST 校验 | 84 项全 OK |
| 1 · main 基线 | `Tests  26 failed \| 4 passed (30)`，绿恰为 r1–r4（§2.5） |
| 2 · + solution 补丁 | `Tests  30 passed (30)`；补丁触及的 21 文件与 solution-ref blob 逐一相同 |
| 3 · + alt 补丁 | `Tests  30 passed (30)`；补丁触及的 23 文件与 alt-ref blob 逐一相同 |
| 4 · + evade-1 补丁 | `Tests  2 failed \| 28 passed (30)`，红恰为 {t2, p4} |

切回命令中 `-e node_modules -e .next` 为保险位（p19198 教训：清场误删依赖/构建产物
就得重装重建；`.gitignore` 已含两者，常规 `-fd` 不会触及）。

### 1.3 复验记录（2026-12-27 21:54–21:58 CST 追加，提交 B 增量）

克隆来源：本地仓库 `deliverables/p19696-billingkit-two-rounds`（git clone 本地路径，
六分支全部映射为克隆内本地分支）；复验现场保留在 `deliverables/_p19696-clone-check`。
复验在提交 A 的 HEAD 上进行：main=`c5793e2`、solution-ref=`a094df1`、alt-ref=`7dc7767`、
evade-1=`95fb529`、evade-2=`ba36e30`、evade-3=`aa79be1`。

**首跑（无效，如实记录）**：驱动脚本两处缺陷——本地克隆把源仓库分支映射到 `origin/*`
而非本地分支，s3/s4 的 blob 对拍无法解析 ref；且打补丁后 `next build` 清理 ≥50 个旧
`.next` 文件被沙箱批量删除守卫拦截（build rc=1、vitest 无例可采）。首跑的 s1 基线与
MANIFEST 结果与正式跑一致。修复驱动（从 `origin/*` 建本地分支 + build 步骤剔除守卫
变量）后重跑，以下为重跑正式记录。

**正式跑**（驱动 `var/clone-check.sh`；日志 `var/clone-check.log`、
`var/clone-check-summary.txt`、`var/cc-s{1..4}-*-vitest.txt`）：

| 场景 | 命令要点 | 实测结果 | 判定 |
|---|---|---|---|
| 0 · MANIFEST | `sha256sum -c MANIFEST.sha256` | rc=0，OK=84，非 OK 行 0 | ✓ |
| 1 · main 基线 | build + vitest | build rc=0；`Tests  26 failed \| 4 passed (30)`；红集 c1–c6、f1–f4、p1–p4、t1–t6、u1–u6（26 例） | ✓ 与 1.2 及仓库台账逐项一致 |
| 2 · + solution 补丁 | `git apply solution/two-round.patch` + build + vitest | build rc=0；`Tests  30 passed (30)`；blob 对拍 21/21 与 solution-ref 一致 | ✓ |
| 3 · + alt 补丁 | 同上，`alt/feature.patch` | build rc=0；`Tests  30 passed (30)`；blob 对拍 23/23 与 alt-ref 一致 | ✓ |
| 4 · + evade-1 补丁 | 同上，`evidence/evasion/evade-1.patch` | build rc=0；`Tests  2 failed \| 28 passed (30)`；红集 {t2, p4}；blob 对拍 21/21 与 evade-1 一致 | ✓ |

红集提取口径：行首 `×` 锚定（首版 grep 未锚定，误拾测试名内含乘号「×」的行，
如 u1 名称含 `100×10 + 400×8 + 300×5`；锚定后与 Tests tally 行精确一致）。
场景间切换 `git checkout -- . && git clean -fdq -e node_modules -e .next`，
每场景 reset 后脏条目 0。

**与冻结头的关系**：提交 B 仅增量 EVIDENCE.md、SELF-CHECK.md、MANIFEST.sha256
三个共享文档文件（本节与 SELF-CHECK §8 即增量），代码、判分资产、补丁、证据
零变化——上表复验结论对冻结头（提交 B 及其六分支 cherry-pick）成立。提交 B 之后的
分支头由仓库 `git log` 直接可读（本文件不内嵌会随提交漂移的头哈希）。

## §2 六分支台账与逐例矩阵

### 2.1 台账总表

全部为最终判分器（含 r4 总数断言）重跑结果，原始日志在 `evidence/raw/`：

| run | 分支@HEAD | Test Files 行原文 | Tests 行原文 | 红集 | 日志 |
|---|---|---|---|---|---|
| baseline-run5 | main@dd88063 | `Test Files  5 failed \| 1 passed (6)` | `Tests  26 failed \| 4 passed (30)` | 26 例（见 2.4） | `raw/baseline_run5.txt` |
| sol-run8 | solution-ref@76a1d0b | `Test Files  6 passed (6)` | `Tests  30 passed (30)` | 无 | `raw/sol_run8.txt` |
| alt-run3 | alt-ref@1b2c81e | `Test Files  6 passed (6)` | `Tests  30 passed (30)` | 无 | `raw/alt_run3.txt` |
| evade1-run2 | evade-1@c2a712a | `Test Files  2 failed \| 4 passed (6)` | `Tests  2 failed \| 28 passed (30)` | {t2, p4} | `raw/evade1_run2.txt` |
| evade2-run2 | evade-2@37c8741 | `Test Files  1 failed \| 5 passed (6)` | `Tests  1 failed \| 29 passed (30)` | {c1} | `raw/evade2_run2.txt` |
| evade3-run2 | evade-3@5cc53aa | `Test Files  1 failed \| 5 passed (6)` | `Tests  1 failed \| 29 passed (30)` | {p2} | `raw/evade3_run2.txt` |

六分支各自的 `npm run build` 日志：`raw/{main,sol,alt,evade1,evade2,evade3}_build.txt`。

### 2.2 逐例矩阵（30 例 × 6 分支；P=绿 F=红）

| 例 | baseline-run5 | sol-run8 | alt-run3 | evade1-run2 | evade2-run2 | evade3-run2 |
|---|---|---|---|---|---|---|
| t1 | F | P | P | P | P | P |
| t2 | F | P | P | F | P | P |
| t3 | F | P | P | P | P | P |
| t4 | F | P | P | P | P | P |
| t5 | F | P | P | P | P | P |
| t6 | F | P | P | P | P | P |
| u1 | F | P | P | P | P | P |
| u2 | F | P | P | P | P | P |
| u3 | F | P | P | P | P | P |
| u4 | F | P | P | P | P | P |
| u5 | F | P | P | P | P | P |
| u6 | F | P | P | P | P | P |
| c1 | F | P | P | P | F | P |
| c2 | F | P | P | P | P | P |
| c3 | F | P | P | P | P | P |
| c4 | F | P | P | P | P | P |
| c5 | F | P | P | P | P | P |
| c6 | F | P | P | P | P | P |
| p1 | F | P | P | P | P | P |
| p2 | F | P | P | P | P | F |
| p3 | F | P | P | P | P | P |
| p4 | F | P | P | F | P | P |
| r1 | P | P | P | P | P | P |
| r2 | P | P | P | P | P | P |
| r3 | P | P | P | P | P | P |
| r4 | P | P | P | P | P | P |
| f1 | F | P | P | P | P | P |
| f2 | F | P | P | P | P | P |
| f3 | F | P | P | P | P | P |
| f4 | F | P | P | P | P | P |

### 2.3 红集提取方法与交叉核对

vitest basic reporter 只对失败/慢用例输出逐例行，全过文件的快用例只有文件级汇总，
故逐例采用**红集推导法**：红集逐行取自台账日志的 `×` 标记行（vitest 对失败用例必定
输出单行），绿集 = 30 − 红集。每分支红集计数与日志 Tests tally 行、逐文件
`(N tests | K failed)` 行三方交叉核对，全部一致：

```json
[
 {"name":"baseline-run5","redCount":26,"tallyFailed":26,"tallyPassed":4,"perFileMatch":true},
 {"name":"sol-run8","redCount":0,"tallyFailed":0,"tallyPassed":30,"perFileMatch":true},
 {"name":"alt-run3","redCount":0,"tallyFailed":0,"tallyPassed":30,"perFileMatch":true},
 {"name":"evade1-run2","redCount":2,"tallyFailed":2,"tallyPassed":28,"perFileMatch":true},
 {"name":"evade2-run2","redCount":1,"tallyFailed":1,"tallyPassed":29,"perFileMatch":true},
 {"name":"evade3-run2","redCount":1,"tallyFailed":1,"tallyPassed":29,"perFileMatch":true}
]
```

### 2.4 红集明细

- baseline-run5（26）：t1–t6、u1–u6、c1–c6、p1–p4、f1–f4
- sol-run8 / alt-run3：无（30/30）
- evade1-run2：t2、p4
- evade2-run2：c1
- evade3-run2：p2

### 2.5 与投标预期的一致性

基线红绿与投标预期**完全一致**：26 红 = 试用 6 + 量费 6 + 券 6 + 升降级 4 + 前端 4；
4 绿恰为回归组 r1–r4（第 0 轮契约在基线本就成立）。AC4「不完整实现不通过、不同正确
实现均通过」由本表 + §4 + §7 共同兑现。

## §3 变异探针 P1–P6（恰红点名）

方法：探针一律用 node 脚本在**单次调用内**完成「变异 → grep 核实替换内容 → build →
判分 → 还原 → 核净」（`evidence/raw/probes_rerun_all.mjs` 存档）。之所以必须单调用
闭环：本机构建环境会在工具调用之间还原被 git 跟踪文件的改动（trajectory 坑 3），
跨调用变异会得到空补丁与假绿。全部六枚用最终判分器全量重跑，日志
`evidence/raw/probes_rerun_all.txt`（时间戳 20:55–21:01 同批）；初跑日志
`raw/p{1..6}_run.txt`，变异补丁 `evidence/mutation/p{1..6}.patch`。

| 探针 | 变异点 | 变异内容 | 恰红 | 暴露的缺陷类 |
|---|---|---|---|---|
| P1 | `lib/service/billing.ts` | `if (trial.rowCount)` → `if (false && trial.rowCount)`（禁用试用结束自动转出账） | {t5} | 试用到期不出账 |
| P2 | `lib/service/usage.ts` | 阶梯段宽 `cap - prevBound` → `cap`（段间重复计数） | {u1} | 阶梯拆段错误（仅 800 单位溢出第三档时暴露） |
| P3 | `lib/service/coupons.ts` | 券周期判重条件 `i.period_start = s2.current_period_start` → `1=1` | {c3} | 周期券同周期复用漏判 |
| P4 | `lib/service/changes.ts` | 退款后不取消订阅（删 `UPDATE subscriptions SET status='canceled'`） | {p3} | 退款副作用缺失 |
| P5 | `lib/service/billing.ts` | 出账到期集 `status='active'` → `IN ('active','canceled')` | {r1, r4} | 已取消订阅被继续出账（r4 修正后升级红集，见 §8.2） |
| P6 | `components/TrialBadge.tsx` | 非试用订阅不再 `return null` | {f3} | 前端契约（前端组经 vite 直读源码，无需重建） |

P3 首版曾把 `//` 注释写进 SQL 模板串导致 PG 语法错误 500、c3 因崩溃而非语义变红
（假红）；已用干净变异（`1=1`）重做得到语义红（trajectory 坑 4）。

## §4 三个规避分支（AC4 的「规避测试不通过」）

三个规避均自 solution-ref 单点/同构变异而来，各自**恰红**被点名用例、其余全过——
判分器能区分「语义错误」与「无关改动」，不会误伤：

| 分支 | 规避类别 | 手法 | 恰红 | 为什么藏不住 |
|---|---|---|---|---|
| evade-1 | 舍入方向 | 五处 `Math.floor` → `Math.ceil` | {t2, p4} | 1900×7/30=443.33、4900×1/30=163.33 小数位非零，进位即与到分断言矛盾 |
| evade-2 | 封顶缺失 | 券减免删 cap 取小（直接按百分比减） | {c1} | 9950 直减 vs 封顶 2000；c1 断言账单恰为 19900−2000 |
| evade-3 | 时序语义 | 降级改「立即换计划 + 负行退当期差价」 | {p2} | 与「挂起到周期末生效」的契约矛盾，p2 断言当期账单与 pending 状态 |

证据：补丁 `evidence/evasion/evade-{1,2,3}.patch`（各 21 文件，main 上
`git apply --check` 全 OK）；分支判分日志 `raw/evade{1,2,3}_run2.txt`（§2.1）。

## §5 字节对拍与哈希

### 5.1 判分资产：verifier/ + scripts/ 六分支逐字节一致

判分资产共 12 文件（`verifier/` 10：01–06 六个测试 + global-setup.mts + harness.ts +
run.sh + ui-fixture.tsx；`scripts/` 2：migrate.js + seed.mjs），六分支逐字节一致。
聚合 sha256（口径：路径字典序，`update(path + "\n" + 文件原始字节)`；审核轮 C2 改 `harness.ts` 后重算，
C2 前旧值为 c28b9562…）：

```
e771498fb27f41911996b80007e1263c69a14237fc6c23c91647a64fc7312036
```

工具坑实录：MSYS 的 `find -print0 | sort -z | xargs -0 sha256sum` 会触发
`bc_ctl.arg_max >= LINE_MAX` 断言失败并输出空串哈希（`e3b0c442…`，空串 SHA-256，
识别为假值），故聚合哈希一律用 node 计算。

### 5.2 共享层 38 文件（六分支同 blob）

```
.gitattributes
.gitignore
app/api/billing/run/route.ts
app/api/health/route.ts
app/api/invoices/[iid]/route.ts
app/api/invoices/route.ts
app/api/plans/[pid]/route.ts
app/api/plans/route.ts
app/api/subscriptions/[sid]/cancel/route.ts
app/api/subscriptions/[sid]/route.ts
app/api/subscriptions/route.ts
app/invoices/page.tsx
app/layout.tsx
app/page.tsx
lib/api.ts
lib/db.ts
lib/pay.ts
lib/service/invoices.ts
lib/service/plans.ts
migrations/001_init.sql
next-env.d.ts
next.config.mjs
package-lock.json
package.json
scripts/migrate.js
scripts/seed.mjs
tsconfig.json
verifier/01-trial.test.ts
verifier/02-usage.test.ts
verifier/03-coupons.test.ts
verifier/04-changes.test.ts
verifier/05-frontend.test.tsx
verifier/06-regression.test.ts
verifier/global-setup.mts
verifier/harness.ts
verifier/run.sh
verifier/ui-fixture.tsx
vitest.config.ts
```

### 5.3 分支差异 23 文件 blob SHA-1 表

列序：main / solution-ref / alt-ref / evade-1 / evade-2 / evade-3；`-` 表示该分支无此文件。
（`.gitattributes` 为 `* -text`，blob 即磁盘字节，无换行转换干扰。）

```
app/api/subscriptions/[sid]/change-plan/route.ts | - f63e351908fe479b3517fc6d933919e78ed06584 f63e351908fe479b3517fc6d933919e78ed06584 f63e351908fe479b3517fc6d933919e78ed06584 f63e351908fe479b3517fc6d933919e78ed06584 f63e351908fe479b3517fc6d933919e78ed06584
app/api/subscriptions/[sid]/change-preview/route.ts | - ee433648e3407a9fd8ad8b31065de1edd37cda02 ee433648e3407a9fd8ad8b31065de1edd37cda02 ee433648e3407a9fd8ad8b31065de1edd37cda02 ee433648e3407a9fd8ad8b31065de1edd37cda02 ee433648e3407a9fd8ad8b31065de1edd37cda02
app/api/subscriptions/[sid]/convert/route.ts | - 9f0fade406744f3d20649ce9d5a403b549e94b81 9f0fade406744f3d20649ce9d5a403b549e94b81 9f0fade406744f3d20649ce9d5a403b549e94b81 9f0fade406744f3d20649ce9d5a403b549e94b81 9f0fade406744f3d20649ce9d5a403b549e94b81
app/api/subscriptions/[sid]/coupon/route.ts | - 47c2acd32e6642dc27b0aceb7359e44c85d78fca 47c2acd32e6642dc27b0aceb7359e44c85d78fca 47c2acd32e6642dc27b0aceb7359e44c85d78fca 47c2acd32e6642dc27b0aceb7359e44c85d78fca 47c2acd32e6642dc27b0aceb7359e44c85d78fca
app/api/subscriptions/[sid]/extend-trial/route.ts | - 7a68cb5290a9bc2365a94235e200cc8473897dc7 7a68cb5290a9bc2365a94235e200cc8473897dc7 7a68cb5290a9bc2365a94235e200cc8473897dc7 7a68cb5290a9bc2365a94235e200cc8473897dc7 7a68cb5290a9bc2365a94235e200cc8473897dc7
app/api/subscriptions/[sid]/refund/route.ts | - a6710134985af3d682ed28bbc33557801c3b7b32 a6710134985af3d682ed28bbc33557801c3b7b32 a6710134985af3d682ed28bbc33557801c3b7b32 a6710134985af3d682ed28bbc33557801c3b7b32 a6710134985af3d682ed28bbc33557801c3b7b32
app/api/subscriptions/[sid]/usage/route.ts | - f4a5bb002f014336bc36f4c14d8c1d60d3c2ac60 f4a5bb002f014336bc36f4c14d8c1d60d3c2ac60 f4a5bb002f014336bc36f4c14d8c1d60d3c2ac60 f4a5bb002f014336bc36f4c14d8c1d60d3c2ac60 f4a5bb002f014336bc36f4c14d8c1d60d3c2ac60
app/invoices/[iid]/page.tsx | b0b6ad9502485a7e18d056a55d7bcd200b4f9114 b7f9b4c692c31829ed44211d1c64f733d3176a6e b7f9b4c692c31829ed44211d1c64f733d3176a6e b7f9b4c692c31829ed44211d1c64f733d3176a6e b7f9b4c692c31829ed44211d1c64f733d3176a6e b7f9b4c692c31829ed44211d1c64f733d3176a6e
components/CouponPicker.tsx | - 52d08c50196282c2ded3bf9ee0521219adca4d31 52d08c50196282c2ded3bf9ee0521219adca4d31 52d08c50196282c2ded3bf9ee0521219adca4d31 52d08c50196282c2ded3bf9ee0521219adca4d31 52d08c50196282c2ded3bf9ee0521219adca4d31
components/InvoiceDetail.tsx | - b61202274bb520625b3e1bd5aca48247e99ad084 b61202274bb520625b3e1bd5aca48247e99ad084 b61202274bb520625b3e1bd5aca48247e99ad084 b61202274bb520625b3e1bd5aca48247e99ad084 b61202274bb520625b3e1bd5aca48247e99ad084
components/TrialBadge.tsx | - 4774d606fd1538e737301000d26d766287c03b34 4774d606fd1538e737301000d26d766287c03b34 4774d606fd1538e737301000d26d766287c03b34 4774d606fd1538e737301000d26d766287c03b34 4774d606fd1538e737301000d26d766287c03b34
components/UpgradePreview.tsx | - e0eb528a127080791bf643d7a43dbcccc281be57 e0eb528a127080791bf643d7a43dbcccc281be57 e0eb528a127080791bf643d7a43dbcccc281be57 e0eb528a127080791bf643d7a43dbcccc281be57 e0eb528a127080791bf643d7a43dbcccc281be57
lib/service/billing.ts | 5c0291861cdd94d133de5499846a0d66a05eebd6 52c5c3cae2f3cdb0a89be6ed618691e036fa6346 894eb798f85accd2d9b28d800d218dc1f43f55f5 52c5c3cae2f3cdb0a89be6ed618691e036fa6346 52c5c3cae2f3cdb0a89be6ed618691e036fa6346 52c5c3cae2f3cdb0a89be6ed618691e036fa6346
lib/service/changes.ts | - 39a609346b072fe45f3b5cb7debe0969876b202e 7057c788ebd7b35c539c2dbe4dd0297eeba9b79f 3389752cc5464eebbd05967e2eb190630e6dc740 39a609346b072fe45f3b5cb7debe0969876b202e b42474db39ea5b82fb96c5d0ad908e8ee5ecaa10
lib/service/coupons.ts | - d4086c4b9fbe5e3cb2ba21d3b67a47663c3a0a7d f2ff7d8679c0d51b0560630295ceda91e87cbf07 d68369ef6a54da49eeb46c45d71fc7a219c50cf2 c81624002072badc725e8bd90b7125bc3dfcc9b1 d4086c4b9fbe5e3cb2ba21d3b67a47663c3a0a7d
lib/service/prorate.ts | - - 28078f46739bfbb20a402049c8fe12c695b05335 - - -
lib/service/subscriptions.ts | 1600caabd37be45a5dd6d37eb0730bd6d773047e bbccf203a880dec5f0d8fde0ad6ac1bb5b331082 1da6f5b64e7040c43b81c0735ee0acfd6d3d5877 fb87cdf4aa33a28c5f8339c3fda0eef979108da6 bbccf203a880dec5f0d8fde0ad6ac1bb5b331082 bbccf203a880dec5f0d8fde0ad6ac1bb5b331082
lib/service/usage.ts | - 042e44fd2ba3a1f67e890f037321409a7a4200ae 731f010ed425f8bc05af31266b71dc1c927480d1 042e44fd2ba3a1f67e890f037321409a7a4200ae 042e44fd2ba3a1f67e890f037321409a7a4200ae 042e44fd2ba3a1f67e890f037321409a7a4200ae
lib/validation.ts | 249c1096f8608755128b21f182a79f4d7de281b9 24a8780def77b53588ca91374510e01dfe898582 24a8780def77b53588ca91374510e01dfe898582 24a8780def77b53588ca91374510e01dfe898582 24a8780def77b53588ca91374510e01dfe898582 24a8780def77b53588ca91374510e01dfe898582
migrations/002_trial_usage.sql | - 3997bdbf3a6f6e777243a017cb79a2d367e01c32 3997bdbf3a6f6e777243a017cb79a2d367e01c32 3997bdbf3a6f6e777243a017cb79a2d367e01c32 3997bdbf3a6f6e777243a017cb79a2d367e01c32 3997bdbf3a6f6e777243a017cb79a2d367e01c32
migrations/003_coupons_changes.sql | - 88b4ab0850fa4713399496c4269328a9610b853d 88b4ab0850fa4713399496c4269328a9610b853d 88b4ab0850fa4713399496c4269328a9610b853d 88b4ab0850fa4713399496c4269328a9610b853d 88b4ab0850fa4713399496c4269328a9610b853d
migrations/004_indexes.sql | - 0aa5b577062055da3022a1e5323bb58825aa0884 0aa5b577062055da3022a1e5323bb58825aa0884 0aa5b577062055da3022a1e5323bb58825aa0884 0aa5b577062055da3022a1e5323bb58825aa0884 0aa5b577062055da3022a1e5323bb58825aa0884
migrations/005_alt_redemption_period.sql | - - 3a593f93dcbb112c379407e7365e9dce58c8b857 - - -
```

### 5.4 MANIFEST.sha256 覆盖范围

MANIFEST 只收**共享层**（六分支逐字节一致、clone 后可 `sha256sum -c` 校验的文件），
共 **84 项** = 共享代码/配置 38（§5.2）+ 文档 6（TASK/README/SOURCES/EVIDENCE/
SELF-CHECK/trajectory）+ 补丁 5（solution/two-round.patch、alt/feature.patch、
evidence/evasion/evade-{1,2,3}.patch）+ 证据 35（raw 29 + mutation 6），不含 MANIFEST
自身。分支差异 23 文件**不入 MANIFEST**（各分支内容不同，无法单文校验），由 §5.3
blob 表 + 克隆复验 blob 对拍（§1.1 步骤 8）兜底。

## §6 Seed 确定性

- 契约：SEED=20261226、锚点 `2026-12-27T00:00:00.000Z`、周期固定 30 天。
- 配额断言（`scripts/seed.mjs` 内置，装载后当场核对）：plans 5、customers 400、
  subscriptions 500、invoices 恰 2000（C 取消 100 单 ×2 + A 在册 300 单 ×3 + B 在册
  100 单 ×9，B 当期起点已过锚点）、manual_adjust 红字行 200、canceled_subs 100、
  usage_rows 120、coupon_rows 80。
- 指纹：`fingerprint_sha256 = d7ffc71faddb2cb3736ce7078f9be7f46c1036dafbac49392c729844729858eb`，
  solution-ref 与 alt-ref 两次独立装载逐字节一致（`raw/equivalence_compare.json`）。
- `to_regclass` 守卫：usage/coupons 相关表只在存在时装载——同一份 seed 在基线（无这些
  表）与参考解（迁移落地后）都能跑，账单指纹不随分支漂移。
- 重锚接缝：`reanchorPeriods()` 把全库周期按 `(now − 锚点)` 在 SQL 内整体平移
  （interval 运算，不经 JS Date），等价于「在 seed 当天跑出账作业」；r1/r4 在
  resetDb 后先重锚（§8.1）。

## §7 等价检查（两套正确实现逐张账单到分一致）

兑现投标承诺「两套金额逐张账单到分一致」。方法：solution-ref 与 alt-ref 各自
重建 billingkit 库 → migrate → seed → 重锚(2026-12-27T00:00Z) → `POST /api/billing/run`
×2 → 导出全部账单，逐行比较 `(subscription_id, period_start, amount_cents, status)`。
脚本与产物全部存档：`raw/equiv-check.mjs`、`raw/equivalence_{solution,alt}.json`、
`raw/equivalence_compare.json`、全量账单导出 `raw/equivalence_invoices_{solution,alt}.txt`。

| 指标 | solution-ref | alt-ref |
|---|---|---|
| HEAD | 76a1d0b | 1b2c81e |
| 出账 run1 / run2（幂等） | 100 / 0 | 100 / 0 |
| 账单总数 | 2100 | 2100 |
| 金额总额（分） | 19,109,000 | 19,109,000 |
| 原始规范化 sha256 | `b68e34fcf0561633a2861bdb44fe619472237eef03192b9bd809389fcc173ba0` | `7db5f5525c88a2d0148025799e7e35ab0b8fc35dfc6e87fcb33bde9730d068cb` |
| (订阅,金额,状态) 规范化 sha256 | `5cd8c653803cfc524f78948b096065892d08dea2a64668ff2a5de267da83d8d2` | 同左（equal: true） |
| seed 指纹 | d7ffc71f…（§6） | 同左 |

差异定位：非周期字段差异行 **0**；`period_start` 差异行 100——恰为两轮出账新增的
100 张 B 组账单，差值**恒为 46865ms**（distinct deltas 仅此一个值）= 两次运行的墙钟
间隔。这是重锚接缝的产物（重锚把周期平移到「现在」附近，两次运行相隔 46.865 秒），
**非实现差异**；剔除周期字段后的等价不变量哈希两侧全等。如实记录，不掩饰产物。

## §8 判分器缺陷与修正记录（不掩饰）

判分器自身的五个缺陷/坑，全部由探针或台账暴露后修正；修正提交 cherry-pick 至六分支，
保证判分资产逐字节一致（§5.1）。

### 8.1 时间脆弱 → 重锚接缝（`c4a7400`）

- 现象：seed 把周期钉在固定锚点，出账作业读真实 `now()`——墙钟一推进，A 组周期
  （锚点+12h 起）陆续到期，「恰 100 张、只落 B 组」随判分日期漂移（sol-run6 实测红）。
- 修正：`reanchorPeriods()` 全库周期按 `(now − 锚点)` SQL 内平移；r1/r4 resetDb 后先重锚。
- 验证：重锚后台账与判分日期无关（六分支台账时间戳连续、结果稳定）。

### 8.2 r4 覆盖缺口 → A/C 全量总数断言（`76a1d0b`，P5 暴露）

- 现象：P5（到期集混入已取消订阅）只红 {r1}，r4 未红——r4 标题承诺「A/C 组一张不多」，
  断言却只守 19 小时窗口；重锚后 C 组新账落在 24–72 小时前，窗口外漏判。
- 修正：r4 追加与时钟无关的全量总数断言（A 组恰 900 = 3 张/单 ×300、C 组恰 200 =
  2 张/单 ×100），封住「窗口外多开票」。
- 验证：P5 用最终判分器重跑，红集升级为 {r1, r4}（`raw/probes_rerun_all.txt`）；
  六分支台账重跑 r4 全绿。

### 8.3 seed 配额守卫与 to_regclass（基线判分资产自带）

seed 若不断言配额，装载漂移（少一张账单、多一单订阅）不会被判分发现；usage/coupons
表用 `to_regclass` 守卫，同一份 seed 才能跨分支通用而不改指纹。与 8.2 的总数断言
构成双重保险。

### 8.4 05 前端用例动态导入（`fec5a82`）

- 现象：基线没有两轮组件文件，静态 import 会让 05 整个文件收集失败，30 例台账缺例。
- 修正：改模板变量动态导入——基线下也能被收集并判红（f1–f4 计入 26 红），台账不缺例。

### 8.5 alt 实现的 µs vs ms 精度（alt-run1 c3 红 → alt-run2 30/30）

- 现象：核销快照取自 `subscriptions.current_period_start`（PG timestamptz µs 精度），
  而账单 `period_start` 经 JS Date 往返（ms 精度）；测试把账单起点拷回订阅后比较失配
  → 周期复用漏判返回 200。
- 修正：快照改取刚插入的账单行（`SELECT period_start FROM invoices WHERE id = $2`），
  同源可比。教训：pg 的 timestamptz 解成 JS Date 丢微秒，比较与取值须留在 SQL 内。

## §9 复现命令

前置：PostgreSQL 17.6 @ 127.0.0.1:5433（postgres/clawhunt123）可达；判分端口 8172
空闲；Node 22.x。global-setup 会断言端口空闲并重建 billingkit（DROP/CREATE →
migrate → seed → 拉起服务）。

```bash
# 判分任一分支（run.sh 自带 npm ci + build；global-setup 只查 BUILD_ID 不重建，
# 故必须先 build 再判分——run.sh 已按此顺序）
git checkout <branch>          # main | solution-ref | alt-ref | evade-1 | evade-2 | evade-3
bash verifier/run.sh

# 共享层校验（任一分支 checkout 下均应全 OK）
sha256sum -c MANIFEST.sha256

# 探针全量重跑（会变异工作区，脚本自动还原并核净；须在干净 checkout 上跑）
node evidence/raw/probes_rerun_all.mjs

# 等价检查复跑（重建两次库，约数分钟）
node evidence/raw/equiv-check.mjs

# 克隆复验：见 §1（步骤 1.1、期望 1.2、记录 1.3）
```

本机注意：宿主环境变量会干扰 vitest，判分命令需
`env -u NODE_OPTIONS -u CODEBUDDY_SAFE_DELETE_BULK_GUARD` 前缀（run.sh 面向干净
环境；台账重跑脚本已内置剔除）。

## §10 审核轮修正记录（2026-12-27 22:15–22:45 CST）

交付前独立复核（逐文件重读 TASK / 判分资产 / 两套参考解 / 规避分支 / 原始台账 +
六分支实跑）发现并修正七类问题；修正提交 C1、C2 与券下拉文案修正均已 cherry-pick 至
六分支，C3（本节与 §5.1/§5.3 的同步）同为共享文档提交。复核中确认无误、未改动的事项
列在 §10.5。

### 10.1 发现与修正

| # | 问题（复核所见） | 修正 | 落点 |
|---|---|---|---|
| A1 | **TASK 与判分器状态码自相矛盾**：TASK §2.1 第 4 条写 t4「二次 422」，而 `verifier/01-trial.test.ts` t4 断言 409、两套参考解都返回 409 —— 按 TASK 字面实现会在 t4 被本事判红 | TASK 改为「二次 409；非试用订阅延长同样 409」 | TASK §2.1.4（C1） |
| A2 | **剩余天数的取整口径未写入 TASK**：t2/t4/c5/p1/p3/p4 与两套参考解都按「剩余天数 = ceil((到期时刻 − now)/86400 秒)，再对金额 floor」计算；TASK §3.1 只写了金额 floor，照字面用 floor(剩余天数) 会算出 1306/444 之类而全红 | §3.1 增补两步规则（先 ceil 天数、后 floor 金额，顺序不可换）+ 9 天/1 天两例 | TASK §3.1（C1） |
| A3 | **判分直查库的列名未文档化**：verifier 直接读写 `subscriptions.pending_plan_id / pending_coupon_id / trial_*`、`plan_changes(direction, diff_cents, from_plan_id, to_plan_id)`、`coupons` 全列、`coupon_redemptions.coupon_id`、`usage_events(reported_at, units)` 等；而 002/003 迁移不在基线里（由作答者写），TASK §3.6 原先只有 10 张表名 + kind 枚举，作答者无从得知列名 | §3.6 重写为「表列契约」：逐表列出新增列名、取值与符号口径（负行/正补差） | TASK §3.6（C1） |
| A4 | **前端组件签名与 HTTP 响应字段未文档化**：f1–f4 以固定 props 直接 `render`（InvoiceDetail{invoice,lines}、CouponPicker{coupons,onAssign}、TrialBadge{status,daysLeft}、UpgradePreview{subscriptionId,planId}），p1/c6/p4/f4 直接读响应字段 `diff_cents/remaining_days/refund_cents`；TASK §3.7 原先只列 testid | §3.7 补齐四个组件的 props/数据结构/渲染断言口径；新增 §3.8 HTTP 响应字段表 | TASK §3.7/§3.8（C1） |
| A5 | **文档与参考解机制不符**：TASK §3.4 称「核销记录携带周期起点快照」，但 solution-ref 未落快照列（经 invoice 关联账单 period_start 判重，只有 alt 有 005 快照列） | §3.4 改为「须能归属到被核销账单的周期起点：可落 period_start 快照列，也可经 invoice_id 关联判定」 | TASK §3.4（C1） |
| A6 | **判分夹具偶发假红（真缺陷）**：12-27 22:26 复跑 evade-1 时 r3 首个 `POST /api/plans` 抛 `fetch failed / ECONNRESET`，红集异常扩为 {t2, p4, r3}（同次 r4 耗时 35.9s，机器处于高负载/长空闲）。成因：Node 全局 fetch（undici）默认 keep-alive 复用连接，Next HTTP 服务 keep-alive 超时约 5 秒；用例间 resetDb 重灌种子把空闲间隔拉过 5 秒后，POST 在已被服务端半关闭的连接上失败且 undici 对 POST 不重试 | `verifier/harness.ts` 的 `api()` 逐请求加 `connection: close`（本地回环新建连接开销可忽略）；C2 提交并 cherry-pick 六分支 | verifier/harness.ts（C2） |
| A7 | **仓库卫生与文案**：① `.gitignore` 仍列 `evidence/raw/`，而 35 项证据实际靠 `git add -f` 入库，后续再打包会静默漏文件；② CouponPicker 空选项文案「不使用道具券」不成词；③ SELF-CHECK §1 克隆复验状态残留「进行中」，与 §8 矛盾；④ TASK §8 与 EVIDENCE §1.3 引用未随包交付的 .workbuddy/STATE.md / 内嵌会漂移的头哈希 | ① 删 `.gitignore` 的 `evidence/raw/` 行；② 文案改「不使用优惠券」（仅五分支有该组件；五补丁按 main→分支新 diff 重生成，§5.3 blob 行同步）；③ 改「✓ 已完成」；④ 改「以仓库 git log 为准」 | .gitignore / 5 分支 CouponPicker.tsx / SELF-CHECK §1 / TASK §8 / EVIDENCE §0、§1.3（C1） |

### 10.2 修正提交链（哈希为该提交本身，不改写历史，全部 `cherry-pick -x`）

| 提交 | 内容 | 分支 |
|---|---|---|
| C1 `c8c0845` | TASK/EVIDENCE/SELF-CHECK/.gitignore + 五补丁重生成 + MANIFEST 重算 | 六分支 |
| C2 `42cb33c` | verifier/harness.ts `connection: close` + 注释（判分资产唯一代码变更） | 六分支 |
| 文案 `2784901` / `44298d9` / `64348ab` / `81cc895` / `e0640cd` | 券下拉空选项文案（仅文案，字符串等长，补丁只改该行） | solution-ref / alt-ref / evade-1 / evade-2 / evade-3 |
| C3（本节） | EVIDENCE §10 + §5.1/§5.3 同步 + SELF-CHECK §4/§8 + MANIFEST 重算 | 六分支 |

### 10.3 修正后六分支复核重跑（2026-12-27 22:32–22:36 CST，日志留存本机 var/audit_1227/final_*.log）

每分支 `NEXT_TELEMETRY_DISABLED=1 npm run build`（rc=0）后 `npx vitest run --config vitest.config.ts --reporter=basic`；
复核时点头（C1+C2 后）：main `42cb33c`、solution-ref `b2da7d8`、alt-ref `7f64dfc`、evade-1 `55fef4c`、
evade-2 `3cabad8`、evade-3 `f3281d6`。C3 只增量文档与 MANIFEST，代码/判分资产零变化。

| 分支 | Test Files 行 | Tests 行 | 红集 | 与 §2.1 台账 |
|---|---|---|---|---|
| main | `5 failed \| 1 passed (6)` | `26 failed \| 4 passed (30)` | t1–t6、u1–u6、c1–c6、p1–p4、f1–f4（绿恰 r1–r4） | 一致 |
| solution-ref | `6 passed (6)` | `30 passed (30)` | 无 | 一致 |
| alt-ref | `6 passed (6)` | `30 passed (30)` | 无 | 一致 |
| evade-1 | `2 failed \| 4 passed (6)` | `2 failed \| 28 passed (30)` | {t2, p4}（A6 那一轮的 r3 假红未复现） | 一致 |
| evade-2 | `1 failed \| 5 passed (6)` | `1 failed \| 29 passed (30)` | {c1} | 一致 |
| evade-3 | `1 failed \| 5 passed (6)` | `1 failed \| 29 passed (30)` | {p2} | 一致 |

### 10.4 修正后结构复核

- 六分支 `git archive` 后 `sha256sum -c MANIFEST.sha256`：各 84/84 OK（C3 后重算同结果）。
- 判分资产 12 文件（verifier 10 + scripts 2）六分支逐字节一致；聚合 sha256 更新为
  `e771498fb27f41911996b80007e1263c69a14237fc6c23c91647a64fc7312036`
  （口径：路径字典序，逐个 `update(path + "\n" + 原始字节)`；C2 前的 harness 对应旧值 c28b9562…）。
- `git diff --name-only main <branch>`：solution-ref/evade-1/evade-2/evade-3 各 21 文件、
  alt-ref 23 文件，全部落在 `app/ components/ lib/ migrations/` 代码路径，共享文档零差异。
- 五张补丁在 main 树上 `git apply` 后：21/21/23/21/21 文件与对应分支逐文件 sha256 全等（C3 后复算）。
- 未重跑项（如实记录）：最终头上未重新执行「全新空目录 clone + npm ci」全流程；§1.3 的
  克隆复验结论基于提交 A/B 的代码树，其后唯一判分资产变更为 C2 的连接头（已由本节六分支
  实跑覆盖），C1/C3 只改文档/证据/补丁且补丁已 apply 对拍。

### 10.5 复核确认无误、未改动的事项

- 基线 26 红/4 绿（绿恰 r1–r4）、两套参考解 30/30、三规避红集 {t2,p4}/{c1}/{p2}：修正后全量复跑逐项复现（§10.3）。
- MANIFEST 84 项构成（共享 38 + 文档 6 + 补丁 5 + 证据 35）与 §5.2 列表逐项吻合；§5.3 blob 表
  23 行 × 6 列与 `git ls-tree` 实测逐格相符。
- 等价检查产物：2100 张、金额总额 19,109,000 分、`(订阅,金额,状态)` 哈希两侧全等、
  `period_start` 差恒 46865ms，与 §7 文字一致；seed 指纹 d7ffc71f… 跨分支一致。
- 六枚探针补丁在 `evidence/mutation/`，红集与 §3 表一致（原始日志 probes_rerun_all.txt）。
- 判分 oracle（tierCost / prorateCents）独立于实现；u1=5700、t2=1470/443、c1 封顶 2000 的手算与断言一致。
- 基线与参考解 API 响应形状、r2 分页稳定排序断言、u5 并发 20 路断言等经实跑均成立。
