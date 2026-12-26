import { useState } from 'react'
import type { Result, Resume } from '../types'
import { months, salary } from '../api'

type Props = { item: Result; resume: Resume; onRules: () => void; onCompare?: () => void }

export default function MatchPanel({ item: { job, match }, resume, onRules, onCompare }: Props) {
  const [expanded, toggle] = useState(false)
  const city = resume.city || '不限城市'
  const detail = [
    ['技能', match.skills, 60, match.covered.length + ' / ' + job.skills.length + ' 组技能有对应标签'],
    ['学历', match.education, 15, resume.education + ' · 岗位' + job.education],
    [
      '经验',
      match.experience,
      10,
      match.experience === null
        ? '未注明所需经验月数'
        : resume.experienceMonths + ' 个月 · 岗位' + months(job.experienceMonths),
    ],
    ['城市', match.city, 10, city + ' · 岗位在' + job.city],
    [
      '月薪',
      match.salary,
      5,
      match.salary === null
        ? job.salaryUnit === 'DAY'
          ? '日薪不与期望月薪比较'
          : salary(job)
        : (resume.expectedSalary ? resume.expectedSalary + ' 元/月' : '不限') + ' · 岗位' + salary(job),
    ],
  ] as const
  const title = match.missing.length
    ? '简历未提及 ' + match.missing.length + ' 组技能'
    : '技能标签全部匹配'
  return (
    <section className="analysis" aria-label="匹配分析">
      <div className="analysis-top">
        <div className="ring" aria-label={'匹配度 ' + match.total + '%'}>
          <svg viewBox="0 0 100 100" aria-hidden="true">
            <circle cx="50" cy="50" r="43" stroke="#dce6fa" />
            <circle
              cx="50"
              cy="50"
              r="43"
              stroke="#3765f5"
              pathLength="100"
              strokeDasharray={match.total + ' 100'}
              strokeLinecap="round"
            />
          </svg>
          <div>
            <strong>
              {match.total}
              <small>%</small>
            </strong>
            <span>匹配度</span>
          </div>
        </div>
        <div className="insight">
          <div className="panel-caption">
            <h3>{title}</h3>
            <div className="match-actions">
              {onCompare && (
                <button type="button" className="link" aria-haspopup="dialog" onClick={onCompare}>
                  对比简历
                </button>
              )}
              <button className="link" aria-expanded={expanded} onClick={() => toggle(!expanded)}>
                {expanded ? '收起明细' : '评分明细'}
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 16 16"
                  fill="none"
                  aria-hidden="true"
                  style={{ transform: expanded ? 'rotate(180deg)' : '' }}
                >
                  <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
                </svg>
              </button>
            </div>
          </div>
          <div className="skills">
            {match.covered.map((skill) => (
              <span key={skill} className="has" title="简历中已填写">
                <svg width="13" height="13" viewBox="0 0 15 15" fill="none" aria-hidden="true">
                  <path
                    d="M2.5 7.5L6 11l6.5-7"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                {skill}
              </span>
            ))}
            {match.missing.map((skill) => (
              <span key={skill} className="missing" title="简历未提及，待确认">
                <b>?</b>
                {skill}
              </span>
            ))}
          </div>
        </div>
      </div>
      {expanded && (
        <div className="score-details">
          {detail.map(([label, value, max, desc]) => (
            <div className="score-line" key={label}>
              <b>{label}</b>
              <span>{desc}</span>
              <strong>{value === null ? '不计分' : value + ' / ' + max}</strong>
            </div>
          ))}
          <p>
            获得{' '}
            <b>
              {match.skills +
                match.education +
                match.city +
                (match.experience ?? 0) +
                (match.salary ?? 0)}
            </b>{' '}
            / {match.available} 分，折合 {match.total}%。
            {job.skills.some((s) => s.includes(' / ')) ? '同一组中满足一项即可。' : ''}
            <button className="link" onClick={onRules}>
              查看规则
            </button>
          </p>
        </div>
      )}
    </section>
  )
}
