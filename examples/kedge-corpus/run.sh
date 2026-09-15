#!/usr/bin/env bash
# kedge-book-mcp 的四份真实产物 —— **第一个实例的存量语料**，三种材料类型。
#
#   examples/kedge-corpus/run.sh
#
# 语料私有（47 GB、65,732 张在版页图），找不到就跳过。
# 它证三件合成数据证不了的事：
#   1. 五种指纹口径里四种能用 fields 表达（逐条与存量比对），第五种不能 —— 那是发现，不是缺陷
#   2. I7 挂载范围：教参正文含参考答案、作答区与题同档，**两者都不能进公开档**
#   3. 同一批 key 跨四种 kind 不撞、分隔符零碰撞
set -euo pipefail

# 端口由内核分配 —— 写死端口时，一个别人留下的服务会占着它，而本脚本会把请求
# 发给那个实例、读到另一份注册表。数据全对，答案全错。
free_port() { node -e "const s=require('net').createServer();s.listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})"; }
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
BOOK="${BOOK_MCP:-}"
[ -n "$BOOK" ] || { echo "跳过：语料是私有的，设 BOOK_MCP 指向 kedge-book-mcp 的检出目录"; exit 0; }
S="$BOOK/sample-data/structured"
REG="${1:-$HERE/registry}"
r() { node "$ROOT/packages/libs-core/resourcify/dist/cli/main.js" --registry "$REG" "$@"; }
P1="$(free_port)"; P2="$(free_port)"
h() { printf '\n\033[1m── %s\033[0m\n' "$*"; }

FIGS="$S/小学_数学北师/数学三下/book/materials/figures.json"
WB="$S/小学_数学北师练习/数学三上/book/resources.json"
TG="$S/小学_数学沪教教参/数学三年级第一学期/book/resources.json"
for f in "$FIGS" "$WB" "$TG"; do
  [ -f "$f" ] || { echo "跳过：找不到 ${f}（语料是私有的，设 BOOK_MCP 指过去）"; exit 0; }
done

rm -rf "$REG"; mkdir -p "$REG"; cp "$HERE/kinds.json" "$REG/"

h "① 登记三份原件（L0）—— 字节指纹回答「是不是同一份材料」"
add() { r source add --kind source --locator "$1" --segment "$2" --segment "$3" --segment "$4" --title "$5"; }
add "$FIGS" 小学_数学北师   数学三下.figures     2024 '北师数学三下 · 插图层'   >/dev/null
add "$WB"   小学_数学北师练习 数学三上.workbook   2024 '北师数学三上练习 · 切题层' >/dev/null
add "$TG"   小学_数学沪教教参 数学三上.teacherguide 2024 '沪教数学三上 · 教学参考'  >/dev/null
r kinds | grep -A1 '^source' | head -2
node --input-type=module -e "
import {openRegistry} from '$ROOT/packages/libs-core/resourcify/dist/index.js';
const r=await openRegistry('$REG');for (const e of r.entries.filter(x=>x.kind==='source'))
  console.log('  '+e.id+'  '+e.key);"

h "★ 指纹口径 —— 五种里哪几种能用 fields 表达"
node --input-type=module -e "
import {readFileSync} from 'node:fs';
import {Kinds} from '$ROOT/packages/libs-core/resourcify/dist/index.js';
const K=new Kinds(JSON.parse(readFileSync('$HERE/kinds.json','utf8')));
const files={'textbook-figure':'$FIGS','answer-zone':'$WB','workbook-figure':'$WB','teacher-guide-section':'$TG'};
for (const [kind,f] of Object.entries(files)) {
  const recs=JSON.parse(readFileSync(f,'utf8')).resources.filter(r=>r.kind===kind);
  const ext=K.externalFingerprint(kind);
  if (ext) { console.log(\`  \${kind.padEnd(22)} \${String(recs.length).padStart(5)} 条  框架不算 —— \${ext.split('——')[0].trim()}\`); continue; }
  const bad=recs.filter(r=>K.fingerprintOf(kind,r)!==r.fingerprint);
  console.log(\`  \${kind.padEnd(22)} \${String(recs.length).padStart(5)} 条  逐条重算与存量不一致 \${bad.length}\`);
}"
cat <<'NOTE'

  后两种的输入在**外部文件**里（教参正文的 md、练习册的切片 png），判据手上有、条目里没有。
  框架不去猜那个文件在哪（locator 可能是 R2 桶、可能是纸本），而是要求把口径写下来、
  并在验收时明说「这一条框架没验」——与「缺失要保留成缺失，不填推测值」同一条纪律。
NOTE

h "② 撞键与分隔符 —— 四种 kind 各跑一遍"
for spec in "textbook-figure:$FIGS" "answer-zone:$WB" "workbook-figure:$WB" "teacher-guide-section:$TG"; do
  K="${spec%%:*}"; F="${spec#*:}"
  node "$HERE/extract.mjs" "$F" src_PROBE "$K" "$REG/cand-$K.json" >/dev/null
  printf "  %-22s " "$K"
  r keystat --kind "$K" --sample "$REG/cand-$K.json" --candidate-sep '/' --candidate-sep '·' | tr '\n' ' ' | sed 's/样本/样本/'
  echo
done

h "③ 四种全跑一遍 ingest"
SIDS=$(node --input-type=module -e "
import {openRegistry} from '$ROOT/packages/libs-core/resourcify/dist/index.js';
const r=await openRegistry('$REG');const e=r.entries.filter(x=>x.kind==='source');
console.log(JSON.stringify(Object.fromEntries(e.map(x=>[x.key.split('/')[1],x.id]))));")
pick() { node -pe "JSON.parse(process.argv[1])['$1']" "$SIDS"; }
run1() {
  local K="$1" F="$2" SID="$3"
  node "$HERE/extract.mjs" "$F" "$SID" "$K" "$REG/cand-$K.json" >/dev/null
  r ingest      --kind "$K" --from "$REG/cand-$K.json" --source "$SID" --extractor-version book-mcp/1 >/dev/null
  r reconcile   --kind "$K" | head -1 | sed "s/^/  $K\t/"
  r validate    --kind "$K" | sed -n '2,4p' | sed 's/^/    /'
  r commit      --kind "$K" >/dev/null
  r index build --kind "$K" | head -1 | sed 's/^/    /'
}
run1 textbook-figure       "$FIGS" "$(pick 数学三下.figures)"
run1 answer-zone           "$WB"   "$(pick 数学三上.workbook)"
run1 workbook-figure       "$WB"   "$(pick 数学三上.workbook)"
run1 teacher-guide-section "$TG"   "$(pick 数学三上.teacherguide)"

h "④ I7 —— 教参与作答区不能和教材插图同一个挂载范围"
cat <<'NOTE'
  book-mcp 自己把这条写在产物的 meta 里：
    teacher-guide-section  "教参正文含参考答案，不得进公开档"
    answer-zone            "挂在题上，应与 workbook-question 同档（qbank:view），不进公开档"
  隔离做在类型上，不做在过滤上 —— 两个实例，两个挂载范围，想混也混不了。
NOTE
node "$ROOT/packages/libs-core/resourcify/dist/cli/main.js" --registry "$REG" serve --port "${P1}" --kinds textbook-figure >/dev/null 2>&1 &
S1=$!
node "$ROOT/packages/libs-core/resourcify/dist/cli/main.js" --registry "$REG" serve --port "${P2}" --kinds teacher-guide-section,answer-zone,workbook-figure --token qbank-token >/dev/null 2>&1 &
S2=$!
# 后台服务直接调 node，不经 r()：函数被后台执行时 `$!` 是那个子 shell 的进程号，
# node 是它的子进程，杀子 shell 杀不掉 node。同理不能用 `kill %1`——非交互 shell
# 默认关闭作业控制，`kill %1` 会失败而后面的 `|| true` 把失败吞掉。
# 两者在交互式执行时都看不见，本仓一次测试跑下来曾遗留三十余个服务进程。
trap 'kill ${S1} ${S2} 2>/dev/null || true' EXIT
sleep 1
TG_ID=$(node --input-type=module -e "
import {openRegistry} from '$ROOT/packages/libs-core/resourcify/dist/index.js';
const r=await openRegistry('$REG');console.log(r.entries.find(e=>e.kind==='teacher-guide-section').id)")
printf "\n  公开实例（只挂教材插图） 问一条教参     → %s " "$(curl -s -m 5 -o /dev/null -w '%{http_code}' "localhost:${P1}/entries/$TG_ID")"
curl -s -m 5 "localhost:${P1}/entries/$TG_ID" | node -pe "JSON.parse(require('fs').readFileSync(0)).result"
printf "  公开实例（只挂教材插图） /kinds         → "; curl -s -m 5 localhost:${P1}/kinds | node -pe "Object.keys(JSON.parse(require('fs').readFileSync(0)).mounted).join(' · ')"
printf "  受限实例（教参与作答区） 不带 token     → %s\n" "$(curl -s -m 5 -o /dev/null -w '%{http_code}' "localhost:${P2}/entries/$TG_ID")"
printf "  受限实例（教参与作答区） 带 token       → %s " "$(curl -s -m 5 -H 'Authorization: Bearer qbank-token' -o /dev/null -w '%{http_code}' "localhost:${P2}/entries/$TG_ID")"
curl -s -m 5 -H 'Authorization: Bearer qbank-token' "localhost:${P2}/entries/$TG_ID" | node -pe "'「'+JSON.parse(require('fs').readFileSync(0)).entry.title+'」'"

h "跑完了。注册表在 $REG"
