# 代码结构与验证

## 四个包

| 包 | 职责 | 运行时依赖 |
|---|---|---|
| `@kedge-agentic/resourcify` | 核心：领域规则、存储端口、用例、CLI、REST | 无 |
| `@kedge-agentic/resourcify-mcp` | 标准 MCP 服务 | MCP SDK、zod |
| `@kedge-agentic/resourcify-skills` | 七个 `SKILL.md` | 无 |
| `@kedge-agentic/dsh-resourcify` | DeepSeek Harness bundle | dsh 的包（peer） |

前三个在 npm workspace 里；dsh bundle 用 pnpm 单独安装，不进 workspace。原因是实测的：dsh 的包在 npm 下 peer 依赖解析失败，在 pnpm 下能装。孤岛的好处是 dsh 预览版的版本波动不影响根目录的 `npm install` 与 `npm test`。宿主框架的绑定（NestJS 等）不在这个仓库里，由各消费方自己维护。

## 核心包分四层

```
packages/libs-core/resourcify/src/
  domain/        纯规则。输入数据、输出数据，没有 I/O、没有全局状态
    kind.ts        Kinds（一个值，不是全局）· id · key · fingerprint
    entry.ts       Entry · Candidate · provenance 闭表
    reconcile.ts   对账四态
    companion.ts   关系、闭包、伴随信息、现行视图；已注销留档、不进索引
    validate.ts    验收 V01–V07 与两侧 fixtures
    adjudicate.ts  待裁定队列的呈现与裁定
    findability.ts 入口层：find · 三个指标 · 未命中聚堆
    facts.ts       事实：带时效与证据，旧的注销加取代边
    support.ts     变更、提名、警示反查
  store/
    store.ts       持久化端口 Store（异步；Doc / Log 两种形状）
    layout.ts      与后端无关的分片与索引行
    fs.ts          文件系统实现
    memory.ts      内存实现
  app/           用例。输入参数、输出结果对象；要人判断的抛 Blocked
    query.ts       openRegistry：所有门面共用的读路径，挂载范围只在这里判
    ingest.ts      source add · ingest · reconcile · validate · commit · index build · keystat
    adjudicate.ts  pending / apply
    findability.ts entry * · findability *
    facts.ts       kg * · nominate * · changes
  cli/           argv → 用例 → 打印
  http/          node:http 门面
  open.ts        组合根：根目录 → FsStore → Context
```

依赖只能向内：`domain` 不 import `node:*`、不认识别的层；`app` 只认端口，不 import 任何具体的 store 实现；只有 `store/fs.ts` 碰文件系统；整个包没有任何非 node 内置的运行时 import。

### 两条硬规则，由测试强制

`test/layering.test.ts` 钉着：**每个源文件不超过 500 行**（含测试），超了就拆，不许调阈值；**依赖方向**如上。规则写在测试里而不是文档里，是因为写在文档里的规则会漂。

### `Kinds` 是一个值

类型声明不是模块级全局：谁打开注册表谁持有一份 `Kinds`，import 任何文件都没有副作用。同一份 `Kinds` 里改口要抛，两份声明就是两个真源。事实与实体的 id 前缀 `fact`、`ent` 是保留的。

### 存储端口是异步的

`Store` 接口全部返回 Promise。文件系统今天是同步实现，但对象存储与数据库做不到同步，端口的形状要让它们能实现，这一步先于任何第二个后端。两种形状就够了：`Doc<T>` 整读整写的一份文档，`Log<T>` 只追加的一条流水。

要接一个新后端：照 `store/store.ts` 写一个类，加进 `test/store.test.ts` 的后端表。那份契约测试在文件系统与内存两个后端上各跑一遍，过了就能交给 `createContext(store)`。已知天花板：`openRegistry` 每次整读挂载范围内的全部条目，远端后端要先量，再决定是否给 `entries(kind)` 加按 id 或 key 前缀的定点读取。

### 一条读路径

`openRegistry(root, { kinds })` 返回的门面是 CLI、REST、MCP、dsh、任何宿主绑定共用的读路径。分两条读路径的话，伴随信息会在其中一条上悄悄缺席：数据全对，消费方仍然拿到过期答案。挂载范围也只在这里落：条目、索引、事实、变更、提名全部按同一个范围过滤，门面上没有第二处判断。每次调用整读一遍，不缓存：缓存要答「哪些写会让哪些缓存失效」，而闭包那边已经用「不缓存、写时整层物化」回答过一次。

### 用例的纪律

`app/` 里的函数不 console、不 `process.exit`、不碰文件系统。输入是参数，输出是结果对象；要人判断的地方抛 `Blocked`，CLI 翻成退出码 2；其余错误抛普通 `Error`，退出码 1。所以 REST、MCP、dsh 拿到的是同一套用例，而不是各自复制的一份。

## 验证

```bash
npm run build && npm run typecheck && npm test      # 核心与 MCP
npm run test:dsh                                     # dsh bundle（pnpm）
node docs/review-check.mjs                           # 评审回归
```

| 测试 | 覆盖 |
|---|---|
| `kind.test.ts` | 身份三件套的两侧 fixtures：段位文法、空段、分隔符、指纹口径、来源闭表 |
| `store.test.ts` | 存储契约，文件系统与内存各跑一遍；已注销留档、不进索引；分片 |
| `serve.test.ts` | S1 到 S4：闭包、层级继承、冲突标记、现行视图、生效期 |
| `findability.test.ts` | 四条检索路径、S5 空结果形态、三个指标 |
| `kg.test.ts` | 设立性与提及性、事实时效与取代、反查、提名排序 |
| `gates.test.ts` | 两道写盘门禁：对账挡着时 commit 不写盘；已铸未提交的 id 不重铸 |
| `http.test.ts` | 挂载范围、状态码、§10.4 三个接口、路径关死、端口被占时出声 |
| `mcp.test.ts` | 用真的 MCP 客户端连一次：索引发现、解引用、工具、范围外证据 |
| `skills.test.ts` | 七个 skill 里调的每条命令都在 CLI 里；不出现宿主专有特性 |
| `examples.test.ts` | 自带语料的五个示例脚本真跑一遍，跑完不留后台进程 |
| `layering.test.ts` | 500 行上限与依赖方向 |
| `conformance.test.ts` | 与两套既有实现（一套 TypeScript、一套 Python）逐条比对身份算法。设 `CCAAS_RESOURCE_CORE`、`BOOK_MCP_RESOURCE_CORE` 时运行，否则跳过 |
| `corpus.test.ts` | 在一个私有教材语料上逐条重算指纹。设 `BOOK_MCP` 时运行，否则跳过 |

示例采用真跑而不是静态检查，因为这类问题连续几次没被静态检查发现：变量后紧跟全角字符、写死端口、辅助函数定义在使用之后。它们的共同点是只在干净环境实际运行时才现形。

`docs/review-check.mjs` 复现一次工程评审里的五项问题（索引读取越过挂载范围、事实与支持性接口未继承范围、commit 绕过验收、未生效子项进入视图、有限区间的旧事实被取代后仍返回），断言的是修复后的期望行为。

### 三份实现的一致性

身份算法在不同代码库里有三份实现。它们发生偏离时不会有任何引用断掉、也不会有任何检查变红：指纹算错只是「对账全线报改过」，key 拼错只是「悄悄指向另一条真实存在的资源」。所以 `conformance.test.ts` 不是加分项，是「本仓自带独立实现」这个决定的成立条件。两个对面都是可选依赖：找不到就跳过并说明，找得到而对不上当场炸。
