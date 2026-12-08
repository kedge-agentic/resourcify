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

`--kinds` 是挂载范围，给出时不得为空。路由见 `resourcify` 的用法说明。
