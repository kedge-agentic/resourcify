#!/usr/bin/env bash
# §10 · 事实不进注册表 —— 一份任免通知进来之后发生什么。
#
#   examples/sop-refund/run.sh && examples/sop-refund/kg.sh
#
# 2026 版规程里写着「金额 > 800 元报财务复核（复核人：李明）」。
# 一份任免通知说李明被免了、王芳接任。**规程正文一个字都不该动** ——
# 「这份 2026 年的规程写的是李明」这句话永远为真；现行值由 KG 回答。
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
[ -d "$REG/sop-step" ] || { echo "先跑 examples/sop-refund/run.sh"; exit 1; }

STEP=$(node --input-type=module -e "
import {openRegistry} from '$ROOT/packages/libs-core/resourcify/dist/index.js';
const r=await openRegistry('$REG');const e=r.entries.find(x=>JSON.stringify(x.data??{}).includes('李明'));
if(!e){console.error('语料里没有提到李明的那一步 —— 重跑 run.sh');process.exit(1)}
console.log(e.id)")
FP_BEFORE=$(node --input-type=module -e "
import {openRegistry} from '$ROOT/packages/libs-core/resourcify/dist/index.js';
const r=await openRegistry('$REG');console.log(r.get('$STEP').entry.fingerprint)")

h "现状：规程里印着「复核人：李明」"
r get "$STEP" | node -pe "
const d=JSON.parse(require('fs').readFileSync(0));
'  '+d.entry.key+'  '+d.entry.data.text+'\n  指纹 '+d.entry.fingerprint+' · advisory '+(d.companion.advisory?'有':'无')"

h "① 变更订阅 —— 分析器据此知道该重新看哪几条，而不是每次全量重算"
r changes | tail -3

h "② 导入任免通知。**它是设立性的** —— kinds.json 里 source 声明了 asserts: [role-holder]"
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

h "③ 设立性的门：不是设立性的 kind 想更新 KG 会被拒"
set +e
r kg assert --kind sop-step --subject 跨境订单财务复核人 --attribute role-holder \
  --value 王芳 --from 2026-07-01 --evidence "$NOTICE" 2>&1 | head -3
set -e

h "④ 登记事实 —— 旧的注销加取代边，不静默覆盖"
r kg assert --kind source --subject 跨境订单财务复核人 --attribute role-holder \
  --value 李明 --from 2024-03-01 --evidence "$PREVIOUS_NOTICE" --provenance human >/dev/null
r kg assert --kind source --subject 跨境订单财务复核人 --attribute role-holder \
  --value 王芳 --from 2026-07-01 --evidence "$NOTICE" --provenance printed
echo
r kg facts --subject 跨境订单财务复核人

h "⑤ 反查提及 —— 范围由 kind 的 mentions 声明限定（sop-step 声明了 role-holder）"
r kg sweep --subject 跨境订单财务复核人 --attribute role-holder

h "⑥ 队列：**分析器没有直接写权限**，它产提名，不产决定"
r nominate --list

h "⑦ 事实负责人裁定（与内容队列是两个队列 —— 裁定者不同）"
cat > "$REG/裁定-事实.json" <<'J'
{ "by": "事实负责人（人事）", "accept": [1] }
J
r nominate --apply "$REG/裁定-事实.json"

h "⑧ 再读那一条 SOP —— advisory 在同一个返回里（I4），正文与指纹一个字没动"
r get "$STEP" | node -pe "
const d=JSON.parse(require('fs').readFileSync(0));
'  正文：'+d.entry.data.text+'\n  指纹：'+d.entry.fingerprint+'（改之前 '+process.argv[1]+'）\n  advisory：'+d.companion.advisory[0].text" "$FP_BEFORE"

h "⑨ 联合 serve —— 一个门面，两个真源"
node "$ROOT/packages/libs-core/resourcify/dist/cli/main.js" --registry "$REG" serve --port "${PORT}" >/dev/null 2>&1 &
SRV=$!
# 后台服务直接调 node，不经 r()：函数被后台执行时 `$!` 是那个子 shell 的进程号，
# node 是它的子进程，杀子 shell 杀不掉 node。同理不能用 `kill %1`——非交互 shell
# 默认关闭作业控制，`kill %1` 会失败而后面的 `|| true` 把失败吞掉。
# 两者在交互式执行时都看不见，本仓一次测试跑下来曾遗留三十余个服务进程。
trap 'kill ${SRV} 2>/dev/null || true' EXIT
sleep 1
printf "  REST /entries/<id> 里带着 advisory → "
curl -s -m 5 "localhost:${PORT}/entries/${STEP}" | node -pe "
JSON.parse(require('fs').readFileSync(0)).companion.advisory.length + ' 条'"
echo
cat <<'NOTE'
  资源侧回答「这份材料在某日这么写的」—— 永远为真，只跟着材料变。
  KG 侧回答「这个职务现在是谁」—— 跟着世界变。
  两者在 serve 层合流，而在存储上是两个真源、两个队列、两个裁定者。

  agent 侧的三条规矩（§10.5）：
    · 材料里的陈述当作**带日期的陈述**读：「这份 2026 年的规程写的是李明复核」
    · 需要现行值时查 KG，**不去改原条目**
    · **没有 advisory 不等于事实没变** —— KG 覆盖不全是常态
NOTE
