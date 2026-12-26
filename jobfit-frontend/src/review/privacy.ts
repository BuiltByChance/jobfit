import { maskDetails } from '../imports/readResume'

// This is an editable export copy, independent of the original saved résumé and the matching score.
// Fold full-width contact characters without changing the spellings of unmasked text.
const hidden = '［已隐去］'
const personalLabel =
  /(?:真实姓名|姓名|姓\s?名|联系人|联系电话|电话号码|手机号?|电话|座机|微信号?|邮箱|电子邮件|联系地址|家庭住址|通讯地址|居住地址|现居地|籍贯|出生日期|身份证号?|证件号|学号|工号|QQ|联系方式|个人主页|学校名称|毕业院校|就读院校|所在学校|院校|公司名称|所在公司|工作单位|项目名称|name|address|e-?mail|mobile|phone|wechat|university|employer)[ \t]*[:：=][ \t]*(?!［已隐去］)[^，。；,;|｜\n\r]{1,180}/giu
const social =
  /(?:微信号?|微[信Xx]|QQ|联系我|钉钉|座机|电话|手机|学号|工号|身份证|wechat|tel\b)[ \t]*[：:=]?[ \t]*[+a-z0-9_-][0-9a-z._+() -]{3,80}/giu
const links =
  /(?:\b(?:https?|ftp):\/\/|www\.|(?:github|gitee|gitlab|linkedin)\.(?:com|cn)\/)[^\s，。；、,;|｜]+/giu
const spacedMail =
  /[a-z0-9._%+-]{1,128}[ \t]*(?:@|＠|\[(?:at)\]|\(at\))[ \t]*[a-z0-9.-]{1,253}(?:[ \t]*(?:\.|。|\[dot\])[ \t]*[a-z]{2,63})?/giu
const phone = /(?<!\d)(?:\+?\d{1,3}[ -.])?(?:\(?\d{2,4}\)?[ -.])?\d(?:[ .()-]?\d){6,17}x?(?!\d)/giu
const period = /^(?:19|20)\d{2}[.-](?:0?[1-9]|1[0-2])\s*-\s*(?:19|20)\d{2}[.-](?:0?[1-9]|1[0-2])$/u
const secret =
  /(?:\b(?:sk|ghp|github_pat|AKID)[_-][a-z0-9_-]{8,}|(?:password|口令|密码|密钥|api[-_ ]?key|令牌|token)\s*[:=：]\s*[^，。；,;\s]{1,512})/giu
const organization =
  /[\p{Script=Han}A-Za-z0-9·]{2,35}(?:技师学院|职业学院|大学|学院|中学|股份有限公司|有限责任公司|有限公司|集团公司)(?!习|生|历|本科|教育)/gu
const profileName =
  /^(?!(?:项目经历|技能|专业技能|个人简历|简历|基本信息|个人信息|教育经历|工作经历|实习经历|求职意向|任职要求|岗位职责|岗位要求|岗位|职位|职责|要求|简介|关于我|联系方式|教育背景|技术栈))([ \t]*)(?:[\u3400-\u9fff][ \t]?){2,4}(?=[ \t]*[|｜·\n]|[ \t]+(?:男|女|电话|手机|邮箱|求职方向|应聘岗位))/u

export function maskForAnalysis(text: string) {
  const clean = text
    .replace(/\r\n?/gu, '\n')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/gu, '')
  let copy = maskDetails(clean).replace(/[０-９＋＠．－（）]/gu, (s) => s.normalize('NFKC'))
  copy = copy
    .replace(links, hidden)
    .replace(secret, hidden)
    .replace(personalLabel, hidden)
    .replace(spacedMail, hidden)
    .replace(social, hidden)
    .replace(/(?:家庭)?地址[ \t]*[:：][ \t]*[^，。；,;|｜\n\r]{1,120}/gu, hidden)
    .replace(phone, (number) => (period.test(number) ? number : hidden))
    .replace(organization, hidden)
    .replace(profileName, hidden)
  return copy
}

// Recheck on submit. Editing a masked copy invalidates consent and must never silently change
// the text between the user's final preview and the request.
export function needsMasking(text: string) {
  return (
    maskForAnalysis(text) !== text || /[@＠]|[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(text)
  )
}
