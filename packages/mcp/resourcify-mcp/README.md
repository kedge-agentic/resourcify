# @kedge-agentic/resourcify-mcp

resourcify 的 stdio MCP 服务，提供资源发现、读取与本地事实查询。

```json
{
  "mcpServers": {
    "resourcify": {
      "command": "npx",
      "args": ["resourcify-mcp", "--registry", "/srv/registry", "--kinds", "sop-stage,sop-step"]
    }
  }
}
```

## 资源与工具

| 接口 | 用途 |
|---|---|
| index://<kind>/<路径>.tsv | 按 key 分层的只读索引；第一列为资源 ID |
| resource://{kind}/{id} | 资源正文与 companion；URI 中的 kind 须与条目一致 |
| find | 场景入口、别名及索引匹配；区分 not-covered 与 not-found |
| view | 按当前关系组织容器，并按日期过滤有效性 |
| current-value | 指定日期的本地事实；不调用远程提供方 |

索引列表及直接读取遵守挂载范围。本地事实仅在证据资源可访问时返回；须挂载所需证据的 kind。用户身份、租户隔离和外部权限传递由宿主与部署方案负责。

## 场景核查

资源命中不等于场景完成。按 external 契约确定是否需要外部事实、关系、交易或其他业务状态，并核对实体、有效期、核验时间与证据版本。缺少 advisory 不取消必需核查；外部服务失败留下未完成结论。

view 使用当前正文和关系，不重建完整历史快照。current-value 只适用于场景明确由本地事实库维护的事实；远程能力须通过宿主已接入的 provider 调用。

## 验证

从仓库根目录执行 npm run build 与 npm test。协议测试使用实际 MCP 客户端，覆盖资源发现、读取、工具及未挂载证据的访问限制。
