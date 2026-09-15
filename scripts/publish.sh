#!/usr/bin/env bash
# 按依赖顺序发布四个包到 npm。
#
#   npm login                      # 先登录;scope @kedge-agentic 要归你的账号或组织
#   OTP=123456 scripts/publish.sh  # 账号开了 2FA 时带一次性口令;没开就不用 OTP
#
# 顺序:core → skills → mcp → dsh。前三个在 npm workspace 里;dsh 是 pnpm 孤岛,
# 它对 core 与 skills 的 link: 依赖要在前两个发出去之后才能换成版本范围。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
otp=(); [ -n "${OTP:-}" ] && otp=(--otp "$OTP")
V="$(node -p "require('./packages/libs-core/resourcify/package.json').version")"

echo "== 构建与测试(npm workspace)"
npm run build
npm test
echo "== 发布 @kedge-agentic/resourcify@$V"
npm publish -w @kedge-agentic/resourcify --access public "${otp[@]}"
echo "== 发布 @kedge-agentic/resourcify-skills"
npm publish -w @kedge-agentic/resourcify-skills --access public "${otp[@]}"
echo "== 发布 @kedge-agentic/resourcify-mcp"
npm publish -w @kedge-agentic/resourcify-mcp --access public "${otp[@]}"

echo "== dsh bundle:link: → ^$V,重装、测试、构建"
cd packages/dsh/dsh-resourcify
node - "$V" <<'JS'
const fs = require('node:fs');
const v = process.argv[2];
const p = 'package.json';
const d = JSON.parse(fs.readFileSync(p, 'utf8'));
d.dependencies['@kedge-agentic/resourcify'] = `^${v}`;
d.dependencies['@kedge-agentic/resourcify-skills'] = `^${v}`;
fs.writeFileSync(p, `${JSON.stringify(d, null, 2)}\n`);
JS
pnpm install --no-frozen-lockfile
pnpm test
pnpm build
echo "== 发布 @kedge-agentic/dsh-resourcify"
npm publish --access public "${otp[@]}"
cd "$ROOT"
echo
echo "四个包已发布。dsh 包的 package.json 与 pnpm-lock.yaml 已改为版本范围,记得提交:"
echo "  git add packages/dsh/dsh-resourcify && git commit -m 'dsh bundle 改为依赖已发布的核心包与 skills 包'"
