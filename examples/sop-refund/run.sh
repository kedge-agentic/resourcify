#!/usr/bin/env bash
# 客服退款 SOP：端到端执行六个 skill。
#
#   examples/sop-refund/run.sh
#
# 语料为本目录内的两份 Markdown 文件，不依赖任何外部资产，因此可以在全新检出的仓库上运行。
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
REG="${1:-$HERE/registry}"
r() { node "$ROOT/packages/libs-core/resourcify/dist/cli/main.js" --registry "$REG" "$@"; }
h() { printf '\n\033[1m── %s\033[0m\n' "$*"; }

rm -rf "$REG"; mkdir -p "$REG"
cp "$HERE/kinds.json" "$HERE/coverage.json" "$REG/"
# 声明三个插件：事实库（kg.sh、import-doc.sh 使用 kg 与 nominate）、入口层（entry、findability）与 REST 门面（serve.sh 使用）。
# init 会把注册表设为当前激活的一份；激活记录放在注册表内，不改动使用者的配置。
RESOURCIFY_HOME="$REG/.home" r init --path "$REG" --plugin @kedge-agentic/resourcify-facts --plugin @kedge-agentic/resourcify-findability --plugin @kedge-agentic/resourcify-gateway | tail -1

h "① model-scenarios：产物是 scenarios.md 与 coverage.json，由人工编写，不是命令"
sed -n '1,12p' "$HERE/scenarios.md"

h "② add-kind：定稿前实际运行一次位置冲突与分隔符统计"
node "$HERE/extract.mjs" "$HERE/材料/退款操作规程-2024.md" src_PROBE step > "$REG/probe.json"
r keystat --kind sop-step --sample "$REG/probe.json" --candidate-sep '/' --candidate-sep '·' --candidate-sep '|'
r validate --kind sop-step --fixtures "$ROOT/packages/libs-core/resourcify/fixtures/sop-step" | tail -2

h "③ ingest（2024 版）：登记原件、运行判定规则、对账、验收、写入"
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

h "⑤ explore：用 ls 确定范围，用 grep 检索，用 cut -f1 取回 id"
ls "$REG/sop-step/index/跨境退款/"
grep -i '审批' "$REG/sop-step/index/跨境退款/审批.tsv" | cut -f1,2

h "③ 再次运行（2026 版）：流程重组，「受理」改为「初审」，减少一步，金额门槛调整"
# --supersedes 依据的是印刷线索：2026 版正文中写明废止 2024 版的文号。
# 这类关系直接建立，不进入队列；进入队列的是「未提及旧文件但描述同一段流程」这类推断。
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

h "④ reconcile：逐条呈现，不代替人工决定"
r reconcile --pending --kind sop-stage | sed -n '1,26p'

h "④ 裁定：在阶段层级建立取代关系（跨层级重组，无法逐条对应），步骤子项按继承取得答案"
OLD_STG=$(node --input-type=module -e "
import {openRegistry} from '$ROOT/packages/libs-core/resourcify/dist/index.js';
const r=await openRegistry('$REG');console.log(r.entries.find(e=>e.key==='跨境退款/受理').id)")
# 新条目的 id 从 _staging/*.minted.json 读取：对账在存在无法配对的记录时同样生成 id，
# 这批 id 已经出现在待裁定清单中供人工查看，因此必须写入，并在下一轮带回。
NEW_STG=$(node --input-type=module -e "
import {FsStore} from '$ROOT/packages/libs-core/resourcify/dist/index.js';
console.log((await new FsStore('$REG').minted('sop-stage').read())['跨境退款/初审'])")
cat > "$REG/裁定-阶段.json" <<J
{ "kind": "sop-stage", "by": "客服内容负责人",
  "decisions": [
    { "key": "跨境退款/受理", "action": "supersededBy", "target": "$NEW_STG",
      "provenance": "human",
      "basis": "2026 版将「受理」改名为「初审」，并将登记差错单一步并入业务系统；无法逐条对应，在阶段层级建立取代关系" }
  ] }
J
r reconcile --apply "$REG/裁定-阶段.json"
r reconcile --kind sop-stage && r validate --kind sop-stage | head -2 && r commit --kind sop-stage | head -1 && r index build --kind sop-stage

h "④ 步骤层级：3 条无法配对。前两条按继承处理（阶段已建立取代关系），第三条已无对应步骤"
r reconcile --pending --kind sop-step | awk '/^\[2\//{exit} {print}'
cat > "$REG/裁定-步.json" <<J
{ "kind": "sop-step", "by": "客服内容负责人",
  "decisions": [
    { "key": "跨境退款/受理/01", "action": "skip" },
    { "key": "跨境退款/受理/02", "action": "skip" },
    { "key": "跨境退款/受理/03", "action": "retire",
      "reason": "登记差错单改由业务系统自动生成，新规程中没有对应的步骤；废止且无替代",
      "from": "2026-05-01" }
  ] }
J
r reconcile --apply "$REG/裁定-步.json"

h "两条 skip 的记录仍未裁定，commit 必须拒绝：对账未通过时不得写入"
set +e; r reconcile --kind sop-step >/dev/null 2>&1; r commit --kind sop-step; echo "  退出码 $?"; set -e

h "裁定其余两条（阶段已建立取代关系，子项按继承取得答案，因此这两条 inherit；retire 表示废止且无替代，不继承）"
cat > "$REG/裁定-步2.json" <<J
{ "kind": "sop-step", "by": "客服内容负责人",
  "decisions": [
    { "key": "跨境退款/受理/01", "action": "inherit",
      "reason": "所属阶段「受理」已被「初审」整体取代，子项按继承取得答案，不逐条建立关系" },
    { "key": "跨境退款/受理/02", "action": "inherit",
      "reason": "同上" }
  ] }
J
r reconcile --apply "$REG/裁定-步2.json"
r reconcile --kind sop-step && r validate --kind sop-step | head -2
r commit --kind sop-step | head -1; r index build --kind sop-step

h "⑤ explore · I4：读取一条旧条目，现行状态在同一个返回中"
r get "$OLD_STG" || true

h "⑤ explore · S4：需要成串内容时由服务方组装，不自行拼接"
NEW_STG2=$(node --input-type=module -e "
import {openRegistry} from '$ROOT/packages/libs-core/resourcify/dist/index.js';
const r=await openRegistry('$REG');console.log(r.entries.find(e=>e.key==='跨境退款/初审').id)")
r view "$NEW_STG2" --as-of 2026-09-15 | node -e "
let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const v=JSON.parse(s);
console.log('容器', v.container.entry.key, '· as-of', v.asOf);
for (const i of v.items) console.log('  ', i.entry.key, '「'+i.entry.title+'」', i.replaces?'（替代了 '+i.replaces+'）':'');
for (const x of v.removed) console.log('   [移除]', x.key, '：', x.reason);})"

h "⑥ curate-entry：使用者的表述是「钱退不回来」，材料上印的是「逆向交易差错处理」"
set +e; r entry find '客户说钱退不回来'; echo "  退出码 $?"
r entry find '财务为了核对口径需要月结规则'; echo "  退出码 $?"
set -e
r findability misses
r findability eval --out "$REG/eval-基线.json" | head -5

h "⑥ 提交候选、采纳、重建、回归"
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

h "运行完成。注册表位于 $REG"
