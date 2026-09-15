#!/usr/bin/env bash
# import-doc skill 的一次执行：一份文档同时进入注册表与事实库。
#
#   examples/sop-refund/run.sh && examples/sop-refund/import-doc.sh
#
# 以下是 skills/import-doc/SKILL.md 六个步骤的逐条对照，Agent 执行的就是这些命令。
set -euo pipefail

# 端口由内核分配。若写死端口，此前遗留的服务可能仍占用该端口，本脚本的请求会发往那个实例，
# 读到的是另一份注册表：数据本身没有错误，但答案全部错误。
free_port() { node -e "const s=require('net').createServer();s.listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})"; }
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
REG="${1:-$HERE/registry}"
PORT="${PORT:-$(free_port)}"
r() { node "$ROOT/packages/libs-core/resourcify/dist/cli/main.js" --registry "$REG" "$@"; }
h() { printf '\n\033[1m── %s\033[0m\n' "$*"; }
c() { curl -s -m 5 -H 'Authorization: Bearer demo' "$@"; }
[ -d "$REG/sop-step" ] || { echo "请先运行 examples/sop-refund/run.sh"; exit 1; }

h "① 登记原件：回显说明该 kind 是否具有设立权"
r source add --kind source --locator "$HERE/材料/任免通知-2026.md" \
  --segment 客服人 --segment '客服人〔2026〕11号' \
  --title '关于李明同志职务任免的通知' --doc-number '客服人〔2026〕11号' \
  --from 2026-07-01 --basis printed --media-type text/markdown
NOTICE=$(node --input-type=module -e "
import {openRegistry} from '$ROOT/packages/libs-core/resourcify/dist/index.js';
const r=await openRegistry('$REG');const notice=r.entries.find(e=>e.kind==='source' && e.data?.docNumber==='客服人〔2026〕11号');
if(!notice) throw new Error('Appointment notice not registered');
console.log(notice.id)")

r source add --kind source --locator "$HERE/材料/任职记录-2024.md" \
  --segment 客服人 --segment '客服人〔2024〕1号' \
  --title '跨境订单财务复核岗任职记录' --doc-number '客服人〔2024〕1号' \
  --from 2024-03-01 --basis human --media-type text/markdown >/dev/null
PREVIOUS_NOTICE=$(node --input-type=module -e "
import {openRegistry} from '$ROOT/packages/libs-core/resourcify/dist/index.js';
const r=await openRegistry('$REG');const notice=r.entries.find(e=>e.kind==='source' && e.data?.docNumber==='客服人〔2024〕1号');
if(!notice) throw new Error('Historical appointment record not registered');
console.log(notice.id)")

h "② 资源化：到此为止，事实库未有任何改动"
echo "  （这份通知本身不产生结构化条目，只有一段正文，因此跳过 ingest 并说明原因。）"

h "③ 这份材料设立了什么：本 skill 唯一需要判断的地方"
cat <<'NOTE'
  设立性：任免通知写明「由王芳接任」，它宣布一件事成立。
  提及性：规程中写有「复核人：李明」，它引用一件已经成立的事。
  设立权由声明决定，不依赖记忆；不具备设立权时，下一步的命令会被拒绝。
NOTE

h "④ 登记事实（提及性材料执行此命令会被拒绝，见 kg.sh ③）"
r kg assert --kind source --subject 跨境订单财务复核人 --attribute role-holder \
  --value 李明 --from 2024-03-01 --evidence "$PREVIOUS_NOTICE" --provenance human >/dev/null
r kg assert --kind source --subject 跨境订单财务复核人 --attribute role-holder \
  --value 王芳 --from 2026-07-01 --evidence "$NOTICE" --provenance printed | head -2

h "⑤ 反查提及：连同旧取值一起查找"
r kg sweep --subject 跨境订单财务复核人 --attribute role-holder | head -3

h "⑥ 提交候选后停止：此步骤等待事实负责人裁定，而不是内容负责人"
r nominate --list | head -6

h "★ 外部分析器经由 REST：只能 POST 候选，不能访问事实库与入口层"
node "$ROOT/packages/libs-core/resourcify/dist/cli/main.js" --registry "$REG" serve --port "${PORT}" --token demo >/dev/null 2>&1 &
SRV=$!
# 后台服务直接调用 node，不经过 r()：函数在后台执行时，`$!` 是该子 shell 的进程号，
# node 是它的子进程，终止子 shell 不会终止 node。同理不能使用 `kill %1`：非交互 shell
# 默认关闭作业控制，`kill %1` 会失败，其后的 `|| true` 会掩盖该失败。
# 这两种问题在交互式执行时都不会出现；本仓库曾在一次测试运行后遗留三十余个服务进程。
trap 'kill ${SRV} 2>/dev/null || true' EXIT
sleep 1

printf "  GET  /changes?since=…            → "
c "localhost:$PORT/changes" | node -pe "JSON.parse(require('fs').readFileSync(0)).changes.length+' 条变更'"

printf "  GET  /kg/facts?subject&attribute → "
c --get --data-urlencode 'subject=跨境订单财务复核人' --data-urlencode 'attribute=role-holder' \
  "localhost:$PORT/kg/facts" | node -pe "
const f=JSON.parse(require('fs').readFileSync(0));f.value+'（自 '+f.from+'，证据 '+f.evidence+'）'"

printf "  POST /nominations 缺少 basis     → %s（没有依据的候选不予接收）\n" \
  "$(c -o /dev/null -w '%{http_code}' -X POST "localhost:$PORT/nominations" \
     -H 'content-type: application/json' -d '{"nominations":[{"n":{"type":"advisory","id":"x","text":"t"}}]}')"

printf "  POST /nominations 含有 basis     → %s（返回 202 而非 201：未创建任何记录，候选仅进入队列）\n" \
  "$(c -o /dev/null -w '%{http_code}' -X POST "localhost:$PORT/nominations" \
     -H 'content-type: application/json' \
     -d '{"nominations":[{"n":{"type":"fact","subject":"跨境订单额度上限","attribute":"amount","value":"1200","from":"2026-07-01"},"basis":"模型提出的待核验额度候选；原文未确认该数值，审核前不得使用","evidence":"'"$NOTICE"'","provenance":"model:per-item"}]}')"

printf "  分析器提交后事实库是否变更       → "
c --get --data-urlencode 'subject=跨境订单额度上限' --data-urlencode 'attribute=amount' \
  -o /dev/null -w '%{http_code}' "localhost:$PORT/kg/facts"; echo "（404：未写入事实库，候选在队列中等待裁定）"

h "运行结束时的三项说明"
cat <<NOTE
  资源侧：已登记或复用任免通知 ${NOTICE} 与历史任职记录 ${PREVIOUS_NOTICE}；未建立材料替代关系
  事实库侧：已确认两条任职记录；重复执行时复用事实 ID，李明的有效期截至 2026-07-01 之前
  待裁定：事实队列 $(r nominate --list | head -1 | grep -o '[0-9]\+' | head -1) 条，由事实负责人裁定；内容队列另行计算，由内容负责人裁定
NOTE
