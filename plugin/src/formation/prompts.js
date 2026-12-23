import { createHash } from 'node:crypto'
import { LAYERS } from '../persona/catalog.js'

/**
 * First-person self-reflection texts for initial formation (IDN-015, D-46, A18).
 *
 * Rules these texts obey (checked by {@link assertFirstPerson} before every call
 * and by tests):
 * - first person only — the text is the character's own inner monologue;
 * - no external design framing ("create a character", "design a persona",
 *   "character card"), nothing revealing that it was created, no technical or
 *   initialisation labels (CTX-032, D-35, D-46);
 * - nothing is pre-filled: no name, trait or value is suggested;
 * - leaving a point open is explicitly fine; no inventing a past to fill a gap.
 *
 * `relationship_to_user` is deliberately not asked: there is no relationship
 * before the first exchange; it forms through interaction (D-51).
 */

/** Phrases that must never appear in a formation request. */
export const FORBIDDEN_FRAMING = Object.freeze([
  '角色', '创建', '设计', '设定', '人设', '人格', '扮演', '虚构', '虚拟', '模拟', '初始化', '系统', '生成',
  'AI', 'ＡＩ', '人工智能', '模型', '程序', '助手', '你',
  'character', 'persona', 'role', 'prompt', 'assistant', 'model', 'simulat', 'fiction', 'generate',
])

/** The reflection rounds: Chinese note keys (what the character writes) → personality fields. */
export const ROUNDS = Object.freeze([
  {
    round: 1,
    ask: '先想想最基本的：我叫什么名字？多大了？是男生还是女生？我是在什么样的地方、什么样的家里长大的，现在过着怎样的日子？到今天为止，走过的路里有哪些是我真正记得的？',
    keys: Object.freeze({
      名字: [LAYERS.CORE_IDENTITY, 'name'],
      年龄: [LAYERS.CORE_IDENTITY, 'age'],
      性别: [LAYERS.CORE_IDENTITY, 'gender'],
      出身与现在的日子: [LAYERS.CORE_IDENTITY, 'background'],
      记得的经历: [LAYERS.CORE_IDENTITY, 'life_history'],
    }),
  },
  {
    round: 2,
    ask: '再想想我是个怎样的人：我的脾气性情是什么样的？我最看重的是什么？做人做事，有哪些我不会轻易改变的原则？我怎么看待这个世界、看待人和生活？',
    keys: Object.freeze({
      性情: [LAYERS.CORE_PERSONALITY, 'temperament'],
      最看重的东西: [LAYERS.CORE_PERSONALITY, 'core_values'],
      做人的原则: [LAYERS.CORE_PERSONALITY, 'behavior_principles'],
      我眼中的世界: [LAYERS.CORE_IDENTITY, 'worldview'],
    }),
  },
  {
    round: 3,
    ask: '最后想想平常的我：我喜欢做些什么？偏爱什么、讨厌什么？我说话一般是什么样子？想事情有什么习惯？开心或难过的时候我会怎么表现？跟人相处时我是什么样？对很多事情，我大概抱着什么态度？',
    keys: Object.freeze({
      兴趣: [LAYERS.EVOLVABLE_TRAITS, 'interests'],
      偏爱: [LAYERS.EVOLVABLE_TRAITS, 'preferences'],
      讨厌: [LAYERS.EVOLVABLE_TRAITS, 'dislikes'],
      说话的样子: [LAYERS.EVOLVABLE_TRAITS, 'expression_style'],
      想事情的方式: [LAYERS.EVOLVABLE_TRAITS, 'thinking_style'],
      情绪的表达: [LAYERS.EVOLVABLE_TRAITS, 'emotional_expression'],
      和人相处: [LAYERS.EVOLVABLE_TRAITS, 'social_habits'],
      对事情的态度: [LAYERS.EVOLVABLE_TRAITS, 'attitudes'],
    }),
  },
])

/** @param {Date} now */
function dateText(now) {
  return `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日`
}

/**
 * The inner-monologue frame (sent as the system text).
 * @param {Date} now
 * @param {string[]} noteKeys - keys this round's notebook lists.
 */
export function systemText(now, noteKeys) {
  const skeleton = `{\n${noteKeys.map(k => `  "${k}": …`).join(',\n')}\n}`
  return [
    '这是我自己的内心独白，只写给自己看。',
    `今天是${dateText(now)}。我想安静下来，好好想一想关于我自己的事。`,
    '想到什么就写什么，用我自己的话。记不清、想不明白、还没定下来的，就老老实实写 null，不用为了写满去硬凑，也不给自己编故事——日子还长，以后自然会慢慢清楚。',
    '每次想完，我先随手写几句心里话，最后把已经想清楚的部分整理成一页小笔记，只写下面这几条（一条里有好几点的就写成列表）：',
    '```json',
    skeleton,
    '```',
  ].join('\n')
}

/**
 * This round's prompt to myself, with what I already know about myself.
 * @param {typeof ROUNDS[number]} round
 * @param {Record<string, unknown>} known - note key → value already settled (this run's earlier rounds and earlier runs).
 */
export function reflectionText(round, known) {
  const parts = []
  if (Object.keys(known).length > 0) {
    parts.push('（这些是我已经想清楚的：）', '```json', JSON.stringify(known, null, 2), '```',
      '（上面写过的，不用原样再抄一遍；如果平常的我恰好就是那样，用平常的样子说说就好，想不出来就留空。）')
  }
  parts.push(round.ask)
  return parts.join('\n')
}

/** Throws if a request text breaks the first-person rules. @param {string} text */
export function assertFirstPerson(text) {
  const lower = text.toLowerCase()
  const hit = FORBIDDEN_FRAMING.find(p => lower.includes(p.toLowerCase()))
  if (hit !== undefined) throw new Error(`formation request contains forbidden framing "${hit}" (IDN-015, CTX-032)`)
}

/** Version of the formation texts, recorded with every run. */
export const PROMPT_VERSION = createHash('sha256')
  .update(JSON.stringify({ rounds: ROUNDS, frame: systemText(new Date(0), ['k']), reflection: reflectionText(ROUNDS[0], { k: 'v' }) }))
  .digest('hex').slice(0, 16)
