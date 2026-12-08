# 注册表格式

本页定义实例提供的声明文件、候选文件，以及注册表在存储中的布局和各类文件的格式。文件系统之外的存储后端使用相同的逻辑路径。

## resourcify.json

注册表清单。自描述，随数据一起搬移。

```jsonc
{
  "schema": "resourcify/registry/1",
  "name": "default",                    // 位于 registries/ 下时与目录名一致；任意路径上的注册表没有名称
  "createdAt": "2026-09-15",
  "storage": { "kind": "local", "path": "." },
  "fingerprintVersion": 1,
  "core": "0.1.0"
}
```

| 字段 | 含义 |
|---|---|
| `schema` | 固定为 `resourcify/registry/1` |
| `name` | 名称，只是 `registries/` 下的目录名。任意路径上的注册表没有名称 |
| `storage` | 存储后端。远端形态在同一字段扩展；**凭据不写入清单**，只写钥匙串条目或环境变量名的引用 |
| `fingerprintVersion` | 指纹算法的版本。**版本记录在这里，不写进指纹的值**：值一旦改变格式，验收会逐条失败，对账会把整库判定为已修订 |
| `core` | 创建时的核心包版本，仅供排查问题 |

**清单缺失不影响任何既有行为。** 没有清单的注册表按第 1 版指纹处理，照常读写。对这样的目录运行 `resourcify init` 只补写清单，不触碰类型声明与数据。清单的唯一硬性作用是让「当前目录就是注册表」这条解析规则可以生效，见[命令行](cli.md)。

读取时遇到本实现不支持的版本必须阻断。继续读取的表现是整库被判定为已修订，而原因不会出现在任何地方。

## kinds.json

```jsonc
{
  "source":    { "prefix": "src", "position": { "segments": ["体系", "文号"] },
                 "fingerprint": { "fields": ["data.locator"] },
                 "asserts": ["role-holder"] },
  "sop-stage": { "prefix": "stg", "position": { "segments": ["流程", "阶段"] },
                 "fingerprint": { "fields": ["title"] },
                 "fields": { "steps": { "description": "这一阶段的操作步骤",
                                        "unit": "sop-step", "forms": [{ "format": "text/plain" }] } } },
  "sop-step":  { "prefix": "sop", "position": { "segments": ["流程", "阶段", "步"] },
                 "fingerprint": { "fields": ["data.text"] },
                 "mentions": ["role-holder"] }
}
```

| 字段 | 含义 |
|---|---|
| `prefix` | id 前缀。小写字母开头，只含小写字母与数字。识别 kind 的唯一线索，不能共用；`fact`、`ent` 由框架保留 |
| `position.segments` | `key` 的段位，定长。`lastOptional: true` 时末段可选 |
| `fingerprint.fields` | 参与指纹的字段，点号路径；`:n4` 后缀将数字格式化为 4 位小数 |
| `fingerprint.external` | 指纹输入不在条目中时写明口径。框架不计算、不校验，候选记录必须自带 `fingerprint` |
| `conflictPolicy` | 只接受 `none`，可省略。冲突一律交由人工裁定；`latest-effective` 已删除，声明它时整份拒绝 |
| `fields` | 资源描述：这一种条目可以取到哪些字段。字段名 → 字段声明，见下文 |
| 其余各项 | 归插件所有，例如事实库插件的 `asserts`（该 kind 能设立哪些事实属性）与 `mentions`（参与哪些事实属性的反查）。核心原样保存、原样返回，不解释、不校验其含义，`describe` 不显示，迁移时一律按安全处理。含义与形状检查由声明它的插件负责（事实库插件：`resourcify kg kinds`），见 [facts.md](facts.md) |

同一份声明重复注册幂等；同名 kind 使用不同声明时报错，插件拥有的项的取值不同也算不同的声明。`fields` 的书写顺序不影响是否为同一份声明。

### 资源描述 `fields`

一种 kind 声明了 `fields`，它的每一条条目就是一个可以被描述的资源。例如一册教材有配图、陈述两个字段：

```jsonc
"textbook": {
  "prefix": "edt", "position": { "segments": ["套系", "册"] },
  "fingerprint": { "fields": ["title"] },
  "fields": {
    "figures":    { "description": "书中的配图", "unit": "textbook-figure", "granularity": ["图"],
                    "forms": [{ "format": "image/jpeg", "content": "data.ref" },
                              { "format": "text/plain", "content": "description", "derived": true }],
                    "locator": "page-rect" },
    "statements": { "description": "可以引用的教材陈述", "unit": "textbook-statement",
                    "forms": [{ "format": "text/markdown", "content": "data.text" }],
                    "locator": "page-quote" }
  }
}
```

| 字段 | 含义 |
|---|---|
| `description` | 这个字段是什么，写给 Agent 看。必填 |
| `unit` | 字段里的单元属于哪种 kind。必填，必须已声明，不能是资源自身 |
| `granularity` | 可以按哪几级取，例如 `["单元", "章", "节"]`。只是说明，框架不据此计算 |
| `forms` | 单元可以取到的表现形式，至少一种，见下文。必填 |
| `locator` | 单元在原件中的位置用哪种方式表示。闭表：`page-rect` / `page-quote` / `char-range` / `time-range` / `table-cell` |

**一个单元可以有几种表现形式。** 一张插图可以是裁切出的图像文件，也可以是一段描述图像的文字；一个反应式可以是排版前的 LaTeX，也可以是排版后的图像。`forms` 按顺序列出每一种，每一种写三项：

| 项 | 含义 |
|---|---|
| `format` | 媒体类型，或实例自己约定的词。带标记的文字写明标记格式，例如 `text/markdown`，不写成 `text/plain`。必填 |
| `content` | 单元条目里哪一项存放这种形式的内容或站内引用，点号路径，例如 `data.text`、`data.ref`。只有一种形式时可以不写；有几种形式时每一种都要写，且不能重复 |
| `derived` | 由程序或模型从原件产生，而不是原件上的内容：模型写的图片说明、识别文字、转写、译文。可能有错，Agent 用它选择和查找，不作原文引用。默认 `false` |

原件上的区域不是一种表现形式，由定位值给出。有生成源时（公式的 LaTeX、表格的单元格、流程图的源码），优先把生成源声明为一种形式，指纹也按生成源计算：渲染结果随排版程序、字体、分辨率变化，计入指纹会误报修订。取用时，主要内容是第一种非派生、声明了位置的形式（search/fetch 外壳的 `text` 即取自它）。旧写法 `format`、`content` 写在字段上的，注册时整份拒绝。

**框架只说明内容在哪里，不读取也不返回字节。** 格式为文件时，`content` 指向的值是站内能解析的引用，例如相对于册目录的 `fig/7ff3.jpg`，不是 http 地址。注册表随仓库提交，而字节在不在、从哪个路径对外提供，是每个部署各自的事：写进 http 地址，注册表就绑定在一个部署上，换一个部署便全部失效。宿主按 id 或这个引用找到字节，再按自己的路由对外提供（例如为了 markdown 能直接显示图片，给出 `/api/<kind>/<id>` 这样的站内路径）；能否取到、要不要鉴权、怎么裁剪，也由宿主决定。声明了 `content` 时，验收（V09）要求每一条单元在这个位置上有值：原件上的形式缺值报错，派生的形式缺值只警告。验收（V10）还检查派生标记是否与单元逐项的 `provenance` 一致（声明为派生却标为 `printed`，或标为 `derived`、`model:*` 却没有声明为派生），以及指纹的输入是否包含派生的形式，两者都只警告。

**字段的每个单元都逐条登记为条目。** 数量、`list`、定位、取代都依据登记的条目，不另设一套「只报数量」的机制。页面图像也是如此：每一页登记一条，key 为「资源 key + 页」。没有登记的单元，描述里数不到，`list` 也列不出。

**单元按 key 前缀归属到资源。** 单元条目的 key 以「资源 key + 分隔符」开头，就属于这个资源。归属只比较 key 的取值，不看段位名称，因此单元 kind 的段位可以与资源用不同的名称。由此得出三条注册时的检查，任何一条不成立，整份 kinds.json 拒绝加载：

- 资源 kind 必须有段位，且末段不能可选。可选的末段会让「哪些 key 以它开头」有两种答案。
- 单元 kind 的最少段数必须多于资源 kind 的段数，否则没有任何单元能归属到资源下。
- 字段名不能包含 key 分隔符，`locator` 必须在闭表中。
- 同一种单元只能有一种定位方案和一组表现形式。两个字段以同一种单元声明了不同的 `locator` 或 `forms` 时拒绝。

**一个单元只有一个 key，key 跟随引用与浏览所依据的结构。** 有些单元同时属于两种结构：一张插图属于某一节，又印在某一页上。key 按节写（`…/U01/C02/S03/f1`），页码和矩形写进定位值；不要按页写 key、再把所属的节记在 `data` 里。按页写时，节的 key 不是插图 key 的前缀，节就列不出自己的插图，向上移动也到不了节，同一份描述里出现两种表示上级的方式。录音中的发言片段（属于议题，位于时间区间）、合同条款（属于章，印在扫描页上）同理。

**定位值写在单元条目的 `sources[]` 里**，与它所指的那一份原件放在一起；不写在 `data` 里，因为原件条目的 `data.locator` 记录的是获取方式。一个单元来自两份原件时，各有各的位置。验收（V08）按方案检查形状：

| 方案 | 形状 |
|---|---|
| `page-quote` | `{ "page": 正整数, "prefix"?: 非空字符串, "suffix"?: 非空字符串 }`。页面上的文字单元用它：页码加原文，前端在这一页的文字层中搜索原文并高亮。原文取自第一种非派生、声明了 `content` 的文字形式（没有时取第一种文字形式），不另存 `exact`，因此声明 `page-quote` 的字段必须有这样一种形式。原文是 `text/markdown` 等带标记的格式时，先去掉标记再搜索：页面的文字层中没有标记。同一页上有相同的文字时，附带前后几个字区分 |
| `page-rect` | `{ "page": 正整数, "rect": [x0, y0, x1, y1] }`，或 `{ "page": 正整数, "rects": [[x0, y0, x1, y1], …] }`。页面上的非文字内容（插图、作答区域）用它，没有可靠文字层的扫描页上的文字也用它。一个矩形写 `rect`，几个不相连的部分写 `rects`，两者只给一个。坐标按页面归一化到 0 至 1，`x0 < x1`，`y0 < y1`。跨页的单元在 `sources[]` 中每页写一项 |
| `char-range` | `{ "start": 非负整数, "end": 非负整数 }`，`start < end` |
| `time-range` | `{ "start": 秒, "end": 秒 }`，非负数，`start < end` |
| `table-cell` | `{ "row": 非负整数, "col": 非负整数, "sheet"?: 非空字符串 }` |

```jsonc
// 插图
"sources": [{ "sourceId": "src_…", "locator": { "page": 11, "rect": [0, 0, 0.25, 0.485] } }]
// 陈述：原文取自 data.text
"sources": [{ "sourceId": "src_…", "locator": { "page": 36 } }]
```

**容器关系也由 `fields` 推出。** A 有一个以 B 为单元的字段，A 就是 B 的容器；B 又是 C 的容器时，A 也是 C 的容器。祖先被整体取代时子项的继承（S3）、现行视图的直接下级（S4）都只在容器 kind 中查找。段位名称不参与这个判断：上例中 `sop-stage` 不声明 `steps`，阶段被取代时步骤就不会继承，`view` 也列不出步骤。`get` 的结果附带 `containers`，即同一组容器 kind 中沿 key 前缀找到的各级容器，由近及远，供 Agent 向上移动。

增删或修改 `fields` 是安全的迁移：不触碰条目、id、key 与指纹。读取方式见 [CLI](cli.md) 的 `describe <资源 id>` 与 `list <资源 id> <字段>`。

## 候选文件

```jsonc
{ "kind": "sop-step", "extractorVersion": "sop-md/1",
  "records": [
    { "segments": ["跨境退款", "初审", "01"],             // 只提供段值，key 由框架拼接
      "title": "核对订单号、收款账户与下单账户是否一致。",
      "description": "…",
      "data": { "text": "…" },
      "sources": [{ "sourceId": "src_01M2…", "heading": "初审" }],   // 至少包含 sourceId
      "provenance": { "data.text": "printed", "title": "derived" },  // 逐字段来源
      "origin": "退款操作规程-2026.md",                                // 只进入对账报告
      "fingerprint": "…" } ] }                                       // 仅 external 口径的 kind 需要
```

## coverage.json

这个文件由入口层插件 `@kedge-agentic/resourcify-findability` 读写，核心不读取它，`init` 也不再创建它。

```json
{ "scenarios": [
    { "scenario": "<场景原话>", "covered": true, "expectedIds": ["sop_…"] },
    { "scenario": "<场景原话>", "covered": false } ] }
```

`expectedIds` 供评估使用；缺省时命中任意候选即计为命中。

## 目录布局

```
<root>/
  kinds.json                     类型声明
  <kind>/entries/<分片>.json      条目全文；分片路径的前两段即 key 的前两段
  <kind>/history.jsonl           版本历史，只追加
  <kind>/index/<分片>.tsv         索引：id、key、title、fingerprint、version 五列，正文不在其中
  relations.json                 关系层
  marks.json                     伴随信息：状态与警示
  coverage.json                  场景覆盖声明，同时作为评估集（入口层插件）
  kg/store.json                  事实与实体（事实插件）
  entry/nominations.json         入口层候选队列（入口层插件）
  entry/adopted.json             已采纳的入口层候选（入口层插件）
  entry/misses.jsonl             未命中记录（入口层插件）
  _staging/<kind>.json           ingest 的产物：已拼接 key、已计算指纹、未定 id
  _staging/<kind>.resolved.json  已对账的产物，记录对应 staging 的指纹
  _staging/<kind>.minted.json    已生成但未提交的 key → id
  _pending/<kind>.json           内容类待裁定队列
  _pending/facts.json            事实类待裁定队列（事实插件）
  _reports/<kind>-<时间>.md      对账文件（无法配对的记录；新增条目占用已注销条目位置的线索）
  _decisions/<名称>-<时间>.json  裁定记录
  _derived/closure.json          传递闭包，可重建
  _derived/entry.json            入口层，可重建（入口层插件）
  _changes/log.jsonl             变更记录
  _lock                          写锁：持有者、令牌、取得时刻
  _lock.takeover                 接管失效写锁时的短暂标记
```

分片名中的文件系统保留字符替换为 `_`；分片只是存储单位，完整的 key 在条目和索引列中。

文件写入先写同目录的临时文件再 rename。`<kind>/entries` 与 `<kind>/index` 整体替换时，新内容先写入 `<目录>.next`，再切换；切换中断时会留下 `<目录>.prev`，读取方读它，下一次写入先把它放回原位。

## 各类文件的格式

| 文件 | 格式 |
|---|---|
| `<kind>/entries/*.json` | `{ schema: "resourcify/entries/1", kind, extractorVersion, entries: Entry[] }` |
| `<kind>/index/*.tsv` | 首行列名 `id\tkey\ttitle\tfingerprint\tversion`；制表符与换行替换为空格 |
| `relations.json` | `{ schema: "resourcify/relations/1", relations: [{ from, type, to, provenance, basis? }] }` |
| `marks.json` | `{ status?: { [id]: "active" \| "retired" }, advisory?: [{ id, text, provenance, evidence?, at? }], kept?: { [id]: { reason, by?, at?, staging? } }, noSuccessor?: { [id]: { reason?, by?, at?, from? } } }`。`noSuccessor` 记录裁定为废止且无替代的条目，`from` 是废止的生效日期，只在显式给出查询日期时比较。`kept` 记录裁定为 `keep` 的条目；`staging` 是裁定时那一批的 staging 指纹，keep 只对该批有效 |
| `kg/store.json` | `{ schema: "resourcify/kg/1", facts: Fact[], entities: [{ id, name, aliases, provenance }] }` |
| `_staging/<kind>.json` | `{ schema: "resourcify/staging/1", kind, extractorVersion, records: Staged[] }` |
| `_staging/<kind>.resolved.json` | `{ schema: "resourcify/resolved/1", kind, extractorVersion, stagedFingerprint, entries: Entry[] }` |
| `_staging/<kind>.minted.json` | `{ schema: "resourcify/minted/1", kind, ids: { [key]: id } }` |
| `_pending/<kind>.json` | `{ schema: "resourcify/pending/1", kind, at, stagedFingerprint?, items: [{ key, reason, side, entries, nearby }] }` |
| `_pending/facts.json` | `{ schema: "resourcify/fact-queue/1", nominations: [{ n, basis, provenance, evidence, at }] }` |
| `_decisions/*.json` | 内容类：`{ schema: "resourcify/decision/1", kind, by, at, decisions }`；事实类：`{ schema: "resourcify/fact-decision/1", by, at, accepted }` |
| `_derived/closure.json` | `{ schema: "resourcify/closure/1", superseded: { [id]: { target, chain, cycle?, ambiguous? } }, ambiguous: { [id]: id[] }, corrected: { [id]: id[] }, conflicts: { [id]: id[] } }`。`ambiguous` 是有多个直接继任者的条目 |
| `_derived/entry.json` | `{ aliases, axes, entrypoints }` |
| `entry/misses.jsonl` | 每行 `{ purpose, path, result, at }` |
| `<kind>/history.jsonl` | 每行一个版本：`{ at, kind, id, key, version, previous?, scope, fingerprint, entry, batch?, backfill? }`。`version` 是 `ver_` 加 ULID；`scope` 为 `added`、`content`（指纹变化）或 `metadata`（指纹未变、记录的其他字段变化）；`entry` 是这一版的完整记录。条目记录的任何变化都追加一行，回退到旧内容也得到新的版本 id。只追加，不修改。历史出现之前写入的条目在首次写入时补记，带 `backfill: true` |
| `_changes/log.jsonl` | 每行 `{ kind, id, key, what, at, batch?, version?, previous?, scope? }`。新版本写作 `what: "version"`，带新旧版本 id 与 `scope`；`status`、`source-added` 照旧。`added` 与 `fingerprint` 是版本历史出现之前的写法，只出现在旧日志中。`batch` 标识产生它的那一次 commit，重新执行同一次 commit 时不重复追加 |

## 存储端口

以上布局由文件系统实现 `FsStore` 产生。存储端口 `Store` 是异步接口，另有内存实现 `MemoryStore`；对象存储或数据库的实现遵循同一份契约测试。见 [architecture.md](../contributing/architecture.md)。
