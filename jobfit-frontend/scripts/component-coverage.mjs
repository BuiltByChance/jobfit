import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

// A file being rendered is not evidence that a test checked its behaviour.
// Each entry names one reviewed assertion by test file and unique title prefix.
const evidence = {
  'App.vue': ['pages', 'App 遇到启动错误'],
  'components/AccountDialog.vue': ['pages', 'AccountDialog 阻止超长'],
  'components/ApplicationChecks.vue': ['conditions-panel', '长句保留每处命中'],
  'components/ApplicationEditor.vue': ['tracking', '结束时清除跟进日'],
  'components/CatalogChanges.vue': ['lab', '变更明细按需'],
  'components/CatalogStatus.vue': ['lab', '批次面板区分'],
  'components/CompanyTile.vue': ['controls', '图标是装饰'],
  'components/CompareAction.vue': ['compare-panel', '重复点击切换入选状态'],
  'components/ComparisonBar.vue': ['compare-panel', '仅隐藏相同的基本条件'],
  'components/ComparisonSheet.vue': ['compare-panel', '更换当前简历后'],
  'components/EvidenceReview.vue': ['evidence-panel', '区分精简字段和岗位原句'],
  'components/JobCard.vue': ['controls', '明确标示来源'],
  'components/JobDetail.vue': ['matching', 'JobDetail 仅展示'],
  'components/JobOpenings.vue': ['openings', '组内分页不改列表名次'],
  'components/JobSkills.vue': ['lab', '双向计数只看识别出的标签'],
  'components/MatchBridge.vue': ['matching', 'MatchBridge 挂载 React'],
  'components/MatchPanel.tsx': ['matching', 'MatchBridge 挂载 React'],
  'components/Modal.vue': ['controls', 'Modal 正确聚焦'],
  'components/Pager.vue': ['controls', '限制为五个页码'],
  'components/PasswordDialog.vue': ['password', '本人修改密码只发送一次'],
  'components/ResumeComparison.vue': ['resume-comparison', '同一岗位对比两版'],
  'components/RankComparison.vue': ['lab', '按需对照排名'],
  'components/ResumeFile.vue': ['resume-file-panel', '段落按原顺序追加'],
  'components/ReviewAnalysis.vue': ['review-analysis', '确认后仅发送两份编辑后的副本'],
  'components/ReviewDraft.vue': ['review-draft', '合并句子按一组对比'],
  'components/ReviewComparison.vue': ['review-comparison', '两次对照只按相同岗位要点配对'],
  'components/ReviewResults.vue': ['review-analysis', '引用相隔的两句并合并到草稿'],
  'components/ReviewLines.vue': ['review-lines', '按关键词和原编号查找'],
  'components/ReviewQuality.vue': ['review-quality', '切换评测版本只展示固定案例'],
  'components/ReviewMaterials.vue': ['evidence-panel', '异步读取取消后迟到的内容'],
  'components/SkillField.vue': ['controls', '粘贴多行标签'],
  'components/SkillSuggestions.vue': ['skills', '本地预览与勾选'],
  'components/TourGuide.vue': ['tour', '演练指南可以用原按钮'],
  'components/TrackAction.vue': ['tracking', '登录后恢复原操作'],
  'views/AdminDesk.vue': ['pages', 'AdminDesk 限制管理入口'],
  'views/ApplicationDesk.vue': ['tracking', '访客看不到列表'],
  'views/Explore.vue': ['pages', 'Explore 默认显示真实来源'],
  'views/ReviewDesk.vue': ['review-desk', '自带岗位从空白开始'],
  'views/ResumeDesk.vue': ['pages', 'ResumeDesk 从示例创建'],
  'views/SearchLab.vue': ['lab', '切换账号清空旧的私人查询'],
}

const paths = (folder, name) => relative(folder, name).split(sep).join('/')

export function inventory(root, sourceFiles, report, mappingByFile = evidence) {
  if (
    !report.success ||
    !report.coverageMap ||
    !report.numTotalTests ||
    report.numPassedTests !== report.numTotalTests
  ) {
    throw new Error('需要同一次完整通过的 Vitest 测试和 V8 覆盖记录。')
  }
  const files = sourceFiles.filter((f) => /\.(vue|tsx)$/.test(f)).sort()
  const tests = new Map(report.testResults.map((t) => [paths(root, t.name), t]))
  const coverage = new Map(Object.values(report.coverageMap).map((c) => [paths(root, c.path), c.s]))
  for (const path of Object.keys(mappingByFile)) {
    if (!files.includes(path)) throw new Error('请更新已移动的组件记录 ' + path)
  }
  return files.map((file) => {
    const mapping = mappingByFile[file]
    if (!mapping) return { file, counted: false }
    const [suite, title] = mapping
    const name = 'tests/unit/' + suite + '.spec.ts'
    const test = tests.get(name)
    const matching = test?.assertionResults.filter((r) => r.title.startsWith(title))
    if (test?.status !== 'passed' || matching?.length !== 1 || matching[0].status !== 'passed') {
      throw new Error(file + ' 未找到唯一通过的对应测试，检查 ' + name + ' 中的「' + title + '」')
    }
    const hits = coverage.get('src/' + file)
    if (!hits || !Object.values(hits).some((n) => n > 0)) {
      throw new Error(file + ' 在本次 V8 记录中没有执行证据。')
    }
    return { file, counted: true, name, title: matching[0].title }
  })
}

function summary(rows) {
  const n = rows.filter((r) => r.counted).length
  return n + '/' + rows.length + '（' + ((100 * n) / rows.length).toFixed(2) + '%）'
}

export function checkReadme(text, rows) {
  // Ignore the navigation link and the course snapshot pinned to its own commit.
  const lines = text
    .split(/\r?\n/)
    .filter((line) => line.includes('](docs/component-tests.md)') && /\d+\/\d+/.test(line))
  const actual = lines[0]?.replaceAll('**', '').match(/\d+\/\d+（\d+\.\d{2}%）/g) ?? []
  const components = summary(rows.filter((r) => r.file.startsWith('components/')))
  const all = summary(rows)
  if (lines.length !== 1 || actual.length !== 2 || actual[0] !== components || actual[1] !== all) {
    throw new Error(
      '请核对 README.md 的组件测试清单行。组件目录应为 ' + components + '，计入入口与页面后应为 ' + all,
    )
  }
}

function run() {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const sourceFiles = readdirSync(resolve(root, 'src'), { recursive: true }).map((f) =>
    f.split(sep).join('/'),
  )
  const report = JSON.parse(readFileSync(resolve(root, 'coverage/components.json'), 'utf8'))
  const rows = inventory(root, sourceFiles, report)
  const components = rows.filter((r) => r.file.startsWith('components/'))
  const lines = [
    '# JobFit 组件测试核对表',
    '',
    '本轮 Vitest 通过 ' + report.numPassedTests + ' 项。每个组件只计一次。',
    '',
    '- 组件目录中有针对性断言的文件占 ' + summary(components) + '。',
    '- 加上入口和页面，比例为 ' + summary(rows) + '。',
    '',
    '每个计入的组件对应一个已列明的测试用例。脚本核对测试结果和同轮 V8 执行记录。单纯渲染的文件只计入分母。代码行覆盖率见[完整报告](index.html)。',
    '',
    '| 文件 | 测试文件 | 一个对应的测试 |',
    '| --- | --- | --- |',
    ...rows.map(({ file, name, title, counted }) => {
      const item = '[' + file + '](../src/' + file + ')'
      if (!counted) return '| ' + item + ' | 未计入 | 缺少单独的行为断言记录 |'
      return (
        '| ' +
        item +
        ' | [' +
        name.split('/').pop() +
        '](../' +
        name +
        ') | ' +
        title.replaceAll('|', '\\|') +
        ' |'
      )
    }),
    '',
  ]
  writeFileSync(resolve(root, 'coverage/components.md'), lines.join('\n'))
  console.log(lines.slice(4, 6).join('\n') + '\n明细见 coverage/components.md')
  // Keep the frontend usable on its own without reading an unrelated README.
  if (existsSync(resolve(root, '../jobfit-backend/pom.xml'))) {
    checkReadme(readFileSync(resolve(root, '../README.md'), 'utf8'), rows)
    console.log('README.md 两项组件测试比例与本轮统计一致。')
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) run()
