# @kedge-agentic/resourcify-gateway

resourcify 的 REST 门面，作为插件挂到 `resourcify serve`。

网络接口是适配器，不属于核心。核心只描述资源、维护版本，见 [docs/rationale.md](../../../docs/rationale.md#范围描述与版本)。

## 启用

1. 安装本包，与 `@kedge-agentic/resourcify` 放在一起。
2. 在注册表清单中声明插件：

   ```sh
   resourcify init --path <注册表> --plugin @kedge-agentic/resourcify-gateway
   ```

3. 启动服务：

   ```sh
   resourcify serve --port 8787 --kinds a,b --token <t>
   ```

`--kinds` 是挂载范围，给出时不得为空。启动时打印路由清单。

插件路由只在清单声明了对应插件时可用：`/find` 需要 `@kedge-agentic/resourcify-findability`，`/kg/facts` 与 `/nominations` 需要 `@kedge-agentic/resourcify-facts`，`/proposals` 需要 `@kedge-agentic/resourcify-proposals`。未声明时返回 404，正文 `code` 为 `PLUGIN_NOT_DECLARED`，`plugin` 是需要声明的包名。`/describe` 与 `/audit` 只合并已声明插件的部分。

## 版本历史与按版本取回

被引用的每一版都取得回来。经 REST 接入的消费方用以下两个路由取回引用时的那一版：

| 路由 | 返回 |
|---|---|
| `GET /history/<id>` | 全部版本，按时间顺序，与 `resourcify history` 相同 |
| `GET /entries/<id>?version=<版本 id>` | 那一版的完整记录，与 `resourcify get --version` 相同。版本不在该对象的历史中时 404，正文为 `{ "result": "version-not-found", "id", "version" }` |

对象不存在或不在挂载范围内时，两个路由与 `GET /entries/<id>` 相同：404，正文为 `not-found` 或 `out-of-scope`。全部路由见 [API 参考](../../../docs/reference/api.md#rest)。
