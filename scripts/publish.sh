#!/usr/bin/env bash
# 按依赖顺序发布全部包到 npm。
#
#   npm login                      # 先登录；scope @kedge-agentic 需要归属于当前账号或组织
#   OTP=123456 scripts/publish.sh  # 账号启用 2FA 时传入一次性口令；未启用时不需要 OTP
#
# 顺序为 core、插件包（facts、proposals、gateway）、skills、mcp、dsh。除 dsh 外都位于 npm workspace 中；
# dsh 使用 pnpm 单独安装，它的 link: 依赖需要在被依赖的包发布之后才能改为版本范围。
# pnpm 固定为 8：锁文件是 v6 格式，pnpm 9 会把它整体重写。经 corepack 调用，不要求全局安装。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
otp=(); [ -n "${OTP:-}" ] && otp=(--otp "$OTP")
PNPM=(corepack pnpm@8.15.9)
V="$(node -p "require('./packages/libs-core/resourcify/package.json').version")"

echo "== 构建与全套检查"
npm run build
npm test
npm run test:dsh
# 这两项各自抓到过真实回归，而单元测试当时全绿，因此它们属于发布门槛而不是可选项。
# 注意不要接管道：管道的退出码取自最后一个命令，会掩盖脚本本身的失败。
node scripts/review-check.mjs
node scripts/check-links.mjs
echo "== 发布 @kedge-agentic/resourcify@$V"
npm publish -w @kedge-agentic/resourcify --access public ${otp[@]+"${otp[@]}"}
for P in resourcify-facts resourcify-findability resourcify-proposals resourcify-gateway; do
  echo "== 发布 @kedge-agentic/$P"
  npm publish -w "@kedge-agentic/$P" --access public ${otp[@]+"${otp[@]}"}
done
echo "== 发布 @kedge-agentic/resourcify-skills"
npm publish -w @kedge-agentic/resourcify-skills --access public ${otp[@]+"${otp[@]}"}
echo "== 发布 @kedge-agentic/resourcify-mcp"
npm publish -w @kedge-agentic/resourcify-mcp --access public ${otp[@]+"${otp[@]}"}

echo "== dsh bundle：link: 依赖改为 ^$V，重新安装、测试、构建"
cd packages/dsh/dsh-resourcify
node - "$V" <<'JS'
const fs = require('node:fs');
const v = process.argv[2];
const p = 'package.json';
const d = JSON.parse(fs.readFileSync(p, 'utf8'));
d.dependencies['@kedge-agentic/resourcify'] = `^${v}`;
d.dependencies['@kedge-agentic/resourcify-skills'] = `^${v}`;
d.dependencies['@kedge-agentic/resourcify-facts'] = `^${v}`;
d.dependencies['@kedge-agentic/resourcify-findability'] = `^${v}`;
d.dependencies['@kedge-agentic/resourcify-proposals'] = `^${v}`;
fs.writeFileSync(p, `${JSON.stringify(d, null, 2)}\n`);
JS
"${PNPM[@]}" install --no-frozen-lockfile
"${PNPM[@]}" test
"${PNPM[@]}" build
echo "== 发布 @kedge-agentic/dsh-resourcify"
npm publish --access public ${otp[@]+"${otp[@]}"}
cd "$ROOT"
echo
echo "全部包已发布。dsh 包的 package.json 与 pnpm-lock.yaml 已改为版本范围，需要提交："
echo "  git add packages/dsh/dsh-resourcify && git commit -m 'dsh bundle 改为依赖已发布的包'"
echo
echo "发布之后还要做的两件："
echo "  1. 在 CHANGELOG.md 中确认本次发布的条目与实际内容一致"
echo "  2. 给仓库打 v$V 标签：git tag v$V && git push --tags"
