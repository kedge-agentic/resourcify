# 代码地图

## 包

| 包 | 职责 | 运行时依赖 |
|---|---|---|
| `@kedge-agentic/resourcify` | 核心：描述资源与维护版本。领域规则、存储端口、用例、CLI、插件加载 | 无 |
| `@kedge-agentic/resourcify-facts` | 插件：事实库（`kg …`、`nominate …`） | 核心（peer） |
| `@kedge-agentic/resourcify-findability` | 插件：入口层与覆盖声明（`entry …`、`findability …`） | 核心（peer） |
| `@kedge-agentic/resourcify-proposals` | 插件：变更提案（`proposals`） | 核心（peer）、事实库、入口层 |
| `@kedge-agentic/resourcify-gateway` | 插件：REST 门面（`serve`） | 核心与提案（peer）、事实库、入口层 |
| `@kedge-agentic/resourcify-mcp` | 标准 MCP 服务 | 核心、事实库、入口层、提案、MCP SDK、zod |
| `@kedge-agentic/resourcify-skills` | 九个 `SKILL.md` | 无 |
| `@kedge-agentic/dsh-resourcify` | DeepSeek Harness bundle | dsh 的包（peer） |

插件在 `packages/side/` 下，由注册表清单 `resourcify.json` 的 `plugins` 声明，命令挂到 `resourcify` 下；核心不引用任何插件。插件读取核心 `openRegistry` 的结果，不另行判断挂载范围。除 dsh bundle 外，其余各包都在 npm workspace 中；dsh bundle 使用 pnpm 单独安装，不进入 workspace。dsh 的包在 npm 下无法完成 peer 依赖解析，而 pnpm 可以；单独安装也使 dsh 预览版的版本变动不影响根目录的 `npm install` 与 `npm test`。宿主框架的绑定（NestJS 等）不在本仓库中，由各消费方维护。

## 核心包的分层

```
packages/libs-core/resourcify/src/
  domain/        纯规则：输入数据，输出数据，无 I/O、无全局状态
    kind.ts        Kinds（一个值）· id · key · fingerprint
    entry.ts       Entry · Candidate · provenance 闭表 · compareKey · indexEntries（按 kind + key 查找）
    reconcile.ts   对账四态
    companion.ts   关系、闭包、伴随信息、现行视图；已注销条目的保留与索引排除
    validate.ts    验收 V01 至 V10 与两侧样本
    adjudicate.ts  待裁定队列的呈现与裁定
    version.ts     版本：版本 id（ver_ + ULID）、版本记录、变化范围
    ref.ts         引用的写法与解析结果的形状；needsAttention
    fields.ts      资源描述：字段、单元、表现形式
    date.ts        日期写法
    support.ts     变更记录与警示槽位
    manifest.ts    注册表清单：指纹版本与插件声明
    template.ts    init 的起步模板
    migrate.ts     类型声明变更的分级
  store/
    store.ts       持久化端口 Store（异步；Doc 与 Log 两种形状）
    layout.ts      与后端无关的分片与索引行
    fs.ts          文件系统实现
    memory.ts      内存实现
    versioned.ts   条目写入的版本记录：先追加 <kind>/history.jsonl，再写条目；两个实现共用
  app/           用例：输入参数，输出结果对象；需要人工裁定时抛出 Blocked
    query.ts       openRegistry：所有门面共用的读取路径，挂载范围在此判断；get · view · resolve · history · changes
    ingest.ts      source add · ingest · reconcile · validate · commit · index build · keystat
    adjudicate.ts  pending / apply
    status.ts      注销与取代的状态记账
    context.ts     Context · Blocked · withLock（所有写入用例在写锁内执行）
    capture.ts     add · retire（人工单条写入）
    migrate.ts     migrate：计划与应用
    describe.ts    describe
    audit.ts       audit
    inbox.ts       inbox · inbox dismiss
  workspace/     注册表在哪：init、registry list / use、解析顺序（第二个文件系统适配器）
  demo/          示范语料与种子（第三个文件系统适配器）
  cli/           argv → 用例 → 输出；plugin.ts 加载清单中声明的插件
  open.ts        组合根：根目录 → FsStore → Context
```

依赖方向只能向内：`domain` 不引用 `node:*` 与其他层；`app` 只引用存储端口，不引用任何具体的存储实现；只有 `store/fs.ts`、`workspace/`、`demo/` 与 `cli/` 访问文件系统；整个包没有任何非 Node 内置的运行时依赖。

### 两条由测试强制的规则

`test/layering.test.ts` 检查：每个源文件（含测试）不超过 500 行；依赖方向如上。超出时拆分文件，不调整阈值。

### `Kinds` 是一个值

类型声明不是模块级全局变量：打开注册表的一方持有一份 `Kinds`，引用任何模块都没有副作用。同一份 `Kinds` 内改口报错。事实、实体与提案的 id 前缀 `fact`、`ent`、`prop` 由框架保留。

### 存储端口是异步的

`Store` 接口的所有方法返回 Promise。文件系统实现内部同步，但对象存储与数据库无法同步实现，端口形状需要让它们能够实现。两种形状：`Doc<T>` 整读整写的文档，`Log<T>` 只追加的记录流。文件系统实现的写入是原子的：单个文件先写临时文件再 rename；条目与索引目录先完整写入 `<目录>.next`，再切换，切换中断时读者读取 `<目录>.prev`。读者不取写锁，与切换并发时可能在列出文件名之后遇到目录被改名；读取一个目录时在前后比对目录的 inode，中途出现 ENOENT 或 inode 改变就重读，因此单个目录读到的总是某一次写入的完整内容。不保证跨文件一致：条目目录、索引目录、闭包、伴随信息分别读取，一次请求可能读到条目的新版本与闭包的旧版本。

接入新后端：实现 `store/store.ts` 中的接口，并将其加入 `test/store.test.ts` 的后端列表。该契约测试在文件系统与内存两个后端上各运行一遍。已知限制：`openRegistry` 每次读取挂载范围内的全部条目；远端后端需要先测量，再决定是否为 `entries(kind)` 增加按 id 或 key 前缀的定点读取。

### 一条读取路径

`openRegistry(root, { kinds })` 返回的门面是 CLI、REST、MCP、dsh 以及宿主绑定共用的读取路径。挂载范围只在这里判断：条目、索引、变更与版本历史按同一个范围过滤；插件的事实、候选与入口层依据它给出的 `evidenceIds` 与条目过滤。每次调用重新读取，不缓存；传递闭包在写入时整层物化，关系变更时整层重算。

### 用例的约束

`app/` 中的函数不输出到控制台、不调用 `process.exit`、不访问文件系统。所有写入用例经由 `withLock` 在写锁内执行；持锁期间调用其他写入用例时传入带锁的上下文，不重复取锁。输入是参数，输出是结果对象；需要人工裁定时抛出 `Blocked`，CLI 转换为退出码 2；其他错误抛出 `Error`，退出码 1。插件、REST、MCP、dsh 使用同一套用例。

### 版本

对象 id 永久不变。条目记录的任何变化都由存储层追加一条版本记录，版本 id 为 `ver_` 加 ULID。`<kind>/history.jsonl` 只追加，是事实之源；条目文件是现行视图。调用方不提供版本 id。

## 验证

见 [testing.md](testing.md)。
