#!/usr/bin/env bash
# 一键判分（TASK.md §6）：装依赖 → 构建 Next 站点 → global-setup 重建库/迁移/灌数/拉起服务 → 30 例。
# 前置：本机 PostgreSQL 17 在 127.0.0.1:5433（postgres/clawhunt123），判分端口 8172 空闲。
set -euo pipefail
cd "$(dirname "$0")/.."

npm ci --no-audit --no-fund
NEXT_TELEMETRY_DISABLED=1 npm run build

npx vitest run --config vitest.config.ts --reporter=basic