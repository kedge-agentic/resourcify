#!/usr/bin/env bash
# 一次完整应答：自动化程序从一句任务原话出发，写出一条可复核的答案。
#
#   examples/sop-refund/run.sh && examples/sop-refund/kg.sh && examples/sop-refund/answer.sh
#
# 问题：「客户说钱退不回来，金额 900 元，该怎么办？」
#
# 这个问题上有五处会产生静默错误的位置。本脚本逐处展示：缺少相应机制时的错误，
# 以及具备相应机制时取得的内容。
set -euo pipefail

# 端口由内核分配。若写死端口，此前遗留的服务可能仍占用该端口，本脚本的请求会发往那个实例，
# 读到的是另一份注册表：数据本身没有错误，但答案全部错误。
free_port() { node -e "const s=require('net').createServer();s.listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})"; }

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
REG="${1:-$HERE/registry}"
r() { node "$ROOT/packages/libs-core/resourcify/dist/cli/main.js" --registry "$REG" "$@"; }
h() { printf '\n\033[1m%s\033[0m\n' "$*"; }
[ -f "$REG/kg/store.json" ] || { echo "请先运行 run.sh 与 kg.sh"; exit 1; }

printf '\n\033[1m问题：客户说钱退不回来，金额 900 元，该怎么办？\033[0m\n'

h "第一步 · 到达：使用者的用词与材料的用词不一致"
cat <<'NOTE'
  使用者说「钱退不回来」；材料上印的是「逆向交易差错处理」「初审」。
  直接检索材料的用词，命中为空。缺少入口层时，此处返回空结果，
  而自动化程序取得空结果后不会停止，会转而依据模型自身的知识继续作答。
NOTE
r entry find '客户说钱退不回来'

h "第二步 · 取到一条，同时取得其现行状态"
STEP=$(r entry find '客户说钱退不回来' | tail -1 | cut -f1)
cat <<'NOTE'
  仅返回正文时，此处会取得一条已被整体取代的条目，且不产生任何报错。
NOTE
OLD=$(node --input-type=module -e "
import {openRegistry} from '$ROOT/packages/libs-core/resourcify/dist/index.js';
const r=await openRegistry('$REG');console.log(r.entries.find(e=>e.key==='跨境退款/受理/01').id)")
echo "  若持有的是旧版本的标识符 ${OLD}："
r get "${OLD}" | node -pe "
const d=JSON.parse(require('fs').readFileSync(0));const c=d.companion;
'    状态 '+c.status+'；已被取代 → '+c.supersededBy.target+
'\n    继承自 '+(c.supersededBy.inherited?c.supersededBy.inherited.via+'（所属阶段整体被取代，非逐条对应）':'（逐条对应）')"

h "第三步 · 需要一串内容时，由服务方组装"
cat <<'NOTE'
  金额 900 元属于审批阶段。逐条取出子项自行拼装会出错，且无法察觉出错。
  最常见的错误是把新版的步骤与旧版剩余的步骤按编号交错排列，
  而该顺序在材料上没有任何依据。
NOTE
STAGE=$(node --input-type=module -e "
import {openRegistry} from '$ROOT/packages/libs-core/resourcify/dist/index.js';
const r=await openRegistry('$REG');console.log(r.entries.find(e=>e.key==='跨境退款/审批').id)")
r view "${STAGE}" --as-of 2026-09-15 | node -pe "
const v=JSON.parse(require('fs').readFileSync(0));
v.items.map(i=>'    '+i.entry.id+'  '+i.entry.data.text).join('\n')
+(v.removed.length?'\n    已移除 '+v.removed.length+' 条（废止且无替代，留有记录）':'')"

h "第四步 · 内容中提及的事实已经变更"
cat <<'NOTE'
  规程正文写的是「复核人：李明」。这句话作为「该份规程在某日的表述」永久为真，
  不应修改。但现行复核人已经变更；仅返回正文时，此处给出的是一个已经失效的人名。
NOTE
TARGET=$(r view "${STAGE}" --as-of 2026-09-15 | node -pe "
const v=JSON.parse(require('fs').readFileSync(0));
(v.items.find(i=>i.companion.advisory)||{entry:{}}).entry.id||''")
r get "${TARGET}" | node -pe "
const d=JSON.parse(require('fs').readFileSync(0));
'    正文：'+d.entry.data.text+'\n    伴随：'+d.companion.advisory[0].text"
cat <<'NOTE'
  警示只陈述登记了什么、依据哪一条事实、自何日生效，不写会过时的「现行为」。
  现行值向事实库查询；不给日期时按登记状态回答，与查询当天无关。
NOTE
node --input-type=module -e "
import {openContext,openRegistry} from '$ROOT/packages/libs-core/resourcify/dist/index.js';
import {openFacts} from '$ROOT/packages/side/resourcify-facts/dist/index.js';
const ctx=await openContext('$REG');
const f=await openFacts(ctx,await openRegistry(ctx)).currentValue('跨境订单财务复核人','role-holder');
console.log(f?'    事实库：现行为 '+f.value+'（'+f.id+'，自 '+f.from+' 生效，证据 '+f.evidence+'）':'    事实库：not-found')"

h "第五步 · 超出覆盖范围的问题，明确回答不覆盖"
cat <<'NOTE'
  同一次会话中若追问「这笔退款怎么做月结分录」，本库不覆盖该类问题。
  返回空值会导致自动化程序转而依据模型自身的知识作答，且不声明这一转变。
NOTE
set +e
r entry find '财务为了核对口径需要月结规则' 2>&1 | head -4
set -e

h "自动化程序应当写出的答案"
cat <<ANSWER
  金额 900 元，超过 800 元，按 ${TARGET} 执行：报财务复核。

  以下三项必须一并说明：
    · 引用的是取代之后的版本。原「受理」阶段已被「初审」整体取代（${OLD} → 见前向指针）。
    · 该条提及的复核人已于 2026-07-01 变更，现行为王芳（事实库按登记状态回答，证据见伴随信息）。
      规程正文未作修改，其记载的是该规程在发布日的表述。
    · 月结分录不在本库覆盖范围内，需另行查证。

  产出中只写标识符，不写位置、路径或标题，因为后三者会随材料变化。
ANSWER

h "同一条答案，经由接口取得"
PORT="$(free_port)"
node "$ROOT/packages/libs-core/resourcify/dist/cli/main.js" --registry "$REG" serve --port "${PORT}" --token demo >/dev/null 2>&1 &
SRV=$!
# 后台服务直接调用 node，不经过 r()：函数在后台执行时，`$!` 是该子 shell 的进程号，
# node 是它的子进程，终止子 shell 不会终止 node。同理不能使用 `kill %1`：非交互 shell
# 默认关闭作业控制，`kill %1` 会失败，其后的 `|| true` 会掩盖该失败。
# 这两种问题在交互式执行时都不会出现；本仓库曾在一次测试运行后遗留三十余个服务进程。
trap 'kill ${SRV} 2>/dev/null || true' EXIT
sleep 1
c() { curl -s -m 5 -H 'Authorization: Bearer demo' "$@"; }
echo "  GET /entries/${TARGET}"
c "localhost:${PORT}/entries/${TARGET}" | node -pe "
const d=JSON.parse(require('fs').readFileSync(0));
JSON.stringify({entry:{id:d.entry.id,key:d.entry.key,data:d.entry.data},companion:d.companion},null,2)
  .split('\n').map(l=>'    '+l).join('\n')"

h "五处静默错误的位置与对应机制"
cat <<'NOTE'
  ┌ 用词不一致       → 返回空值，程序转而依据模型知识作答  → 入口层（别名、主题轴、场景入口）
  ├ 版本已被取代     → 返回已废止条目，无报错              → 前向指针随条目返回，且为闭包末端
  ├ 自行拼装子项     → 顺序无材料依据                      → 现行视图由服务方组装
  ├ 内容内事实变更   → 给出已失效的人名、额度、联系方式    → 事实记录与警示，正文不作修改
  └ 超出覆盖范围     → 返回空值，程序转而依据模型知识作答  → 覆盖声明与两种空结果形态

  五处的共同点：缺少相应机制时，错误答案与正确答案在数据上无法区分，
  不产生报错，任何既有检查都不会告警。
NOTE
