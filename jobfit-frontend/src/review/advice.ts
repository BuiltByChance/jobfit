import type { Finding, Need } from './evidence'

export const needLabel: Record<Need['kind'], string> = {
  mentioned: '提及',
  required: '明确要求',
  optional: '加分或优先',
  exempt: '明确不要求',
}
export const describeNeed = (need: Need) => need.skills.join(' 或 ')

function followUp(skill: string) {
  if (/redis|缓存/i.test(skill)) return '缓存了什么数据？写入和失效时怎样验证结果一致？'
  if (/mysql|sql|数据库|oracle|mariadb|mongo/i.test(skill))
    return '具体操作了哪张表或哪类数据？如何验证读写结果？'
  if (/vue|react|angular|javascript|typescript|css|html|小程序/i.test(skill))
    return '你负责哪个页面或组件？加载失败或没有数据时，界面如何处理？'
  if (/docker|kubernetes|linux|nginx|jenkins|运维|部署/i.test(skill))
    return '你实际操作了哪个环境？怎样判断服务启动成功并在异常时恢复？'
  if (/测试|junit|selenium|pytest|postman/i.test(skill))
    return '覆盖了哪种边界输入？预期结果是什么，修复后如何复测？'
  if (/python|数据分析|pandas|机器学习|深度学习/i.test(skill))
    return '数据从哪里来，程序做了什么处理？怎样检查输出正确性？'
  if (/java|spring|go$|mybatis|node\.js|c\+\+|c#/i.test(skill))
    return '你实现了哪段业务逻辑？输入不合法或调用失败时如何处理？'
  return '你在项目中具体负责了什么？可以用哪项测试、作品或记录说明结果？'
}

export function advice(f: Finding) {
  const name = f.skill
  if (f.need.kind === 'exempt')
    return {
      title: '无需特意补写',
      body: '这句话明确放宽了要求。优先核对其他条目，不必为此增加技能标签。',
    }
  const optional = f.need.kind === 'optional'
  const subject = describeNeed(f.need)
  switch (f.status) {
    case 'practice':
      return { title: '把个人贡献写具体', body: followUp(name) + ' 只写能核实的过程和结果。' }
    case 'conflict':
      return {
        title: '先核对前后表述',
        body: '材料同时出现了肯定和否定线索。核对项目、时间和适用范围，确认后再写入简历。',
      }
    case 'other':
      return {
        title: '写清分工',
        body: '把他人承担的任务留在项目背景里。只写自己参与的步骤，例如联调或验收，前提是确实做过。',
      }
    case 'team':
      return {
        title: '从团队成果中分出个人任务',
        body: '说明自己在团队中的具体动作。团队采用 ' + name + '，不能单独证明你亲自使用过它。',
      }
    case 'plan':
      return {
        title: '区分学习和实际使用',
        body: '学习中的内容可以单列。完成可演示的小练习后，再补上实际使用 ' + name + ' 的过程。',
      }
    case 'negative':
      return {
        title: '保留真实的经验边界',
        body: '原文有否定表述。先确认它指哪个阶段或场景，未实践过的内容不写成已完成的经历。',
      }
    case 'tag':
    case 'mention':
      return {
        title: '为 ' + name + ' 补一条依据',
        body: '如果确实用过，可以回答这个问题。' + followUp(name) + ' 只有了解时，保留真实的熟悉程度。',
      }
    case 'missing':
      return optional
        ? {
            title: '按实际经历选填',
            body: '这是优先条件。仅在有相关经历时补充，缺少它也无需推断自己不符合岗位要求。',
          }
        : {
            title: '先确认是否有相关经历',
            body:
              '当前材料没有提到 ' +
              subject +
              '。回想课程或个人项目，有真实经历再补充。没有实践时，可以先做一个可验证的小任务。',
          }
  }
}

export function checklist(rows: Finding[]) {
  return rows
    .map((f, i) => {
      const note = advice(f)
      return String(i + 1) + '. ' + describeNeed(f.need) + ' · ' + note.title + '\n' + note.body
    })
    .join('\n\n')
}
