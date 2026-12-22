import { describe, expect, it } from 'vitest'
import { applicationChecks } from '../../src/applicationChecks'

const extract = (requirements: string) => applicationChecks({ title: '研发实习', requirements })
const lines = (source: ReturnType<typeof applicationChecks>) =>
  source.quotes.map((q) => q.parts.map((p) => p.text).join(''))
const marks = (source: ReturnType<typeof applicationChecks>) =>
  source.quotes.flatMap((q) => q.parts.filter((p) => p.matched).map((p) => p.text))

describe('投递条件原文', () => {
  it('保留经验区间、优先条件和免除条件，不做及格判断', () => {
    const phrase = '欢迎应届生，２ ～ ４ 年客户端开发经验优先，不作硬性要求'
    const result = extract(phrase + '。熟悉网络请求。')
    expect(result.labels).toEqual(['经验年限'])
    expect(lines(result)).toEqual([phrase])
    expect(marks(result)).toEqual(['２ ～ ４ 年客户端开发经验'])
    expect(extract('工作年限要求：三年以上').labels).toEqual(['经验年限'])
    expect(extract('有 1.5 年开发经验优先').labels).toEqual(['经验年限'])
    expect(extract('公司要求具备 2 年开发经验').labels).toEqual(['经验年限'])
    expect(extract('工作经验：2 - 4 年开发或测试经验').labels).toEqual(['经验年限'])
  })

  it('从同一原句标出在读、时长与出勤，区分过去实习经历', () => {
    const phrase = '在读，须连续实习至少四个月，每周能到岗 3 个工作日'
    const result = extract(phrase)
    expect(result.labels).toEqual(['实习时长', '每周出勤', '学历与在读'])
    expect(lines(result)).toEqual([phrase])
    expect(marks(result)).toEqual(['在读', '实习至少四个月', '每周能到岗 3 个工作日'])
    expect(extract('到岗 ３ 天／周，实习期半年').labels).toEqual(['实习时长', '每周出勤'])
    expect(extract('能保证 3-6 个月的实习时间').labels).toEqual(['实习时长'])
    expect(extract('至少三个月实习经历；熟悉接口测试。').quotes).toEqual([])
  })

  it('优先展示要求，按完整原句去重，标题保留不同的届别', () => {
    const result = applicationChecks({
      title: '2028届测试生',
      requirements: '  ２８届优先。每周到岗三天  ',
      duties: '每周到岗三天\n协助研发。',
    })
    expect(result.labels).toEqual(['每周出勤', '毕业时间'])
    expect(result.quotes.map((q) => q.field)).toEqual(['任职要求', '任职要求', '岗位名称'])
    expect(lines(result)).toEqual(['２８届优先', '每周到岗三天', '2028届测试生'])
    expect(extract('毕业时间为 2027 年秋季至 2028 年春季').labels).toEqual(['毕业时间'])
  })

  it('结构化学历已展示时不重复，正文另有明确条件时保留', () => {
    expect(applicationChecks({ title: '技术岗', degree: '大专', duties: '大专及以上' }).labels).toEqual(
      [],
    )
    expect(
      applicationChecks({ title: '客服岗', education: '不限', description: '本科在读' }).labels,
    ).toEqual(['学历与在读'])
    expect(extract('不限学历，不限经验。').labels).toEqual(['学历与在读'])
    expect(extract('计算机专业硕士生').labels).toEqual(['学历与在读'])
    expect(
      applicationChecks({ title: '技术岗', degree: '本科', requirements: '本科优先，经验不限' }).labels,
    ).toEqual(['学历与在读'])
  })

  it('忽略企业介绍、福利说明、网页样式、链接、汇报周期和无条件正文', () => {
    const noise = [
      '本公司拥有十年软件开发经验。',
      '公司拥有12年行业经验。',
      '每周同步接口需求，项目周期3个月。',
      '上线日期 2026 年 10 月。',
      'https://example.test/2029届?a=3年开发经验',
      '安家费：硕士与博士分别享受相应补贴。',
      '.test {color:blue} #footer { content:"2029届" }',
      '岗位无需出差，欢迎投递。',
    ]
    for (const text of noise) expect(extract(text).labels, text).toEqual([])
    expect(applicationChecks({ title: '' })).toEqual({ labels: [], quotes: [] })
  })

  it('跨越多行和远距离的待遇清单、联系方式不会被读作岗位条件', () => {
    const offer =
      '薪酬福利：参照任职地标准，统一公布。\n技术岗博士年薪面议，硕士待遇另定。' +
      '\n安家费：根据录用年度和入职地区划分不同的标准，按年度分期发放，本科 2 万，硕士 3 万。' +
      '\n联系方式：招聘办公室。其他推荐岗位 / 市场岗 / 硕士研究生在学。'
    expect(extract(offer).quotes).toEqual([])
    expect(extract('安家支持：博士研究生可享住房补贴。').quotes).toEqual([])
    expect(extract('硕士补贴 3 万，博士补贴 5 万。').quotes).toEqual([])
    expect(extract('本科 1-2 万元，硕士 2 万元。').quotes).toEqual([])
    expect(extract('人才落户补助：研究生3万元。').quotes).toEqual([])
    expect(extract('#menu { color: black } 首页 就业政策 2029届毕业生信息表').quotes).toEqual([])
    const mixed = extract(offer + '\n任职要求：面向 2028 年应届毕业生，实习时间至少 3 个月。')
    expect(mixed.labels).toEqual(['实习时长', '毕业时间'])
    expect(lines(mixed)).toEqual(['任职要求：面向 2028 年应届毕业生，实习时间至少 3 个月'])
  })

  it('福利段前后的真实要求分别保留，下一字段可独立识别', () => {
    const result = applicationChecks({
      title: '研发实习生',
      requirements: '学历要求：本科及以上。福利待遇：有租房补贴。实习要求：每周出勤 4 天。',
      duties: '工作中由导师指导，2028年应届统招学生优先。',
    })
    expect(result.labels).toEqual(['每周出勤', '毕业时间', '学历与在读'])
    expect(lines(result)).toEqual([
      '学历要求：本科及以上',
      '实习要求：每周出勤 4 天',
      '工作中由导师指导，2028年应届统招学生优先',
    ])
    expect(extract('本科及以上，入职提供安家费。').labels).toEqual(['学历与在读'])
  })

  it('结构化岗位只有描述时也能读取，长句中保留原文且重复调用结果一致', () => {
    const description = '💻'.repeat(800) + '2029 届毕业生，实习 4 个月，每周不少于 4 天'
    const result = applicationChecks({ title: '', description })
    expect(lines(result)).toEqual([description])
    expect(result.quotes[0].field).toBe('岗位描述')
    expect(result.labels).toEqual(['实习时长', '每周出勤', '毕业时间'])
    expect(result).toEqual(applicationChecks({ title: '', description }))
  })
})
