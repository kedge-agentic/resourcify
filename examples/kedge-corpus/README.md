# kedge-book-mcp 的四份真实产物

三种材料类型，四种 kind，一份注册表，两个挂载范围。

```bash
examples/kedge-corpus/run.sh          # 语料为私有，未找到时跳过
BOOK_MCP=/path/to/kedge-book-mcp examples/kedge-corpus/run.sh
```

| 取自 | kind | 条数 | 档 |
|---|---|--:|---|
| `小学_数学北师/数学三下` 插图层 | `textbook-figure` | 546 | 公开 |
| `小学_数学北师练习/数学三上` 切题层 | `workbook-figure` | 1519 | 受限 |
| 同上 | `answer-zone` | 249 | 受限 |
| `小学_数学沪教教参/数学三年级第一学期` | `teacher-guide-section` | 33 | 受限 |

判定规则在 [`extract.mjs`](extract.mjs) 中，只做形状转换，属于实例，不属于框架。

## 本示例验证的三件事

以下三件事无法用合成数据验证。

### 一、指纹口径：四种中两种可以用 `fields` 表达，两种不能

```
textbook-figure          546 条  逐条重算与存量不一致 0
answer-zone              249 条  逐条重算与存量不一致 0
workbook-figure         1519 条  框架不计算：切片的字节数
teacher-guide-section     33 条  框架不计算：章节 book/sections/<节点号>.md 的原文
```

前两种以「点号路径加上只含 `:n4` 的格式后缀闭表」表达原先记为中文散文的口径，能够逐字复现已经发布的指纹，散文描述不再需要保留。

后两种是发现，不是缺陷：它们的输入位于外部文件（教参正文的 md、练习册的切片 png），判定规则持有，条目中没有。语料共 47 GB，不可能放入条目。

框架的处置是不推测该文件的位置（locator 可能是对象存储桶，也可能是纸本），而是要求 kind 声明 `fingerprint: { external: "<口径>" }`，然后：

- `ingest` 要求候选记录自带 `fingerprint`，缺失时拒绝。若允许留空，对账会将每一条判定为「已修订」，而这与材料实际发生变更的表现相同。
- `validate` 为每条记录输出一条 warn，说明该项框架未校验。

这与「缺失应保留为缺失，不填入推测值」是同一条规则：无法校验的事项必须明确报告，不得视作已校验。

### 二、I7：隔离在类型层面实现，而不在过滤层面实现

book-mcp 在产物的 `meta` 中写明了这一点：

```jsonc
"restricted": "教参正文含参考答案,不得进公开档"                        // teacher-guide-section
"restricted": "挂在题上,应与 workbook-question 同档(qbank:view)…"      // answer-zone
```

因此示例启动两个实例，挂载范围不同：

```
公开实例 :8801 --kinds textbook-figure
  请求一条教参   → 404 out-of-scope        ← 不是 not-found
  /kinds         → textbook-figure          ← 受限的 kind 不出现在清单中

受限实例 :8802 --kinds teacher-guide-section,answer-zone,workbook-figure --token …
  不带 token     → 401
  带 token       → 200「第一部分　本册教材概述」
```

`out-of-scope` 与 `not-found` 是两个不同的结论。合并为一个状态码时，受限内容的存在性反而更容易被推断出来。按实例分离是无法混用的隔离；按调用点过滤则要求每次授权都正确配对，后者迟早会遗漏一次。

### 三、位置冲突与分隔符在四种 kind 上均为零

四种 kind、2337 条、9604 个段值，`/` 与 `·` 在段值中各出现 0 次，位置冲突 0 组。中文语料中 `·` 经常出现在段值内（一份课程标准的段值中有 97 个），因此这一步必须实际运行统计，不得凭印象决定。
