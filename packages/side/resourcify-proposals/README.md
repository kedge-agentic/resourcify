# @kedge-agentic/resourcify-proposals

resourcify 的变更提案，作为插件挂到 `resourcify proposals`。

提案是 Agent 写入注册表的一条路径。每一项取自闭表；接受之前对照当前状态重新比对基线；只有机械的那几种不经人工。它不是版本维护本身，因此不在核心中，见 [docs/rationale.md](../../../docs/rationale.md#范围描述与版本)。

## 启用

1. 安装本包，与 `@kedge-agentic/resourcify` 放在一起。
2. 在注册表清单中声明插件：

   ```sh
   resourcify init --path <注册表> --plugin @kedge-agentic/resourcify-proposals
   ```

3. 查看与裁定：

   ```sh
   resourcify proposals
   resourcify proposals <id> --accept 1 --reject 2 --basis <理由>
   ```

提案仍保存在注册表的 `_pending/proposals.json`，拆包之前的注册表无需迁移。类型声明变更之后，依据旧声明写出的项在接受时受阻。
