#!/usr/bin/env bash
# 构建完之后：起服务，下游用 REST 与 MCP 消费。
#
#   examples/sop-refund/run.sh && examples/sop-refund/serve.sh
#
# 两个门面读的是**同一条路径**（core 的 openRegistry）——分两条的话伴随信息会在
# 其中一条上悄悄缺席：数据全对，消费方仍然拿到过期答案。
set -euo pipefail

# 端口由内核分配 —— 写死端口时，一个别人留下的服务会占着它，而本脚本会把请求
# 发给那个实例、读到另一份注册表。数据全对，答案全错。
free_port() { node -e "const s=require('net').createServer();s.listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})"; }
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
REG="${1:-$HERE/registry}"
PORT="${PORT:-$(free_port)}"
h() { printf '\n\033[1m── %s\033[0m\n' "$*"; }
c() { curl -s -m 5 -H "Authorization: Bearer demo-token" "$@"; }

[ -d "$REG/sop-step" ] || { echo "先跑 examples/sop-refund/run.sh"; exit 1; }

node "$ROOT/packages/libs-core/resourcify/dist/cli/main.js" --registry "$REG" \
  serve --port "$PORT" --token demo-token --kinds sop-stage,sop-step &
SRV=$!
trap 'kill $SRV 2>/dev/null || true' EXIT
sleep 1

h "挂载范围（I7）—— source 这一种没挂，所以它在这个实例里不存在"
c "localhost:$PORT/kinds" | node -pe "
const d=JSON.parse(require('fs').readFileSync(0));
'挂了 '+Object.keys(d.mounted).join(' · ')+'（'+d.count+' 条）'"
SRC=$(node --input-type=module -e "
import {openRegistry} from '$ROOT/packages/libs-core/resourcify/dist/index.js';
const r=await openRegistry('$REG');console.log(r.entries.find(e=>e.kind==='source').id)")
printf "  问一条 source → %s " "$(c -o /dev/null -w '%{http_code}' "localhost:$PORT/entries/$SRC")"
c "localhost:$PORT/entries/$SRC" | node -pe "JSON.parse(require('fs').readFileSync(0)).result"

h "下游 ①：拿着一个旧 id 来问（I4 · S1）"
OLD=$(c "localhost:$PORT/entries?kind=sop-stage" | node -pe "
JSON.parse(require('fs').readFileSync(0)).entries.find(e=>e.key==='跨境退款/受理').id")
c "localhost:$PORT/entries/$OLD" | node -pe "
const d=JSON.parse(require('fs').readFileSync(0));
'  '+d.entry.key+' → status='+d.companion.status+'，改用 '+d.companion.supersededBy.target"

h "下游 ②：要一串「现在该照做的」（S4）"
NEW=$(c "localhost:$PORT/entries?kind=sop-stage" | node -pe "
JSON.parse(require('fs').readFileSync(0)).entries.find(e=>e.key==='跨境退款/初审').id")
c "localhost:$PORT/containers/$NEW/view?asOf=2026-09-15" | node -pe "
const v=JSON.parse(require('fs').readFileSync(0));
v.items.map(i=>'  '+i.entry.key+' 「'+i.entry.title+'」').join('\n')"

h "下游 ③：批量核对自己 pin 的引用过没过期"
c -X POST "localhost:$PORT/fingerprints" -H 'content-type: application/json' \
  -d "{\"ids\":[\"$OLD\",\"$NEW\",\"sop_NOPE\"]}" | node -pe "
JSON.parse(require('fs').readFileSync(0)).results.map(r=>
  '  '+(r.id??'—')+' → '+(r.result ?? (r.supersededBy ? '已被取代，改用 '+r.supersededBy : '指纹 '+r.fingerprint))
).join('\n')"

h "下游 ④：空答案有形态（S5）—— 两种空两个状态码，消费方不用猜"
printf "  本库不覆盖 → %s\n" "$(c -o /dev/null -w '%{http_code}' --get --data-urlencode 'q=财务为了核对口径需要月结规则' "localhost:$PORT/find")"
printf "  该有没找到 → %s\n" "$(c -o /dev/null -w '%{http_code}' --get --data-urlencode 'q=某个从没声明过的问题' "localhost:$PORT/find")"

h "下游 ⑤：explore 那条路，只是换成了 HTTP"
c "localhost:$PORT/index/sop-step" | node -pe "'  '+JSON.parse(require('fs').readFileSync(0)).files.join('  ')"
c "localhost:$PORT/index/sop-step/跨境退款/初审.tsv" | grep 核对 | cut -f1,2 | sed 's/^/  /'

h "MCP —— 同一份注册表，另一个门面"
cat <<EOF
  .mcp.json:
  {
    "mcpServers": {
      "resourcify": {
        "command": "node",
        "args": ["$ROOT/packages/mcp/resourcify-mcp/dist/bin.js",
                 "--registry", "$REG", "--kinds", "sop-stage,sop-step"]
      }
    }
  }

  index://<kind>/<路径>.tsv     发现靠索引，不靠 list
  resource://{kind}/{id}        entry + companion，伴随信息在同一个返回里
  tools: find · view            没有 relations —— 前向指针已经在每次返回里
EOF
