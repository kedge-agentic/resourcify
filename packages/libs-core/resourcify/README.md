# @kedge-agentic/resourcify

resourcify 的核心包：领域规则、存储端口、用例、`resourcify` 命令行工具和 REST 门面。无运行时依赖，不依赖任何应用框架。

## 使用

```bash
npm install -g @kedge-agentic/resourcify
resourcify                      # 命令一览
resourcify serve --registry /srv/registry --kinds sop-stage,sop-step
```

作为库使用：

```ts
import { openRegistry } from '@kedge-agentic/resourcify';

const reg = await openRegistry('/srv/registry', { kinds: ['sop-stage', 'sop-step'] });
reg.get(id);                          // { entry, companion, containers } | { result: 'not-found' | 'out-of-scope' }
await reg.find('客户说钱退不回来');
```

命令参考见 [docs/reference/cli.md](../../../docs/reference/cli.md)，接口与库 API 见 [docs/reference/api.md](../../../docs/reference/api.md)，注册表格式见 [docs/reference/registry-format.md](../../../docs/reference/registry-format.md)。

## 实现

```
src/
  domain/    纯规则：身份、对账、伴随信息、验收、入口层、事实
  store/     存储端口（异步）及文件系统、内存两个实现
  app/       用例：输入参数、输出结果对象；需要人工裁定时抛出 Blocked
  cli/ http/ 适配器
  open.ts    组合根
```

依赖方向只能向内，每个源文件不超过 500 行，两者由 `test/layering.test.ts` 强制。代码地图见 [docs/contributing/architecture.md](../../../docs/contributing/architecture.md)。

`fixtures/sop-step/` 是两侧样本的模板：`pass/` 必须通过，`fail/` 必须报错。

## 已知限制

见 [docs/contributing/limitations.md](../../../docs/contributing/limitations.md)。发布不具备跨文件的原子性；`openRegistry` 每次读取挂载范围内的全部条目，远端存储后端需要先测量。

## 许可

Apache-2.0
