# billingkit —— SaaS 订阅计费两轮变更题包（p19696）

工单 #10683「B5 需求变更·Next.js 全栈·困难」的交付题包：初始工程（第 0 轮基线）+
参考解 + 第二正确实现 + 三个规避分支 + 30 例 verifier + 六枚变异探针证据。

## 分支

| 分支 | 角色 | 台账结果 |
|---|---|---|
| `main` | 第 0 轮基线（初始 workspace，HEAD） | 26 红 / 4 绿，绿恰 r1–r4 |
| `solution-ref` | 参考解（两轮变更完整实现） | 30/30 |
| `alt-ref` | 第二正确实现（机制与参考解刻意不重叠） | 30/30，且与参考解逐张账单金额到分一致 |
| `evade-1` | 规避：折算/减免改向上取整 | 恰红 {t2, p4} |
| `evade-2` | 规避：券减免无视 cap_cents 封顶 | 恰红 {c1} |
| `evade-3` | 规避：降级立即生效并退当期差价 | 恰红 {p2} |

判分资产（`verifier/` + `scripts/`）六分支逐字节一致。补丁：`solution/two-round.patch`
（main→solution-ref）、`alt/feature.patch`（main→alt-ref）、`evidence/evasion/evade-{1,2,3}.patch`
（main→各规避分支），均可在 main 上 `git apply --check`。

## 快速开始

```bash
# 前置：PostgreSQL 17 在 127.0.0.1:5433（postgres/clawhunt123）；判分端口 8172 空闲
bash verifier/run.sh
# 或分步：node scripts/migrate.js && node scripts/seed.mjs
#         NEXT_TELEMETRY_DISABLED=1 npm run build
#         npm start -- -p 8172   （另一终端）npx vitest run --config vitest.config.ts
```

改码后必须手动 `npm run build`：global-setup 只检查 `.next/BUILD_ID`，不重建。

## 文档地图

- `TASK.md` —— 题面、两轮变更需求、既有契约、30 例清单、验收映射、偏差声明（权威来源）
- `EVIDENCE.md` —— 六分支台账、逐例矩阵、变异探针、等价检查、字节对拍、seed 确定性
- `SELF-CHECK.md` —— 交付前自查（AC 映射、测试拦截力、自述数字核对）
- `SOURCES.md` —— 来源、依赖许可证、授权声明
- `trajectory.md` —— 构建轨迹与踩坑实录
- `evidence/raw/` —— 原始判分日志与导出（tracked）
- `evidence/mutation/` —— 六枚变异探针的 patch 与日志（tracked）

## 合规

- 公开仓库（public），六分支；数据全合成（SEED=20261226），无真实生产数据、无有效凭证、
  无个人隐私；依赖许可证见 SOURCES.md；授权覆盖 AI 模型训练与评测并允许改写加工。