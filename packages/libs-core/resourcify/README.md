# @kedge-agentic/resourcify

框架本体 + `resourcify` CLI。**零运行时依赖，framework-free** —— 宿主框架的绑定（NestJS 等）
由消费方在自己的仓库里维护，只依赖这个包的公开 API。

完整说明在[仓库根 README](../../../README.zh.md)，协议在 [`docs/protocol.md`](../../../docs/protocol.md)，
代码结构在 [`docs/architecture.md`](../../../docs/architecture.md)，例子在 [`examples/`](../../../examples/)。

```bash
npm run build && npm test
node dist/cli/main.js       # 命令一览
```

## 这里面有什么

四层,依赖单向。`test/layering.test.ts` 钉着两条硬规则:**每个源文件不超过 500 行**;
**依赖只能向内**(domain 不碰 node:*、不认识别的层;app 只认端口;只有 `store/fs.ts` 碰文件系统)。

```
src/
  domain/        纯规则。输入数据、输出数据,没有 I/O、没有全局状态
    kind.ts        Kinds(一个值,不是全局)· I1 id · I2 key · I3 fingerprint
    entry.ts       Entry · Candidate · provenance 闭表
    reconcile.ts   对账四态。unmatched 非空即挡住流程
    companion.ts   I4 / I5 / S1–S4:关系、闭包、伴随信息、现行视图;已注销留档、不进索引
    validate.ts    验收 V01–V07 与两侧 fixtures
    adjudicate.ts  待裁定队列:呈现、裁定 —— 不替人决定
    findability.ts §11 入口层:find · eval 三个指标 · 未命中聚堆
    facts.ts       §10 最小 KG:事实带时效与证据,旧的注销加取代边
    support.ts     §10.4 三个接口的契约:变更、提名、advisory 反查
  store/
    store.ts       持久化端口 Store(Doc / Log 两种形状,**全部异步**)
    layout.ts      与后端无关的分片与索引行 —— index:// 的 URI 由它定
    fs.ts          文件系统实现:盘上布局只在这一个文件里
    memory.ts      内存实现:用例测试不落盘,也证明端口与后端无关
  app/           用例。输入参数、输出结果对象;要人判断的抛 Blocked(退出码 2)
    query.ts       openRegistry —— CLI / REST / MCP / Nest 共用的那条读路径,挂载范围在这里落
    ingest.ts      source add · ingest · reconcile · validate · commit · index build · keystat
    adjudicate.ts  pending / apply
    findability.ts entry * · findability *
    facts.ts       kg * · nominate * · changes
  cli/           argv → 用例 → 打印。规则一条都不在这里
  http/          node:http 门面,零依赖
  open.ts        组合根:根目录 → FsStore → Context
```

## 换一个存储后端

端口是异步的,所以对象存储(R2 / S3)与数据库能实现它。步骤只有两步:照 `store/store.ts`
写一个类;把它加进 `test/store.test.ts` 的后端表 —— 那份契约测试就是验收,过了就能接进
`createContext(store)`。已知天花板:`openRegistry` 每次整读挂载范围内的全部条目,远端后端
要先量,再决定是否给 `entries(kind)` 加按 id / key 前缀的定点读取。

`fixtures/sop-step/` 是两侧样本的样板 —— `fail/` 一条都没有时命令直接失败,
因为只验「应通过」的检查可能永远为真。
