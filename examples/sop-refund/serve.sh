#!/usr/bin/env bash
# 构建完成后启动服务，下游通过 REST 与 MCP 读取。
#
#   examples/sop-refund/run.sh && examples/sop-refund/serve.sh
#
# 两个门面共用同一条读取路径（核心包的 openRegistry）。若分为两条路径，伴随信息会在
# 其中一条上缺失：数据本身没有错误，消费方仍然会取得过期答案。
set -euo pipefail

# 端口由内核分配。若写死端口，此前遗留的服务可能仍占用该端口，本脚本的请求会发往那个实例，
# 读到的是另一份注册表：数据本身没有错误，但答案全部错误。
free_port() { node -e "const s=require('net').createServer();s.listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})"; }
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
REG="${1:-$HERE/registry}"
PORT="${PORT:-$(free_port)}"
h() { printf '\n\033[1m── %s\033[0m\n' "$*"; }
c() { curl -s -m 5 -H "Authorization: Bearer demo-token" "$@"; }

[ -d "$REG/sop-step" ] || { echo "请先运行 examples/sop-refund/run.sh"; exit 1; }

node "$ROOT/packages/libs-core/resourcify/dist/cli/main.js" --registry "$REG" \
  serve --port "$PORT" --token demo-token --kinds sop-stage,sop-step &
SRV=$!
trap 'kill $SRV 2>/dev/null || true' EXIT
sleep 1

h "挂载范围（I7）：source 未挂载，因此在本实例中不存在"
c "localhost:$PORT/kinds" | node -pe "
const d=JSON.parse(require('fs').readFileSync(0));
'已挂载 '+Object.keys(d.mounted).join(' · ')+'（'+d.count+' 条）'"
SRC=$(node --input-type=module -e "
import {openRegistry} from '$ROOT/packages/libs-core/resourcify/dist/index.js';
const r=await openRegistry('$REG');console.log(r.entries.find(e=>e.kind==='source').id)")
printf "  请求一条 source → %s " "$(c -o /dev/null -w '%{http_code}' "localhost:$PORT/entries/$SRC")"
c "localhost:$PORT/entries/$SRC" | node -pe "JSON.parse(require('fs').readFileSync(0)).result"

h "下游 ①：以一个旧 id 查询（I4 · S1）"
OLD=$(c "localhost:$PORT/entries?kind=sop-stage" | node -pe "
JSON.parse(require('fs').readFileSync(0)).entries.find(e=>e.key==='跨境退款/受理').id")
c "localhost:$PORT/entries/$OLD" | node -pe "
const d=JSON.parse(require('fs').readFileSync(0));
'  '+d.entry.key+' → status='+d.companion.status+'，应改用 '+d.companion.supersededBy.target"

h "下游 ②：取得一串现行应执行的内容（S4）"
NEW=$(c "localhost:$PORT/entries?kind=sop-stage" | node -pe "
JSON.parse(require('fs').readFileSync(0)).entries.find(e=>e.key==='跨境退款/初审').id")
c "localhost:$PORT/containers/$NEW/view?asOf=2026-09-15" | node -pe "
const v=JSON.parse(require('fs').readFileSync(0));
v.items.map(i=>'  '+i.entry.key+' 「'+i.entry.title+'」').join('\n')"

h "下游 ③：批量核对已固定的引用是否过期"
c -X POST "localhost:$PORT/fingerprints" -H 'content-type: application/json' \
  -d "{\"ids\":[\"$OLD\",\"$NEW\",\"sop_NOPE\"]}" | node -pe "
JSON.parse(require('fs').readFileSync(0)).results.map(r=>
  '  '+(r.id??'—')+' → '+(r.result ?? (r.supersededBy ? '已被取代，应改用 '+r.supersededBy : '指纹 '+r.fingerprint))
).join('\n')"

h "下游 ④：空结果带有类型（S5）：两种空结果对应两个状态码，消费方无需推测"
printf "  不在覆盖范围内（not-covered） → %s\n" "$(c -o /dev/null -w '%{http_code}' --get --data-urlencode 'q=财务为了核对口径需要月结规则' "localhost:$PORT/find")"
printf "  覆盖范围内但未找到（not-found） → %s\n" "$(c -o /dev/null -w '%{http_code}' --get --data-urlencode 'q=某个从没声明过的问题' "localhost:$PORT/find")"

h "下游 ⑤：explore 的读取路径，经由 HTTP"
c "localhost:$PORT/index/sop-step" | node -pe "'  '+JSON.parse(require('fs').readFileSync(0)).files.join('  ')"
c "localhost:$PORT/index/sop-step/跨境退款/初审.tsv" | grep 核对 | cut -f1,2 | sed 's/^/  /'

h "MCP：同一份注册表的另一个门面"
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

  index://<kind>/<路径>.tsv          通过索引发现，不通过列表
  resource://{kind}/{id}             条目与伴随信息在同一个返回中
  tools: find · view · current-value 不提供 relations，前向指针已包含在每次返回中
EOF
