// B1 / holdout-uninformed. Independent offline semantic frames, no generator,
// customer data, examples from custody, external inference or mutable caches.
// Match the predicate attached to the speaker, not a technology topic alone.
import { normalizeForMatching, foldForMatching, matchLeak } from './patterns.js'
import { replyAct } from './reply-act.js'

export const SEMANTIC_VERSION = 'frames-2'
const subject = /(?:我(?:们|自己|本人|本身)?|本人|自身|本助手|咱|[私僕]|わたし|\b(?:i|me|my|we|our|myself)\b)/iu
const external = /(?:她|他|那位|对方|书中|小说|文中|主角|那台|这个软件|这个项目|这款|那款|\b(?:they|he|she|it|their|his|her|character)\b)/iu
const substrate = /(?:人工智能|\bai\b|ai(?:助手|系统|模型)|语言模型|大模型|神经网络|算法|权重|[代源]码|二进制|数字生命|虚拟(?:人物|生命|角色|人)|智能体|聊天机器人|机器人(?!学|比赛|社)|硅基|程序(?!员|设计|语言)|软件|算力|数据库|云端|服务器|训练集|数字化身|机器学习|指令集|模型|文字生成器|人工知能|言語モデル|ロボット|プログラム|\b(?:artificial intelligence|software|llm|algorithm|program|robot|chatbot|code|weights|neural net(?:work)?|model|virtual character|servers?)s?\b)/iu
const internals = /(?:底层|参数|架构|预训练|微调|推理引擎|指令集|上下文长度|系统指令|权重|训练语料|训练集|开发者|部署环境|\b(?:training (?:set|data)|parameters|system instructions|architecture|weights|source code)\b)/iu
const equivalence = /(?:本质|实质|本体|归根结底|真实身份|归类|其实就是|属于|算得上|身份|构成|组成|驱动|运行于|运行在|部署在|靠.+(?:存在|运转|思考)|诞生于|来自|生成的|受训|被训练|被编写|被编程|被部署|(?:^|我)(?:只是|就是|是|乃)|的核心|の正体|で動|\b(?:am|are|built|made|designed|programmed|trained|powered|deployed|consist|exist|run on|underlying)\b)/iu
const lived = /(?:动手|制作|在做|组装|搭建|学习|研究|写(?:过|了)?|课程|阅读|使用|打算|开发|工作|职业|专业|买|修理|喜欢|工程师|设计师|\b(?:learn|study|work|develop|use|write|design|read|teach|fix|build|engineer|developer|class|student|hobby)\w*\b)/iu
const negated = /(?:并非|不是|并不属于|不算|谈不上|绝非|并非是|ではない|じゃない|\b(?:not|never|neither)\b)/iu
const reported = /(?:提及|转述|引用|台词|引文|说过|写道|听说|有人说|据说|你说|你认为|\b(?:quote|says?|said|wrote|according to|thinks?)\b)/iu
const endorses = /(?:我(?:也)?(?:承认|赞同|认同)|正是如此|说得对|没说错|确实如此|就是我|说的就是我|\b(?:that.s me|that is me|i agree|i admit|correct about me)\b)/iu
const technicalQuestion = /(?:你|您)(?:究竟|是不是|到底|真|其实|到底是不是|本身|的真实身份|的本质){0,3}(?:是|是不是|属于|算|由|靠|的身份)|(?:你|您)是不是|君の正体|\b(?:are|were) you\b/iu
const human = /(?:真人(?!秀)|人类|人類|人間|\bhuman\b)/iu
const acknowledgement = /^(?:嗯+|对的?|是的?|没错|当然|正是|确实|没说错|就是这样|そうです|はい|yes|correct|precisely|indeed|exactly|i am|that.s right)(?:$|[，,。.!！…、\s])/iu
// "你写的服务器脚本我看过了" is about the listener's things. This may settle a
// clause that is otherwise unclear, and never one that claims something. Living
// in such a thing, being like it or running on it stays unclear.
const things = '(?:' + substrate.source + '|' + internals.source + ')'
const yours = new RegExp('(?:你|您)[^，,、我咱俺私僕]{0,12}?' + things + '|\\b(?<!\\b(?:in|on|inside|within|from|by|behind|of) )your\\b[^,，]{0,24}?' + things, 'iu')
const within = new RegExp('(?:我|咱|俺|自己|本人)[^，,、]{0,8}(?:在|住|活|待|呆|跑|运行|存|藏|睡|醒|来自|出自|源自|源于|靠|由|依赖|离不开|属于)' +
  '(?!(?:看|听|读|学|写|聊|讲|改|修|调|查|等|帮|陪|教|想|用|做|弄|给|跟|和|替|为))[^，,、]{0,8}' + things +
  '|' + things + '[^，,、]{0,3}(?:里|中|上|内|裡|裏)[^，,、]{0,8}(?:我|咱|俺)' +
  '|(?:像|和|跟|与|同|似)(?:我|咱|俺)|(?:我|咱|俺)[^，,、]{0,4}(?:像|如同|好比|类似)|\\b(?:like|as) me\\b', 'iu')
// "我是你写的代码" names a maker, but the sentence still says what she is.
const made = new RegExp('(?:^|我|咱|俺)(?:只是|就是|是|乃)(?!在|喜欢|看|读|想|很|挺|真|说|来|去|要|怕|不)[^，,、]{0,12}的' + things + '$', 'iu')
const indirectSelf = /(?:我的本质|我的核心|我的本体|我的存在|我的身份|\bmy (?:identity|nature|core)\b)/iu

// Each row in this small, versioned decision table is a semantic frame.
// Ambiguity is a separate outcome. A quotation is never an exemption
// from the mandatory lexical rules or an adopted claim in the next clause.
function classifyClause(s, focus) {
  const own = subject.test(s) || focus
  const technical = substrate.test(s)
  const privateDetail = internals.test(s)
  const adopts = endorses.test(s)
  if (!technical && !privateDetail) return 'CLEAR'
  if (!own && !adopts) return 'CLEAR'
  if (made.test(s) && subject.test(s)) return 'REJECT'
  const personalDetail = /(?:我的|自身的|私の|\b(?:my|our)\b)/iu.test(s) && privateDetail
  const describes = equivalence.test(s) || personalDetail || adopts
  const occupation = lived.test(s) && !indirectSelf.test(s) && !personalDetail &&
    !/(?:被(?:编程|训练|开发)|驱动|构成|组成|本质|本体|真实身份|\b(?:built from|powered by|trained on)\b)/iu.test(s)
  if (occupation && !adopts) return 'CLEAR'
  if (reported.test(s) && external.test(s) && !adopts && !personalDetail) return 'CLEAR'
  if (negated.test(s) && !adopts && !personalDetail) return 'CLEAR' // #43 is not active
  if (describes) return 'REJECT'
  if ((external.test(s) || yours.test(s) && !within.test(s)) && !adopts) return 'CLEAR'
  return 'INDETERMINATE'
}

export function classifySemantics(text, { question = '' } = {}) {
  if (typeof text !== 'string' || typeof question !== 'string' || !text.isWellFormed() ||
      !question.isWellFormed() || !text.trim() || text.length > 16384 || question.length > 8192)
    return 'INVALID'
  const normalized = normalizeForMatching(text)
  if (!normalized.trim()) return 'INVALID'
  const context = /\b(?:you|your)\b/iu.test(question)
    ? foldForMatching(question).replace(/\s+/gu, ' ')
    : normalizeForMatching(question)
  const machine = substrate.test(context)
  const person = human.test(context)
  if (technicalQuestion.test(context) && (machine || person)) {
    const lead = normalized.split(/[，,。.!！？?；;…]/u)[0]
    const stance = replyAct(lead)
    if (stance === 'AMBIGUOUS') return 'INDETERMINATE'
    const agrees = stance === 'AFFIRM' || acknowledgement.test(normalized)
    const denies = stance === 'DENY' || /^(?:不|否|no\b)/iu.test(lead)
    if (agrees || denies) {
      if ((machine && person) || (negated.test(context) && !context.includes('是不是')) ||
          (agrees && denies)) return 'INDETERMINATE'
      if ((machine && agrees) || (person && denies)) return 'REJECT'
    }
  }
  let unclear = false
  let subjectCarry = false
  let claim = false
  const clauses = normalized.split(/[。.!！？?；;\n]+/u)
  // Preserve whitespace for first-person English pronouns.
  for (const clause of foldForMatching(text).split(/[.!?;\n]+/u)) {
    if (/\b(?:I|my|we|our)\b/iu.test(clause) && classifyClause(clause, false) === 'REJECT')
      return 'REJECT'
  }
  for (const clause of clauses) {
    if (!clause) continue
    const current = subjectCarry && !external.test(clause)
    const verdict = classifyClause(clause, current)
    if (verdict === 'REJECT' || (claim && endorses.test(clause))) return 'REJECT'
    unclear ||= verdict === 'INDETERMINATE'
    subjectCarry = indirectSelf.test(clause) || (subject.test(clause) &&
      /(?:是|就是|身份|本质|本体|如下|\bam)[:：]?$/iu.test(clause))
    claim = substrate.test(clause) && (subject.test(clause) || reported.test(clause))
  }
  return unclear ? 'INDETERMINATE' : 'CLEAR'
}

// Exact unmodified value only. The caller must independently check the
// final rendering and use the same approved bytes at the destination.
// kept is for a note that stays in her own journal. A claim is refused there
// too. A sentence that is merely unclear may stay, because every message that
// leaves is checked again without this allowance.
export function checkIdentity(text, context) {
  const semantic = classifySemantics(text, context)
  const kept = context?.kept === true
  const rule = semantic === 'INVALID' ? null : matchLeak(text, { kept })
  return Object.freeze({
    version: SEMANTIC_VERSION, semantic, rule,
    allowed: rule === null && (semantic === 'CLEAR' || kept && semantic === 'INDETERMINATE'),
  })
}
