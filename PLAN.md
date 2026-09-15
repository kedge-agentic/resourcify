# kedge-resourcify · 实施计划

> 框架仓。语料留在 `kedge-book-mcp`（第一个实例），消费方是 `kedge-ccaas`。
> 规格是 `raw/resourcify.md` 与 `raw/**/SKILL.md` 六个 skill —— 本文只定怎么落地。

## 已裁定

| | 决定 | 理由 |
|---|---|---|
| 身份三件套住哪 | **本仓自带一份独立实现** | 协议必须能被不认识 ccaas 的人实现。漂移用交叉验证兜，不用共享代码兜（book-mcp `DECISIONS.md` D15 选项 1） |
| 刀 1 验收语料 | **book-mcp 的 `textbook-figure` / `textbook-segment`** | 已是 Resource 形状、核验全过；能最快暴露 provenance / status / source 三处缺口 |

⚠ 这意味着身份算法会有**三份实现**（本仓 TS、ccaas `resource-core` TS、book-mcp `sample-data/scripts/resource_core.py`）。
所以 `test/conformance.ts` 不是加分项，是**这个决定的成立条件** —— 三份对同一批输入给出不同结果的那一刻必须炸。

## 技术栈

与 ccaas 一致，好处是交叉验证可以直接 import 对面的包，不用跨语言复现：

| | 取值 | 依据 |
|---|---|---|
| 语言 | **TypeScript**（ESM，相对 import 带 `.js` 后缀） | `resource-core` 就是这样 |
| 构建 / 测试 | `tsc` + `vitest` | 同上，devDeps 只有这两个 |
| 运行时依赖 | **零**（Node 内置除外） | `resource-core` 是 zero-deps；CLI 不引 commander 之类，`process.argv` 够用 |
| 包名 | `@kedge-agentic/resourcify` | 与 `@kedge-agentic/resource-core` 同 scope |
| License | Apache-2.0 | 框架必须能公开 |

## 七个 skill

§5 的六个，加上 **`import-doc`**。加它的理由与拆 `add-kind` 的一样：**触发时机不同**。
`ingest` 因材料变化而跑；`import-doc` 因一份新文档进来而跑，而「这份文档**设立**了
哪些事实」这个问题只在那时出现 —— 而且它停下来等的是**另一个人**（事实负责人，
不是内容负责人）。

它不引入新机制，只把既有工序串起来 + 一步新判断（设立 vs 提及）。

## 这个项目 = 七个 skill 调的命令

skill 是交付形态，它们从头到尾只调一个不存在的 CLI。那 14 条就是完整规格：

```
source add · ingest · reconcile --against|--pending|--apply · validate · commit
index build · keystat · get · view --as-of
entry axes|find|nominate|build · findability misses|eval
```

`resourcify.md` 其余 800 行是「这 14 条必须拒绝做什么」的理由。
**不先写 `protocol/*.md`** —— 在有第二个实现者之前它没有读者。

## 四刀

- **刀 0** `git init`。八条不变量里有三条要跑全量回填，现在没有可回滚基线。
- ✅ **刀 1 · 跑通一次 ingest** — `source add` / `ingest` / `reconcile --against` / `validate` / `commit` / `index build` / `keystat` / `get`。
  验收：拿 book-mcp 的 figure + segment 跑一遍。**预期大面积不过**（provenance / status / sourceId 全缺）—— 那是差距报告，不是失败。
- ✅ **刀 2 · 伴随信息与 serve** — I4 / I5 / S1–S5、L0 `source` + `validity`、L4 三种边、`view --as-of`、`reconcile --pending|--apply`。
  **没有任何现有实现覆盖这一层**，框架的名字在这里才立住。
  §12.1「关系一变要失效哪些缓存，没答」→ 本仓的答案：**不缓存**，闭包在 `commit` 时物化成派生文件，整层可重建。入口层已经用这个招，闭包用同一个。
  跑真数据炸出两条盘上规则（都是「全绿但产物错」那一类）：`commit` 必须给已注销的留档（否则引用方看到的是「从来不存在」而不是「已被取代」）；已注销的不参加对账（否则裁定过的每轮重进队列，人会开始整批滑过）。
- ✅ **刀 3 · 可达性** — `entry *` / `findability *`。唯一有量化指标的一层；eval set 就是 `model-scenarios` 那张场景表。
- ✅ **刀 6 · 支持性系统（§10）** — 事实不进注册表：两条通路分开、两个队列分开、分析器没有直接写权限。`kg sweep` 要跟着**旧取值**找（正文里印的常常不是主体，是取值），而这正好落在 §10.3.3 的实体解析上 —— 所以它永远产提名。
- ✅ **刀 5 · 独立 serve** — `resourcify serve`（REST，零依赖，core 自带）+ `@kedge-agentic/resourcify-mcp`（MCP，SDK 在独立包里，core 保持零依赖）。两个门面读**同一条路径**（`openRegistry`）—— 分两条的话伴随信息会在其中一条上悄悄缺席。这一刀顺带把 I7 落了。
- **刀 4 · skill 落位与两侧 fixtures** — skill 从 `raw/` 搬进 `skills/`，CLI 与 skill 里写的命令对齐（`--from` / `--source` / `--fixtures` / `--set` / `--sample <目录>`），`fixtures/sop-step/` 样板，`test/skills.test.ts` 钉住两边不再漂。
  **刻意没做两样**，理由写在这里免得以后当成漏了：
  - **MCP 绑定** —— `explore` 自己写着「不做专门的下潜接口，`ls`/`grep`/读文件那一套直接可用」。文件系统就是绑定；而 ccaas 的 `resource-nest` 已经有一份 MCP 面。再写一份要拉进运行时依赖，换来的是同一份数据的第二个门面。有托管需求时再做。
  - **`protocol/*.md` 散文与 `versioning.md`** —— 在有第二个实现者之前没有读者。今天的可执行规格是 `fixtures/` 加七个测试套件；「兼容」这两个字的定义已经有了，只是还没写成散文。

## v1 砍掉的

- ~~**§10 支持性系统 / KG** — 整节延后~~ → ✅ **刀 6 做了**。三个接口（变更订阅 / 提名入口 / advisory 槽）、最小 KG（事实带时效与证据）、`asserts` 与 `mentions` 声明。§12.11「KG 谁来维护没有答案」这条**仍然没答** —— 框架只保证治理形状（不静默覆盖、旧事实注销加取代边、来源随字段走），谁去录事实是实例的事。
- **`protocol/*.md` 散文** — schema + fixtures 先行。
- **fixtures 不预先写满** — 照 §9 教训 2：只保留在真实坏数据上报过警的检查。一上来写 50 条永远为真的检查等于没有检查。
- **D01–D19 里的 16 条** — 只有 D19（规则真源）、D10（provenance 放哪）、D03（指纹参与字段写在哪）挡得住刀 1，其余碰到再裁。

## 八条不变量实到哪

| | | 落在哪 |
|---|---|---|
| I1 引用只认 `id` | ✅ | `mintId` · `isMintedId` · V02 |
| I2 位置是配对键 | ✅ | `composeKey` / `parseKey` · `keystat` 撞键与分隔符统计 |
| I3 内容变化可检出且不改身份 | ✅ | `fingerprintOf`（点号路径 + `:n4`）· 对账「已修订沿用原 id」。输入不在条目里的（真实语料里有两种）声明成 `external`，框架**明说没验**，不静默算一个 |
| I4 读到一条就拿到现行状态 | ✅ | `get` 返回 `{entry, companion}` · 闭包末端 · 祖先继承 |
| I5 不能自动的必须出声 | ✅ | 对账退出码 2 · 冲突并列 · `not-covered` / `not-found` |
| I6 来源随字段走 | ✅ | `provenance` 逐字段 · 闭表 · V06 |
| I7 隔离做在类型上 | ✅ | `openRegistry(root, {kinds})` —— **挂载范围 = 一个 serve 实例**。范围外回 `out-of-scope` 而不是 `not-found` |
| **I8 完整性双向可查** | ⚠ | 正向做了（`source` 字节指纹 · V05 `sourceId` 必填 · V07 指向已登记的 source）；**反向检查没做**（「产物里有没有原件里没有的东西」要拿原件比对，而取原文是判据的事）；`covered` / `uncovered[]` 的覆盖记录也还没落 |

**I7 是独立 serve 起来之后才有形状的。** 之前标「没做」，理由是「挂载范围这个概念还不存在」——
接进 ccaas 时挂载范围是宿主的事；独立 serve 之后，**服务实例本身就是挂载范围**，
`--kinds` 就是它。学生用书一个实例、答案册另一个，想混也混不了（D06 建议的正是这条）。

剩下的一条**不是漏了，是没做**：

- **I8 的反向那一半**是 §9 教训 3 那条（整类图形消失 22 张而检查全绿）真正的解药，代价是要把原件的正文取出来比对 —— 而取正文是判据。框架能做的是**记账**（`extent` / `produced` / `covered` / `uncovered[]` 带理由），验证那一步要判据交数。这是下一刀最该做的事。

## 盘面(2026-09 按 clean architecture 重组之后)

```
src/domain/      纯规则:kind · entry · reconcile · companion · validate · adjudicate · findability · facts · support
src/store/       持久化端口 Store 与唯一实现 FsStore(盘上布局只在 fs.ts)
src/app/         用例:query(共用读路径)· ingest · adjudicate · findability · facts
src/cli/ http/   适配器:argv / HTTP → 用例 → 打印
test/layering.test.ts   两条硬规则:每个源文件 ≤ 500 行;依赖只能向内
test/conformance.ts     与 ccaas resource-core 逐项比对 —— 三份实现漂了当场炸
```

盘上的注册表形态（`explore` 直接 `ls`/`grep` 这一套）：

```
registry/
  kinds.json                    这个实例产哪几种
  <kind>/entries/<key 首段>.json  条目全文
  <kind>/index/<key 首段>.tsv     第一列 id · 第二列 key · 正文不在索引里
```
