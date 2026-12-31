# AI 简历对照的错误案例与复测

12 月 31 日补充了[五个版本的复测记录](ai-quality.md)。案例 `b01` 和 `b02` 检查 AI 在产品功能和编程工具中的不同用途，`b04` 检查笼统的学习计划能否证明具体工具经验。每个版本均保留两轮结果，另列新案例的单轮结果。

同一个岗位要求里，表设计可能有证据，查询调优可能明确没做过。如果把两者合为一个判断，求职者很难知道该保留哪句、哪句不能夸大。这个问题在第五版出现过，下面用它说明如何核对一次分析。

这里只记录用虚构材料复现的开发问题。在线服务不会把用户的简历、岗位原文和回答自动收进案例库。每个案例都保留了输入和检查依据，旧模型的输出可能随运行变化。

## 从一条岗位要求追到原句

打开[长简历 d01](../jobfit-backend/src/test/resources/review/documents.json#L3)，看岗位第 6 句和简历第 13、14 句。

| 来源 | 原文 |
| --- | --- |
| 岗位第 6 句 | 掌握 MySQL 表设计，有慢查询调优经验优先。 |
| 简历第 13 句 | 用 MySQL 设计预约表，给设备和时段增加唯一约束。 |
| 简历第 14 句 | 没有做过慢查询调优。 |

第五版的一次输出把两句都引到同一个“需核对表述”条目。这样会掩盖已经做过的表设计。第六版先将独立的优先条件拆开，展示时仍让两项指回岗位第 6 句。检查[第 4、5 项预期](../jobfit-backend/src/test/resources/review/document-labels.json#L8-L9)时，表设计必须引第 13 句，调优必须引第 14 句，不能互换。仅检查“出现了 MySQL”无法发现这个错误。

| 核对环节 | 在本例中做了什么 |
| --- | --- |
| [技能资料检索](../jobfit-backend/src/main/java/com/jobfit/review/ReviewLibrary.java#L74) | 根据岗位里的 MySQL 找到[关系数据提示](../jobfit-backend/src/main/resources/review/guides.json#L11)，提醒区分查询、建模和调优。 |
| [构造模型请求](../jobfit-backend/src/main/java/com/jobfit/review/ReviewPrompt.java#L78-L90) | 将岗位要求、简历原句和检索到的提示区分开。提示可以指导判断，不能用来证明求职者做过调优。 |
| [核对引用](../jobfit-backend/src/test/java/com/jobfit/review/ReviewContractTest.java#L217) | 对照确认过的材料逐句核查。两个要点可以属于同一句岗位要求，简历证据和判断可以不同。 |

这就是 JobFit 用的检索增强生成（RAG）。检索按技能名和别名匹配，126 项技能对应 28 组提示。同组只取一次，在排除明确豁免后按出现顺序最多选 6 组。只在简历里出现的技能不会触发检索。岗位发现的 BM25F 负责检索岗位，这里检索的是写作和判断提示。模型最多给出 8 个要点，仍可能遗漏其他要求。

## 其他可以复查的错误

| 样本 | 观察到的问题 | 修复后如何判定 |
| --- | --- | --- |
| [h08](../jobfit-backend/src/test/resources/review/inputs.json#L25) | 第四版一轮把技术栈中的 PostgreSQL 判成“暂未找到依据”。 | [应为相关线索](../jobfit-backend/src/test/resources/review/labels.json#L25)，引用第 1 句。词表可以补充定位，仅列出技能名不足以证明有项目实践。 |
| [t05](../jobfit-backend/src/test/resources/review/inputs.json#L6) | 第六版调试中，只有“技能：MySQL”也提示核对否定或团队分工。 | [应为相关线索](../jobfit-backend/src/test/resources/review/labels.json#L6)。如果另有队友负责或学习计划，仍要核对限定语。 |
| [d02](../jobfit-backend/src/test/resources/review/documents.json#L9) | 第五版一轮给了 5 项建议，漏列 Playwright。 | [第 17 句](../jobfit-backend/src/test/resources/review/document-labels.json#L22)是学习计划，应标明需核对，不能借用 Vitest 的实践经历。 |
| [exemption](../jobfit-backend/src/test/resources/review/mixed.json#L43) | “熟悉 Vue 页面开发，不要求 React 开发经验”整句被过滤，Vue 也丢了。 | [只保留 Vue](../jobfit-backend/src/test/resources/review/mixed-labels.json#L32)，引用第 1 句。若豁免带复杂条件，仍需结合完整原文。 |
| [ownership](../jobfit-backend/src/test/resources/review/revisions.json#L10) | “我用 Redis 缓存热门课程列表”被本地规则降为间接线索。 | [改写前后分开核对](../jobfit-backend/src/test/resources/review/revision-labels.json#L8)。原句是本人实践，改成缓存由队友完成、自己只做联调后，应提示核对分工。 |
| [改写对比](../jobfit-backend/src/test/resources/review/revisions.json) | 第四版一轮只对上 3/13 项，另 10 项的岗位摘句少了末尾句号，配对失败。 | [只补回能从原句确认的末尾句号](../jobfit-backend/src/test/java/com/jobfit/review/ReviewContractTest.java#L194)。保留“或”“优先”等限定条件。第六版两轮各通过 13/13 项。 |

## 不调用模型，重放四组历史结果

在 `jobfit-backend` 目录运行下面的命令。它只执行[历史记录测试](../jobfit-backend/src/test/java/com/jobfit/review/ReviewModelTest.java#L103)，无需 API Key。首次使用 Maven 时可能要下载项目依赖。

~~~sh
mvn "-Dtest=ReviewModelTest#replayRecordedDecisions" test
~~~

这四组保留了当时服务返回的全部判断、岗位摘句和简历引用编号。`before` 和 `after` 表示修复前后的两次记录。测试用同一份预期检查两边。旧结果必须在已知位置报错，修复后的结果必须全部符合预期。若只检查后一项，就发现不了评测规则变宽，连旧错误也能通过的问题。

| 记录 | 修复前哪些检查没通过 | 修复后的记录 |
| --- | --- | --- |
| [d01](../jobfit-backend/src/test/resources/review/recorded-decisions.json#L5-L28) | 岗位第 5、6 句都把主要要求和优先条件放在一起，各影响两项检查 | 语言可二选一，Spring Boot 单列。表设计引第 13 句，查询调优引第 14 句 |
| [d02](../jobfit-backend/src/test/resources/review/recorded-decisions.json#L31-L55) | 岗位第 5 句漏了 Playwright | 指向第 17 句的学习计划 |
| [h08](../jobfit-backend/src/test/resources/review/recorded-decisions.json#L58-L73) | 漏掉技能清单里的 PostgreSQL | 引用第 1 句，标为相关线索 |
| [t05](../jobfit-backend/src/test/resources/review/recorded-decisions.json#L76-L91) | 把单列的 MySQL 标成需核对 | 引用第 1 句，标为相关线索 |

例如 `REPLAY d02 before=[d02/J5#6] after=[]` 表示第 5 句对应的第 6 项检查曾失败，修复后没有失败项。这里四份样本合计有七个未通过项。上文七个开发案例按问题归类，另三例涉及豁免、分工和改写配对，不能由这四份记录覆盖。

这些记录来自用虚构材料进行的千问实测。公开文件保留应用校验后的判断和引用，省略了完整响应和建议文案。`inputDigest` 用 UTF-8 编码的来源类型、简历、岗位三段原文计算 SHA-256，段间各用一个零字节分隔。若输入变过，测试会停止。`promptDigest` 取自当次评测输出。t05 两次的提示词摘要相同，修复涉及[技能清单的本地判断](../jobfit-backend/src/test/java/com/jobfit/review/ReviewContractTest.java#L316)。重放可以核对评测规则，不能预测下次模型的回答。

## 怎样复查其他环节

在 `jobfit-backend` 目录打开未设置 `JOBFIT_RUN_MODEL_EVAL` 的终端，运行以下命令，检查资料检索、引用、原句映射和评测规则。程序使用固定样本，不调用千问。

~~~sh
mvn "-Dtest=ReviewContractTest,ReviewModelTest,ReviewRevisionTest,ReviewMixedTest" test
~~~

要判断千问这次会给出什么结果，请按[计费复验步骤](ai-review.md#复跑时发现引用错误怎么办)逐组运行。`d01` 和 `d02` 选 `documents`，`t05` 选 `dev`，`h08` 选 `held`。这三组选用 `JOBFIT_EVAL_STRICT=true`。豁免问题选 `mixed`，改写问题选 `revisions`。

这些样本曾用于定位问题，只能说明本次回归是否通过。要衡量检索提示对未知简历的作用，还需保持模型、分句和其他规则一致，用新样本比较带提示和不带提示的结果。
