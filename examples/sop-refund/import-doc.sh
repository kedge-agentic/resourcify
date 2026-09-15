#!/usr/bin/env bash
# `import-doc` skill 的一次执行 —— 一份文档同时落进注册表与图谱。
#
#   examples/sop-refund/run.sh && examples/sop-refund/import-doc.sh
#
# 这是 skills/import-doc/SKILL.md 六步的逐条对照：agent 照着敲的就是这些命令。
set -euo pipefail

# 端口由内核分配 —— 写死端口时，一个别人留下的服务会占着它，而本脚本会把请求
# 发给那个实例、读到另一份注册表。数据全对，答案全错。
free_port() { node -e "const s=require('net').createServer();s.listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})"; }
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
REG="${1:-$HERE/registry}"
PORT="${PORT:-$(free_port)}"
r() { node "$ROOT/packages/libs-core/resourcify/dist/cli/main.js" --registry "$REG" "$@"; }
h() { printf '\n\033[1m── %s\033[0m\n' "$*"; }
c() { curl -s -m 5 -H 'Authorization: Bearer demo' "$@"; }
[ -d "$REG/sop-step" ] || { echo "先跑 examples/sop-refund/run.sh"; exit 1; }

h "① 登记原件 —— 回显会告诉你这一 kind 有没有设立权"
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

h "② 资源化 —— 到这里为止，图谱一个字都没动"
echo "  （这份通知本身不产结构条目：它只有一段正文。跳过 ingest，说明白就行。）"

h "③ 这份材料设立了什么 —— 本 skill 唯一要判断的地方"
cat <<'NOTE'
  设立性：任免通知说「由王芳接任」→ 它在宣布一件事成立
  提及性：规程里写「复核人：李明」→ 它在引用一件已经成立的事
  权限不靠记性，靠声明 —— 下一步的命令会当场拒。
NOTE

h "④ 登记事实（提及性的材料拿这条命令会被拒，见 kg.sh ③）"
r kg assert --kind source --subject 跨境订单财务复核人 --attribute role-holder \
  --value 李明 --from 2024-03-01 --evidence "$PREVIOUS_NOTICE" --provenance human >/dev/null
r kg assert --kind source --subject 跨境订单财务复核人 --attribute role-holder \
  --value 王芳 --from 2026-07-01 --evidence "$NOTICE" --provenance printed | head -2

h "⑤ 反查提及 —— 跟着旧取值一起找"
r kg sweep --subject 跨境订单财务复核人 --attribute role-holder | head -3

h "⑥ 提名，然后停 —— 这一步等的是**事实负责人**，不是内容负责人"
r nominate --list | head -6

h "★ 外部分析器走 REST：它只能 POST 提名，碰不到 KG 与 L4"
node "$ROOT/packages/libs-core/resourcify/dist/cli/main.js" --registry "$REG" serve --port "${PORT}" --token demo >/dev/null 2>&1 &
SRV=$!
# 后台服务直接调 node，不经 r()：函数被后台执行时 `$!` 是那个子 shell 的进程号，
# node 是它的子进程，杀子 shell 杀不掉 node。同理不能用 `kill %1`——非交互 shell
# 默认关闭作业控制，`kill %1` 会失败而后面的 `|| true` 把失败吞掉。
# 两者在交互式执行时都看不见，本仓一次测试跑下来曾遗留三十余个服务进程。
trap 'kill ${SRV} 2>/dev/null || true' EXIT
sleep 1

printf "  GET  /changes?since=…            → "
c "localhost:$PORT/changes" | node -pe "JSON.parse(require('fs').readFileSync(0)).changes.length+' 条变更'"

printf "  GET  /kg/facts?subject&attribute → "
c --get --data-urlencode 'subject=跨境订单财务复核人' --data-urlencode 'attribute=role-holder' \
  "localhost:$PORT/kg/facts" | node -pe "
const f=JSON.parse(require('fs').readFileSync(0));f.value+'（自 '+f.from+'，证据 '+f.evidence+'）'"

printf "  POST /nominations 无 basis       → %s（依据写不下来的不收）\n" \
  "$(c -o /dev/null -w '%{http_code}' -X POST "localhost:$PORT/nominations" \
     -H 'content-type: application/json' -d '{"nominations":[{"n":{"type":"advisory","id":"x","text":"t"}}]}')"

printf "  POST /nominations 带 basis       → %s（202 不是 201 —— 什么都没创建，只是排队）\n" \
  "$(c -o /dev/null -w '%{http_code}' -X POST "localhost:$PORT/nominations" \
     -H 'content-type: application/json' \
     -d '{"nominations":[{"n":{"type":"fact","subject":"跨境订单额度上限","attribute":"amount","value":"1200","from":"2026-07-01"},"basis":"模型提出的待核验额度候选；原文未确认该数值，审核前不得使用","evidence":"'"$NOTICE"'","provenance":"model:per-item"}]}')"

printf "  分析器写完，KG 变了吗？          → "
c --get --data-urlencode 'subject=跨境订单额度上限' --data-urlencode 'attribute=amount' \
  -o /dev/null -w '%{http_code}' "localhost:$PORT/kg/facts"; echo "（404 —— 没写进去，在队列里等人）"

h "跑完交代三句"
cat <<NOTE
  资源侧：已登记或复用任免通知 ${NOTICE} 与历史任职记录 ${PREVIOUS_NOTICE}；未建立材料替代关系
  图谱侧：已确认两条任职记录；重复执行复用事实 ID，李明的有效期截至 2026-07-01 前
  等着人：事实队列 $(r nominate --list | head -1 | grep -o '[0-9]\+' | head -1) 条 —— 归**事实负责人**；内容队列另算，归内容负责人
NOTE
