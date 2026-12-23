// Local, bounded matching only. Never return the matched value or source text.
import { foldForMatching } from '../identity/patterns.js'

export const maskedTurn = '这条消息含敏感凭据，已遮蔽。'

// "密码是月亮" is a line from a game. "wifi 密码是月亮" opens something. The word
// alone proves nothing. It counts when it stands there like a record, when it
// belongs to somebody or to a real account, or when a credential follows it.
const word = String.raw`(?:password|passwd|passphrase|pwd|otp|one[\s-]*time[\s-]*(?:code|password)|(?:recovery|backup|verification)[\s_-]*(?:key|code)|密[码碼]|口令|[验驗][证證][码碼]|校验码|动态码|恢复码|备份码|助记词|[秘密私]钥)`
const issued = String.raw`(?:api[\s_-]*key|access[\s_-]*key(?:[\s_-]*id)?|client[\s_-]*secret|secret[\s_-]*key|token|authorization|令牌)`
const says = String.raw`["'”’」』]?\s*(?:[:=]|是|[为為]|\bis\b)\s*["'“‘「『《(\[]*`
const sets = String.raw`["'”’」』]?\s*[:=]\s*["'“‘「『《(\[]*`
// Words that say something about a password without giving it away.
const plain = String.raw`(?!(?:required|missing|wrong|incorrect|invalid|expired|empty|null|undefined|none|optional|correct|valid|needed|not|never|always|also|still|already|the|your|my|his|her|their|our|stored|saved|hidden|hashed|encrypted|something|unknown|string|number|boolean|object|any|void|true|false)(?![\w-]))`
const owner = String.raw`(?:(?:我|你|您|他|她|咱|家里?|公司|单位|学校|宿舍)们?|wi-?fi|无线网?|路由器|热点|网银|银行卡?|信用卡|支付宝?|微信|邮箱|[账帐][号户]|登[录陆]|开机|锁屏|解锁|手机|电脑|平板|保险[箱柜]|门锁|门禁|行李箱|服务器|数据库|后台|管理员|云盘|网盘|root|admin|vpn|ssh|github|gitlab|steam|discord|apple\s?id|icloud|google)`
const asked = String.raw`(?!什么|啥|多少|几|不|没|谁|哪|怎|否|吗|[错对空]的|一样|必须|需要|用来|为了)`
const mixed = String.raw`(?=[\w@#$%^&*!.+/=~-]*\d)(?=[\w@#$%^&*!.+/=~-]*[a-z])[\w@#$%^&*!.+/=~-]`
const records = [
  String.raw`(?:^|[\n\r{"'\[|;]\s*|[*#-]\s+|(?:用户名|[账帐][号户]|username)[^\n]{0,60}?)${word}${sets}\S`,
  issued + sets + plain + String.raw`[\x21-\x7e]{4,}`,
  owner + String.raw`的?\s*(?:新|旧|初始|默认|临时|登[录陆]|支付|开机|锁屏|解锁|后台|管理)*\s*` + word + says + asked + String.raw`[^\s?。!.…]`,
  word + says + plain + String.raw`(?:\d{3,}|(?=[\x21-\x7e]*[a-z0-9])[\x21-\x7e]{4,}|(?:[a-z0-9][\s-]){3,}[a-z0-9]|[零〇一二三四五六七八九幺两壹贰叁肆伍陆柒捌玖]{4,})`,
  word + says + String.raw`[^\n。;,、!?]{1,12}?(?:\d{4,}|${mixed}{4,})`,
  issued + says + String.raw`(?:[^\n。;,、!?]{0,12}?${mixed}{6,}|[\w.~+/=-]{16,})`,
].map(text => new RegExp(text, 'iu'))

// Forms that are a credential wherever they stand.
const formats = [
  /seedream[_ -]?(?:api[_ -]?key|secret)["']?\s*[:=]\s*\S/iu,
  /(?:discord[_ -]?bot[_ -]?token|discord[_ -]?token)["']?\s*[:=]\s*\S|\bBot\s+[\w.-]{24,}|\b[\w-]{22,30}\.[\w-]{6}\.[\w-]{24,}/iu,
  /(?:qq[_ -]?bot[_ -]?secret|app[_ -]?secret|allowed[_ -]?qq[_ -]?openid)["']?\s*[:=]\s*\S|\bqqbot\s+[\w.+/=-]{8,}/iu,
  /-----\s*begin\s+[\w -]{0,60}private\s+key\s*-----/iu,
  /\b(?:sk-(?:proj-|ant-)?[a-z0-9_-]{12,}|gh[pousr]_[a-z0-9_]{16,}|github_pat_[a-z0-9_]{20,}|AKIA[A-Z0-9]{16}|AIza[\w-]{30,})/iu,
  /\beyJ[\w-]{6,}\.[\w-]{8,}\.[\w-]{8,}/u,
  /[a-z][a-z0-9+.-]{0,20}:\/\/[^/\s:@]+:[^/\s@]+@/iu,
]
const rules = [
  ...formats,
  /\b(?:bearer|basic)\s+[\w.~+/=-]{8,}/iu,
  ...records,
  /(?:验证码|驗證碼|动态码|校验码|otp|verification code|one.time code)[\s:#-]{0,8}\d{4,10}|\b\d{4,10}\s*(?:是您的?|是你的?|is your)\s*(?:验证码|驗證碼|otp|verification code|one.time code)/iu,
  /(?:密码|口令|恢复密钥|access[_ -]?token|api[_ -]?key|recovery key)\s+[\w.+/=-]{6,}/iu,
]

// Credential formats only, for text the owner wrote as prose. A sentence such
// as "她的手机密码是生日" or "basic knowledge" is part of a story, not a key.
// A named setting with a value is one, whatever the key itself looks like.
const keys = [
  ...formats,
  /\b(?:bearer|basic)\s+(?:(?=[\w.~+/=-]*\d)[\w.~+/=-]{12,}|[\w.~+/=-]{24,})/iu,
  /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*_(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD)["']?\s*[:=]\s*["']?[\x21-\x7e]{4,}/u,
  /(?:api|access|secret|private)[\w -]{0,3}key(?:[\s_-]?id)?["']?\s*[:=]\s*["']?[\x21-\x7e]{8,}/iu,
  /(?:token|secret|password|passwd|pwd|authorization)["']?\s*[:=]\s*["']?(?=[\x21-\x7e]*\d)[\x21-\x7e]{12,}/iu,
]
export const containsKey = text => keys.some(rule => rule.test(foldForMatching(text)))

export function containsSecret(value) {
  if (typeof value !== 'string' || !value.isWellFormed() || value.includes('\0') ||
      value.length > 262144) return true
  const s = foldForMatching(value).replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu, '')
  return rules.some(rule => rule.test(s))
}

// Inspect the actual wire strings and their decoded JSON values. In
// particular a newline or quote in a registered notice is escaped in a
// serialized message. Bound traversal, reject non-text message parts.
export function requestParts(request) {
  const parts = []
  const add = s => {
    if (typeof s !== 'string' || s.length > 262144 || parts.length >= 1024)
      throw new TypeError('UNCHECKABLE_CONTEXT')
    parts.push(s)
  }
  if (request.system !== undefined) add(request.system)
  for (const m of request.messages ?? []) {
    if (!Array.isArray(m?.content)) throw new TypeError('UNCHECKABLE_CONTEXT')
    for (const c of m.content) {
      if (c?.type !== 'text') throw new TypeError('UNCHECKABLE_CONTEXT')
      add(c.text)
    }
  }
  const raw = parts.join('')
  if (raw.length > 524288) throw new TypeError('UNCHECKABLE_CONTEXT')
  for (const s of parts.slice()) {
    if (!/^\s*[\[{]/u.test(s)) continue
    let data
    try { data = JSON.parse(s) } catch { continue } // ordinary prose
    const queue = [data]
    for (const value of queue) {
      if (typeof value === 'string') add(value)
      else if (value && typeof value === 'object') {
        for (const [key, field] of Object.entries(value)) {
          if (queue.length >= 2048) throw new TypeError('UNCHECKABLE_CONTEXT')
          if (!Array.isArray(value) && typeof field === 'string') add(key + ':' + field)
          queue.push(field)
        }
      }
    }
  }
  if (parts.length > 1) add(raw)
  return parts
}
