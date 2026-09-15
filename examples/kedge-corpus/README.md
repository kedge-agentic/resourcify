# kedge-book-mcp 的四份真实产物

三种材料类型，四种 kind，一份注册表，**两个挂载范围**。

```bash
examples/kedge-corpus/run.sh          # 语料私有，找不到就跳过
BOOK_MCP=/path/to/kedge-book-mcp examples/kedge-corpus/run.sh
```

| 取自 | kind | 条数 | 档 |
|---|---|--:|---|
| `小学_数学北师/数学三下` 插图层 | `textbook-figure` | 546 | 公开 |
| `小学_数学北师练习/数学三上` 切题层 | `workbook-figure` | 1519 | **受限** |
| 同上 | `answer-zone` | 249 | **受限** |
| `小学_数学沪教教参/数学三年级第一学期` | `teacher-guide-section` | 33 | **受限** |

判据在 [`extract.mjs`](extract.mjs) —— 只做形状转换，**属于实例，不属于框架**。

## 它证三件合成数据证不了的事

### 一、指纹口径：四种里两种能用 `fields` 表达，两种不能

```
textbook-figure          546 条  逐条重算与存量不一致 0
answer-zone              249 条  逐条重算与存量不一致 0
workbook-figure         1519 条  框架不算 —— 切片的字节数
teacher-guide-section     33 条  框架不算 —— 章节 md 的原文
```

前两种答了 `DECISIONS.md` D03：那几种记成中文散文的口径，写成「点号路径 + 只含
`:n4` 的格式后缀闭表」能**逐字复现已经发出去的指纹**。散文不用留。

后两种是**发现，不是缺陷**：它们的输入在外部文件里（教参正文的 md、练习册的切片 png），
判据手上有、条目里没有 —— 语料 47 GB，不可能塞进条目。

框架的处置是**不去猜那个文件在哪**（locator 可能是 R2 桶、可能是纸本），而是要求
kind 声明 `fingerprint: { external: "<口径>" }`，然后：

- `ingest` 要求候选记录自带 `fingerprint`，没带就拒（留空的话对账每一条都是「改过」，
  而那看起来像材料真的变了）
- `validate` 每条发一条 warn：**「框架没有验这一条」**

这与「缺失要保留成缺失，不填推测值」是同一条纪律：**验不了的事要说出来，不要假装验过。**

### 二、I7 · 隔离做在类型上，不做在过滤上

book-mcp 自己把这条写在产物的 `meta` 里：

```jsonc
"restricted": "教参正文含参考答案,不得进公开档"                        // teacher-guide-section
"restricted": "挂在题上,应与 workbook-question 同档(qbank:view)…"      // answer-zone
```

所以例子起两个实例，挂载范围不同：

```
公开实例 :8801 --kinds textbook-figure
  问一条教参     → 404 out-of-scope        ← 不是 not-found
  /kinds         → textbook-figure          ← 受限的那几种根本不在清单里

受限实例 :8802 --kinds teacher-guide-section,answer-zone,workbook-figure --token …
  不带 token     → 401
  带 token       → 200「第一部分　本册教材概述」
```

`out-of-scope` 不是 `not-found`：两句不同的话，压成一句，受限内容的存在性反而更容易
被猜出来。而按实例分离是**想混也混不了**的那种隔离 —— 按调用点过滤是每次发权限都要
记得配对的那种，后者迟早会漏一次。

### 三、撞键与分隔符跨四种 kind 都是零

四种 kind、2337 条、9604 个段值，`/` 与 `·` 在段值里各出现 0 次，撞键 0 组。
中文语料里 `·` 常常自带（课标 97 个段值里就有），所以这一步**要实跑，不能凭印象**。
