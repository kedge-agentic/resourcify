# 示例

| 示例 | 数据来源 | 验证范围 |
|---|---|---|
| [sop-refund](sop-refund/) | 仓库内的退款规程与任免通知 | 七个 Skill 对应的资源治理流程、本地事实维护与审核 |
| [kedge-corpus](kedge-corpus/) | 可选的私有教材数据 | 指纹一致性、资源粒度及挂载范围 |

```bash
npm run build
npm run example
```

完整示例使用临时注册表，依次运行 run.sh、serve.sh、kg.sh、answer.sh 和 import-doc.sh。也可向各脚本传入独立的注册表目录。

## 原生资源流程

run.sh 展示原件登记、资源抽取、对账、裁定、验收、提交及入口维护。serve.sh 验证 REST 读取、挂载范围与未命中状态。answer.sh 展示资源证据的组合和示范答案。

资源 ID、正文、状态及来源共同构成材料证据。对账未完成或提交验收失败时，禁止发布该批条目。

## 本地事实协作

kg.sh 与 import-doc.sh 使用本地事实库演示任免事实、提及反查及 advisory 提名。它们不是远程知识图谱连接器。HTTP 提名只进入审核队列，资源正文与指纹保持不变。

## 外部系统协作

[场景契约](sop-refund/scenarios.md)说明如何将现行任职、关系影响和交易状态核查交给外部提供方，包括引入侧更新、检索侧核验及失败后的未完成状态。

实际 provider 的查询、写入、权限传递、幂等和处理回执由实例适配。资源命中、外部更新确认和问题结论核验分别验收。完整规则见[外部系统协作契约](../docs/reference/external-systems.md)。
