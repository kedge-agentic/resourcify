# @kedge-agentic/resourcify-mcp

resourcify 注册表的标准 MCP 服务，stdio 传输。提供索引发现、资源读取、版本历史与本地事实查询。入口层、事实库与变更提案来自对应的插件包，本包直接依赖它们；自述与审计中，入口层的内容放在 `findability` 字段下，事实放在 `facts` 字段下。

## 使用

```json
{
  "mcpServers": {
    "resourcify": {
      "command": "npx",
      "args": ["-y", "@kedge-agentic/resourcify-mcp", "--registry", "/srv/registry", "--kinds", "sop-stage,sop-step"]
    }
  }
}
```

`--kinds` 是挂载范围；不指定时挂载全部已声明的 kind。也可以通过环境变量 `RESOURCIFY_REGISTRY` 指定注册表目录。

| 类型 | 名称 | 说明 |
|---|---|---|
| 资源 | `index://<kind>/<路径>.tsv` | 按 key 分层的只读索引，第一列为资源 id；在资源列表中枚举 |
| 资源模板 | `resource://{kind}/{id}` | 资源正文与伴随信息；kind 与条目不符时报错 |
| 工具 | `describe` | 不给 id 时是注册表自述；给出 id 时是这个资源的描述：每个字段的单元种类、表现形式（`forms`）、定位方式与单元数量 |
| 工具 | `list` | 列出资源某个字段下的单元：id、key、标题，不含正文 |
| 工具 | `find` | 场景入口、别名及索引匹配；区分 `not-covered` 与 `not-found`（入口层插件） |
| 工具 | `resolve` | 一次核对文档中的全部引用（版本核对）：五种状态之一，另带 `version`、`changed`（`content` 或 `metadata`）、`versionNotFound`、`inherited`、`advisory`、`conflict` |
| 工具 | `history` | 不给 `version` 时列出一个对象的全部版本；给出版本 id 时取回那一版的完整记录 |
| 工具 | `view` | 按当前关系组装容器视图；不给 `asOf` 时与日期无关，给出时只按生效期过滤 |
| 工具 | `current-value` | 指定日期的本地事实（事实库插件）；不调用远程提供方 |
| 工具 | `audit`、`inbox` | 定期审计；未归档材料 |
| 工具 | `proposals`、`propose` | 未决提案；提交变更提案（变更提案插件） |

加上 `--shell search-fetch` 时只暴露 `search` 与 `fetch` 两个工具，供只接受这两个工具的客户端接入。`search` 是 `find`，`fetch` 是 `get`，挂载范围照常生效；结果的 `url` 是带版本 id 的 `ref://` 引用。见 [API 参考](../../../docs/reference/api.md#search--fetch-外壳)。

发现依靠索引而不是资源列表：客户端读取索引文件，在其中检索得到 id，再读取资源。索引列表与读取遵守挂载范围；本地事实只在证据资源可访问时返回。

## 实现

服务通过核心包的 `openRegistry` 读取注册表，每次调用重新读取。取数与范围判断都在核心包中，插件视图使用它的结果，本包只做协议转换。

## 已知限制

资源命中不等于场景完成；场景要求的外部核查由宿主执行。`view` 不重建历史快照；某一版的记录用 `history` 按版本 id 取回。远程传输与认证需要另行适配。用户身份、租户隔离与外部权限传递由宿主与部署方案负责。

## 验证

从仓库根目录执行 `npm run build && npm test`。协议测试使用真实的 MCP 客户端。

## 许可

Apache-2.0
