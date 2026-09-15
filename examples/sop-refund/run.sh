#!/usr/bin/env bash
# 客服退款 SOP —— 六个 skill 走一遍，端到端。
#
#   examples/sop-refund/run.sh
#
# 语料是这个目录里的两份 markdown，不依赖任何外部资产，所以在干净 clone 上也能跑。
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
REG="${1:-$HERE/registry}"
r() { node "$ROOT/packages/libs-core/resourcify/dist/cli/main.js" --registry "$REG" "$@"; }
h() { printf '\n\033[1m── %s\033[0m\n' "$*"; }

rm -rf "$REG"; mkdir -p "$REG"
cp "$HERE/kinds.json" "$HERE/coverage.json" "$REG/"

h "① model-scenarios —— 产物是 scenarios.md 与 coverage.json，人写的，不是命令"
sed -n '1,12p' "$HERE/scenarios.md"

h "② add-kind —— 定稿前实跑一遍撞键与分隔符统计"
node "$HERE/extract.mjs" "$HERE/材料/退款操作规程-2024.md" src_PROBE step > "$REG/probe.json"
r keystat --kind sop-step --sample "$REG/probe.json" --candidate-sep '/' --candidate-sep '·' --candidate-sep '|'
r validate --kind sop-step --fixtures "$ROOT/packages/libs-core/resourcify/fixtures/sop-step" | tail -2

h "③ ingest（2024 版）—— 登记原件 → 跑判据 → 对账 → 验收 → 写盘"
r source add --kind source --locator "$HERE/材料/退款操作规程-2024.md" \
  --segment 客服规 --segment '客服规〔2024〕7号' \
  --title '跨境订单退款操作规程' --doc-number '客服规〔2024〕7号' \
  --from 2024-03-01 --basis printed --media-type text/markdown
S24=$(node --input-type=module -e "
import {openRegistry} from '$ROOT/packages/libs-core/resourcify/dist/index.js';
const r=await openRegistry('$REG');const e=r.entries.find(x=>x.kind==='source'&&x.key.includes('2024'));console.log(e.id)")
for L in stage step; do
  K=$([ $L = stage ] && echo sop-stage || echo sop-step)
  node "$HERE/extract.mjs" "$HERE/材料/退款操作规程-2024.md" "$S24" $L > "$REG/cand-$L.json"
  r ingest    --kind $K --from "$REG/cand-$L.json" --source "$S24" --extractor-version sop-md/1
  r reconcile --kind $K
  r validate  --kind $K | head -3
  r commit    --kind $K | head -1
  r index build --kind $K
done

h "⑤ explore —— ls 定范围 → grep → cut -f1 顺回 id"
ls "$REG/sop-step/index/跨境退款/"
grep -i '审批' "$REG/sop-step/index/跨境退款/审批.tsv" | cut -f1,2

h "③ 再跑一次（2026 版）—— 流程重组：受理→初审，少了一步，金额门槛改了"
# --supersedes 走的是**印刷线索**：2026 版正文里写着废止 2024 版的文号。
# §6.5：这一条直接建边，不进队列 —— 进队列的是「没提旧文件但讲同一段流程」那种推断。
r source add --kind source --locator "$HERE/材料/退款操作规程-2026.md" \
  --segment 客服规 --segment '客服规〔2026〕3号' \
  --title '跨境订单逆向交易差错处理规程' --doc-number '客服规〔2026〕3号' \
  --from 2026-05-01 --basis printed --media-type text/markdown \
  --supersedes '客服规〔2024〕7号' \
  --supersedes-text '本规程施行之日起废止《跨境订单退款操作规程》（客服规〔2024〕7号）。'
S26=$(node --input-type=module -e "
import {openRegistry} from '$ROOT/packages/libs-core/resourcify/dist/index.js';
const r=await openRegistry('$REG');const e=r.entries.find(x=>x.kind==='source'&&x.key.includes('2026'));console.log(e.id)")
for L in stage step; do
  K=$([ $L = stage ] && echo sop-stage || echo sop-step)
  node "$HERE/extract.mjs" "$HERE/材料/退款操作规程-2026.md" "$S26" $L > "$REG/cand-$L.json"
  r ingest --kind $K --from "$REG/cand-$L.json" --source "$S26" --extractor-version sop-md/1
  set +e; r reconcile --kind $K; echo "  退出码 $?"; set -e
done

h "④ reconcile —— 逐条呈现，不替人决定"
r reconcile --pending --kind sop-stage | sed -n '1,26p'

h "④ 裁定 —— 阶段级建边（跨层级重组，逐条对不上），步子项按继承拿答案"
OLD_STG=$(node --input-type=module -e "
import {openRegistry} from '$ROOT/packages/libs-core/resourcify/dist/index.js';
const r=await openRegistry('$REG');console.log(r.entries.find(e=>e.key==='跨境退款/受理').id)")
# 新条目的 id 从 _staging/*.minted.json 拿 —— 对账在配不上时也铸 id，而那批 id
# **已经印在待裁定队列里给人看过了**，所以它必须落盘、下一轮必须带回来。
NEW_STG=$(node --input-type=module -e "
import {FsStore} from '$ROOT/packages/libs-core/resourcify/dist/index.js';
console.log((await new FsStore('$REG').minted('sop-stage').read())['跨境退款/初审'])")
cat > "$REG/裁定-阶段.json" <<J
{ "kind": "sop-stage", "by": "客服内容负责人",
  "decisions": [
    { "key": "跨境退款/受理", "action": "supersededBy", "target": "$NEW_STG",
      "provenance": "human",
      "basis": "2026 版把「受理」改名「初审」并把登记差错单那一步并进了业务系统；逐条对不上，在阶段这一层建边" }
  ] }
J
r reconcile --apply "$REG/裁定-阶段.json"
r reconcile --kind sop-stage && r validate --kind sop-stage | head -2 && r commit --kind sop-stage | head -1 && r index build --kind sop-stage

h "④ 步这一层：3 条配不上。前两条按继承处理（阶段已建边），第三条是真的没了"
r reconcile --pending --kind sop-step | grep -E '^\[|旧批有|新版同范围|　　|^\s+跨境退款' | head -14
cat > "$REG/裁定-步.json" <<J
{ "kind": "sop-step", "by": "客服内容负责人",
  "decisions": [
    { "key": "跨境退款/受理/01", "action": "skip" },
    { "key": "跨境退款/受理/02", "action": "skip" },
    { "key": "跨境退款/受理/03", "action": "retire",
      "reason": "登记差错单改由业务系统自动生成，新规程里没有对应的一步 —— 废止无替代" }
  ] }
J
r reconcile --apply "$REG/裁定-步.json"

h "两条 skip 的还挡着 —— commit 必须拒绝：对账正挡着的时候不许写盘"
set +e; r reconcile --kind sop-step >/dev/null 2>&1; r commit --kind sop-step; echo "  退出码 $?"; set -e

h "把剩下两条也裁了（阶段已建边，子项按继承拿答案，所以这两条 retire）"
cat > "$REG/裁定-步2.json" <<J
{ "kind": "sop-step", "by": "客服内容负责人",
  "decisions": [
    { "key": "跨境退款/受理/01", "action": "retire",
      "reason": "所属阶段「受理」已整体被「初审」取代，子项按继承拿答案，不逐条建边" },
    { "key": "跨境退款/受理/02", "action": "retire",
      "reason": "同上" }
  ] }
J
r reconcile --apply "$REG/裁定-步2.json"
r reconcile --kind sop-step && r validate --kind sop-step | head -2
r commit --kind sop-step | head -1; r index build --kind sop-step

h "⑤ explore · I4 —— 读一条旧的，现行状态在同一个返回里"
r get "$OLD_STG" || true

h "⑤ explore · S4 —— 要一串内容不要自己拼"
NEW_STG2=$(node --input-type=module -e "
import {openRegistry} from '$ROOT/packages/libs-core/resourcify/dist/index.js';
const r=await openRegistry('$REG');console.log(r.entries.find(e=>e.key==='跨境退款/初审').id)")
r view "$NEW_STG2" --as-of 2026-09-15 | node -e "
let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const v=JSON.parse(s);
console.log('容器', v.container.entry.key, '· as-of', v.asOf);
for (const i of v.items) console.log('  ', i.entry.key, '「'+i.entry.title+'」', i.replaces?'(替代了 '+i.replaces+')':'');
for (const x of v.removed) console.log('   [移除]', x.key, '——', x.reason);})"

h "⑥ curate-entry —— 使用者说「钱退不回来」，材料上印的是「逆向交易差错处理」"
set +e; r entry find '客户说钱退不回来'; echo "  退出码 $?"
r entry find '财务为了核对口径需要月结规则'; echo "  退出码 $?"
set -e
r findability misses
r findability eval --out "$REG/eval-基线.json" | head -5

h "⑥ 提名 → 采纳 → 重建 → 回归"
STEP1=$(node --input-type=module -e "
import {openRegistry} from '$ROOT/packages/libs-core/resourcify/dist/index.js';
const r=await openRegistry('$REG');console.log(r.entries.find(e=>e.key==='跨境退款/初审/01').id)")
r entry nominate --type alias --from '钱退不回来' --to '初审' \
  --evidence '未命中:客户说钱退不回来' --provenance human
r entry nominate --type entrypoint --scenario '客服 agent 为了处理跨境退款需要那一步的操作要求' \
  --ids "$STEP1" --evidence '未命中:客户说钱退不回来' --provenance human
r entry adopt --index 1 >/dev/null; r entry adopt --index 1 >/dev/null
r entry build
r findability eval --baseline "$REG/eval-基线.json" | head -6

h "跑完了。注册表在 $REG"
