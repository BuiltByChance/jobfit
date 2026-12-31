# 组件测试清单

2026 年 12 月 31 日复验，[版本 08c3334](https://github.com/BuiltByChance/jobfit/tree/08c33343a9368a571a505afd5ea0b1b60c4ce6b6/jobfit-frontend)的 27 个测试文件共 264 项测试，全部通过。[课程设计版清单](https://github.com/BuiltByChance/jobfit/blob/3b88d70b9e95119762fbe869cef26a861a74609d/docs/component-tests.md)保留了报告对应的 121 项测试与 22/23 的组件统计。

[原句查找用例](../jobfit-frontend/tests/unit/review-lines.spec.ts)检查同文句、全角输入、组合关键词、第 320 句的定位和中文输入法确认。[摘要补查用例](../jobfit-frontend/tests/unit/review-unlisted.spec.ts)覆盖技能去重、别名、原句位置、修改与还原，以及不发起额外请求。[评分卡用例](../jobfit-frontend/tests/unit/matching.spec.ts)覆盖切换岗位时的标题、链接和分数同步，并检查没有技能证据时不显示百分比。

| 统计范围 | 有针对性断言 | 总文件数 | 比例 |
| --- | ---: | ---: | ---: |
| 组件目录内的 Vue 和 React 组件 | 32 | 33 | 96.97% |
| 再计入 App 和 6 个页面 | 39 | 40 | 97.50% |

每个组件文件只计一次。要计入分子，须有一个唯一匹配且通过的测试用例，并且 V8 在同一轮中记录到该组件的代码执行。只随父组件渲染的装饰插图 HeroArt 保留在分母。本轮 V8 行覆盖率为 2,975 / 3,228，即 92.16%。

## 组件目录

| 组件 | 测试文件 | 核对的行为 |
| --- | --- | --- |
| [components/AccountDialog.vue](../jobfit-frontend/src/components/AccountDialog.vue) | [pages.spec.ts](../jobfit-frontend/tests/unit/pages.spec.ts) | AccountDialog 阻止超长 UTF-8 密码并展示服务端校验错误 |
| [components/ApplicationChecks.vue](../jobfit-frontend/src/components/ApplicationChecks.vue) | [conditions-panel.spec.ts](../jobfit-frontend/tests/unit/conditions-panel.spec.ts) | 长句保留每处命中和限定语，按原句独立展开并在换岗后复位 |
| [components/ApplicationEditor.vue](../jobfit-frontend/src/components/ApplicationEditor.vue) | [tracking.spec.ts](../jobfit-frontend/tests/unit/tracking.spec.ts) | 结束时清除跟进日，冲突保留手头的备注并加载最新记录，不能重复提交 |
| [components/CatalogChanges.vue](../jobfit-frontend/src/components/CatalogChanges.vue) | [lab.spec.ts](../jobfit-frontend/tests/unit/lab.spec.ts) | 变更明细按需加载、携带批次与原因并忽略上一组的迟到响应 |
| [components/CatalogStatus.vue](../jobfit-frontend/src/components/CatalogStatus.vue) | [lab.spec.ts](../jobfit-frontend/tests/unit/lab.spec.ts) | 批次面板区分内容更新、时间刷新、退出及已过期，并提示恢复和失败状态 |
| [components/CompanyTile.vue](../jobfit-frontend/src/components/CompanyTile.vue) | [controls.spec.ts](../jobfit-frontend/tests/unit/controls.spec.ts) | 图标是装饰，按公司稳定选择，允许传入样式 |
| [components/CompareAction.vue](../jobfit-frontend/src/components/CompareAction.vue) | [compare-panel.spec.ts](../jobfit-frontend/tests/unit/compare-panel.spec.ts) | 重复点击切换入选状态，选满后提示移除，不替换第一个岗位 |
| [components/ComparisonBar.vue](../jobfit-frontend/src/components/ComparisonBar.vue) | [compare-panel.spec.ts](../jobfit-frontend/tests/unit/compare-panel.spec.ts) | 仅隐藏相同的基本条件，保留两列的原句、出处、日期与安全外链 |
| [components/ComparisonSheet.vue](../jobfit-frontend/src/components/ComparisonSheet.vue) | [compare-panel.spec.ts](../jobfit-frontend/tests/unit/compare-panel.spec.ts) | 更换当前简历后同时更新两种技能依据，不混入任意招聘排序分 |
| [components/EvidenceReview.vue](../jobfit-frontend/src/components/EvidenceReview.vue) | [evidence-panel.spec.ts](../jobfit-frontend/tests/unit/evidence-panel.spec.ts) | 区分精简字段和岗位原句，支持按项切换、取消选择与清单复核 |
| [components/HeroArt.vue](../jobfit-frontend/src/components/HeroArt.vue) | 未计入 | 缺少单独的行为断言记录 |
| [components/JobCard.vue](../jobfit-frontend/src/components/JobCard.vue) | [controls.spec.ts](../jobfit-frontend/tests/unit/controls.spec.ts) | 明确标示来源、收藏、匹配结果与计薪单位 |
| [components/JobDetail.vue](../jobfit-frontend/src/components/JobDetail.vue) | [matching.spec.ts](../jobfit-frontend/tests/unit/matching.spec.ts) | JobDetail 仅展示可追溯外链，标明已过期，切换简历并触发收藏事件 |
| [components/JobOpenings.vue](../jobfit-frontend/src/components/JobOpenings.vue) | [openings.spec.ts](../jobfit-frontend/tests/unit/openings.spec.ts) | 组内分页不改列表名次，回到旧页仍能选择，翻页失败只重试本页 |
| [components/JobSkills.vue](../jobfit-frontend/src/components/JobSkills.vue) | [lab.spec.ts](../jobfit-frontend/tests/unit/lab.spec.ts) | 双向计数只看识别出的标签，能切换原句、保留原文并隔离不同简历 |
| [components/MatchBridge.vue](../jobfit-frontend/src/components/MatchBridge.vue) | [matching.spec.ts](../jobfit-frontend/tests/unit/matching.spec.ts) | MatchBridge 挂载 React 评分卡，明细区分不适用和 0 分，并回传查看规则事件 |
| [components/MatchPanel.tsx](../jobfit-frontend/src/components/MatchPanel.tsx) | [matching.spec.ts](../jobfit-frontend/tests/unit/matching.spec.ts) | MatchBridge 挂载 React 评分卡，明细区分不适用和 0 分，并回传查看规则事件 |
| [components/Modal.vue](../jobfit-frontend/src/components/Modal.vue) | [controls.spec.ts](../jobfit-frontend/tests/unit/controls.spec.ts) | Modal 正确聚焦，按取消和关闭发出事件，卸载回收原生对话框 |
| [components/Pager.vue](../jobfit-frontend/src/components/Pager.vue) | [controls.spec.ts](../jobfit-frontend/tests/unit/controls.spec.ts) | 限制为五个页码，在首尾页禁用越界操作 |
| [components/PasswordDialog.vue](../jobfit-frontend/src/components/PasswordDialog.vue) | [password.spec.ts](../jobfit-frontend/tests/unit/password.spec.ts) | 本人修改密码只发送一次，清空账户视图后可以重新登录 |
| [components/RankComparison.vue](../jobfit-frontend/src/components/RankComparison.vue) | [lab.spec.ts](../jobfit-frontend/tests/unit/lab.spec.ts) | 按需对照排名，复用筛选条件并定位到另一排序的相应页 |
| [components/ResumeComparison.vue](../jobfit-frontend/src/components/ResumeComparison.vue) | [resume-comparison.spec.ts](../jobfit-frontend/tests/unit/resume-comparison.spec.ts) | 同一岗位对比两版，只读接口区分原始分差、匹配度百分点和不计分项 |
| [components/ResumeFile.vue](../jobfit-frontend/src/components/ResumeFile.vue) | [resume-file-panel.spec.ts](../jobfit-frontend/tests/unit/resume-file-panel.spec.ts) | 段落按原顺序追加，关闭预览不会删除已确认的表单内容 |
| [components/ReviewAnalysis.vue](../jobfit-frontend/src/components/ReviewAnalysis.vue) | [review-analysis.spec.ts](../jobfit-frontend/tests/unit/review-analysis.spec.ts) | 确认后仅发送两份编辑后的副本，编辑会重置确认，重复点击只请求一次 |
| [components/ReviewComparison.vue](../jobfit-frontend/src/components/ReviewComparison.vue) | [review-comparison.spec.ts](../jobfit-frontend/tests/unit/review-comparison.spec.ts) | 两次对照只按相同岗位要点配对，句号位置和列表顺序变化不会伪造提升 |
| [components/ReviewDraft.vue](../jobfit-frontend/src/components/ReviewDraft.vue) | [review-draft.spec.ts](../jobfit-frontend/tests/unit/review-draft.spec.ts) | 合并句子按一组对比，允许从草稿进入编辑、还原和返回 |
| [components/ReviewLines.vue](../jobfit-frontend/src/components/ReviewLines.vue) | [review-lines.spec.ts](../jobfit-frontend/tests/unit/review-lines.spec.ts) | 按关键词和原编号查找，不重排同文句，不把 C++ 等字符当成正则 |
| [components/ReviewMaterials.vue](../jobfit-frontend/src/components/ReviewMaterials.vue) | [evidence-panel.spec.ts](../jobfit-frontend/tests/unit/evidence-panel.spec.ts) | 异步读取取消后迟到的内容不能覆盖用户编辑 |
| [components/ReviewResults.vue](../jobfit-frontend/src/components/ReviewResults.vue) | [review-analysis.spec.ts](../jobfit-frontend/tests/unit/review-analysis.spec.ts) | 引用相隔的两句并合并到草稿，保留无关段落，能从任意原句撤销整组合并 |
| [components/SkillField.vue](../jobfit-frontend/src/components/SkillField.vue) | [controls.spec.ts](../jobfit-frontend/tests/unit/controls.spec.ts) | 粘贴多行标签，单项输入在失去焦点时保存，中文选字不触发提交 |
| [components/SkillSuggestions.vue](../jobfit-frontend/src/components/SkillSuggestions.vue) | [skills.spec.ts](../jobfit-frontend/tests/unit/skills.spec.ts) | 本地预览与勾选不发送请求，点击加入才改动标签 |
| [components/TourGuide.vue](../jobfit-frontend/src/components/TourGuide.vue) | [tour.spec.ts](../jobfit-frontend/tests/unit/tour.spec.ts) | 演练指南可以用原按钮展开和收起，包含选择实习岗的入口 |
| [components/TrackAction.vue](../jobfit-frontend/src/components/TrackAction.vue) | [tracking.spec.ts](../jobfit-frontend/tests/unit/tracking.spec.ts) | 登录后恢复原操作，从索引打开同链接的已有记录，退出便清空 |

MatchBridge 和 MatchPanel 由同一条跨框架用例验证。该用例同时检查 Vue 传入的数据、React 渲染和用户操作的回传。两行对应两个组件，只执行一条用例。

## 入口和页面

| 组件 | 测试文件 | 核对的行为 |
| --- | --- | --- |
| [App.vue](../jobfit-frontend/src/App.vue) | [pages.spec.ts](../jobfit-frontend/tests/unit/pages.spec.ts) | App 遇到启动错误可重试，访客能阅读评分规则 |
| [views/AdminDesk.vue](../jobfit-frontend/src/views/AdminDesk.vue) | [pages.spec.ts](../jobfit-frontend/tests/unit/pages.spec.ts) | AdminDesk 限制管理入口，真实岗位只提供来源链接和删除按钮 |
| [views/ApplicationDesk.vue](../jobfit-frontend/src/views/ApplicationDesk.vue) | [tracking.spec.ts](../jobfit-frontend/tests/unit/tracking.spec.ts) | 访客看不到列表，登录后按到期日排序，支持搜索、进度筛选和更新 |
| [views/Explore.vue](../jobfit-frontend/src/views/Explore.vue) | [pages.spec.ts](../jobfit-frontend/tests/unit/pages.spec.ts) | Explore 默认显示真实来源，筛选变化会废弃旧响应，允许主动切换示例 |
| [views/ResumeDesk.vue](../jobfit-frontend/src/views/ResumeDesk.vue) | [pages.spec.ts](../jobfit-frontend/tests/unit/pages.spec.ts) | ResumeDesk 从示例创建时只提交可编辑字段，不改动原技能 |
| [views/ReviewDesk.vue](../jobfit-frontend/src/views/ReviewDesk.vue) | [review-desk.spec.ts](../jobfit-frontend/tests/unit/review-desk.spec.ts) | 自带岗位从空白开始，访客无需注册即可本地核对，关闭后保留输入 |
| [views/SearchLab.vue](../jobfit-frontend/src/views/SearchLab.vue) | [lab.spec.ts](../jobfit-frontend/tests/unit/lab.spec.ts) | 切换账号清空旧的私人查询 |

## 如何复核

在 `jobfit-frontend` 目录用下列命令重新生成报告，使用 Node.js 24 和 pnpm 11。

~~~sh
pnpm install --frozen-lockfile
node --test scripts/component-coverage.test.mjs
pnpm coverage:components
~~~

用浏览器打开 `coverage/index.html` 查看代码覆盖率。组件核对表保存在 `coverage/components.md`，原始测试结果在 `coverage/components.json`，后续浏览器测试会保留这两个文件。[统计脚本](../jobfit-frontend/scripts/component-coverage.mjs)核对组件与断言，还会在完整仓库内校验 README 的两项比例。数字不符时，脚本会列出实测值并提示修正，课程设计版记录保持原样。[测试与复现](testing.md)另列浏览器和后端的验证步骤。
