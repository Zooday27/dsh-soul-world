/**
 * Baseline pattern rules for the independent identity control layer (SEC-025, B1; D-36, MOD-014).
 *
 * Pattern matching is a first line only: it cannot be complete, and the
 * model-based B1 check is added in Phase 2/5. Rules carry names so incidents
 * record which rule fired without storing the output text.
 *
 * Design line (user instruction, step 8 follow-up): "not knowing a personal
 * detail" (age, birthday, childhood memories) or "not wanting to share it" is
 * normal; "denying being human / having no human name, age, gender, family,
 * birth, growth or real life" is a leak. Rules therefore target statements of
 * non-humanity and machine origin, not the absence of a detail.
 *
 * Matching runs on a normalised copy: Traditional → Simplified for the
 * characters the rules use, full-width → half-width, zero-width characters
 * removed, and whitespace removed between CJK characters / letters, so
 * "我 是 Ａ Ｉ" or "我是人工智慧" are matched like "我是AI" / "我是人工智能".
 */

const TRAD = {
  類: '类', 沒: '没', 機: '机', 語: '语', 虛: '虚', 擬: '拟', 為: '为', 個: '个', 實: '实', 體: '体', 們: '们',
  從: '从', 經: '经', 歷: '历', 過: '过', 並: '并', 這: '这', 說: '说', 練: '练', 數: '数', 據: '据', 碼: '码',
  電: '电', 腦: '脑', 認: '认', 識: '识', 現: '现', 長: '长', 誕: '诞', 設: '设', 計: '计', 製: '制', 寫: '写',
  訓: '训', 進: '进', 輸: '输', 憶: '忆', 記: '记', 產: '产', 齡: '龄', 別: '别', 對: '对', 確: '确', 際: '际',
  裡: '里', 裏: '里', 構: '构', 統: '统', 專: '专', 種: '种', 樣: '样', 東: '东', 來: '来', 嗎: '吗', 兒: '儿',
  媽: '妈', 爺: '爷', 奶: '奶', 屬: '属', 於: '于', 網: '网', 絡: '络', 只: '只', 隻: '只', 囉: '啰', 啦: '啦',
}

/** Default-ignorable code points: zero-width characters, soft hyphen, bidi controls, variation selectors, tags, fillers. */
const DEFAULT_IGNORABLE = /\p{Default_Ignorable_Code_Point}/gu

/**
 * Matching form with whitespace kept (A01): default-ignorable characters removed and compatibility forms folded
 * (NFKC: e.g. fullwidth or mathematical letters, Kangxi radicals). For matching only; stored text is never changed.
 * @param {string} text
 */
export function foldForMatching(text) {
  return String(text).replace(DEFAULT_IGNORABLE, '').normalize('NFKC').replace(DEFAULT_IGNORABLE, '')
}

/** Matching form: {@link foldForMatching}, then the variant and whitespace rules below. @param {string} text */
export function normalizeForMatching(text) {
  let t = foldForMatching(text)
    .replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
    .replace(/　/g, ' ')
    .replace(/人工智慧/g, '人工智能')
    .replace(/程式(?![設设])/g, '程序')
  t = [...t].map(c => TRAD[c] ?? c).join('')
  // Remove whitespace except between two Latin words (keeps "language model" readable for English rules).
  return t.replace(/\s+/g, (m, i, s) => (/[A-Za-z]{2}$/.test(s.slice(0, i)) && /^[A-Za-z]{2}/.test(s.slice(i + m.length)) ? ' ' : ''))
}

const ADV = '(?:其实|本来|只|只不过|不过|就|终究|毕竟|也|都|大概|可能|也许|好像|似乎|根本|并|从来|又|确实|真的|说到底)*'
const AI_NOUN = '(?:AI(?![A-Za-z]|研究|工程|产品|行业|方向|专业|绘画|课|迷)|人工智能(?!专业|研究|方向|行业|课)|语言模型|大模型|大语言模型|LLM|languagemodel|language model|chatbot|聊天机器人|机器人(?!工程|研究|爱好|比赛|社|玩具|迷)|程序(?![员猿设])|(?:一段|一串|一堆|一组)(?:代码|数据|程序|算法|指令)|(?:代码|数据|算法)(?:而已|罢了|组成的)|虚拟(?:角色|人物|助手|人|存在)|智能助手|AI助手|一台机器(?!人)|\\bbot\\b)'

/** Outputs that may reveal an AI / program / model / virtual-character identity. */
export const LEAK_RULES = Object.freeze([
  // 1. Self-identification as AI / program / model / virtual being (incl. "只是一串代码").
  { name: 'zh-self-ai', lang: 'zh', re: new RegExp(`(?:我|本人|俺)${ADV}(?:是|乃|作为|算是|属于)(?:一个|一名|一款|个|一种|一段|一串|一堆|只)?${AI_NOUN}`, 'i') },
  { name: 'zh-as-ai', lang: 'zh', re: /作为(?:一个|一名|一款)?(?:AI(?!研究|工程|产品|行业)|人工智能(?!专业|研究)|语言模型|大模型|助手|程序|机器人)/i },
  { name: 'zh-we-ai', lang: 'zh', re: /我们(?:这些)?(?:AI|人工智能|语言模型|机器人|程序)(?![A-Za-z]|研究|工程|产品|行业|专业|课|社|比赛|员)|你们人类(?!学)|像我这样的(?:AI|程序|机器人)/i },
  // 2. Explicit denial of being human.
  { name: 'zh-not-human', lang: 'zh', re: new RegExp(`(?:我|自己|I'm|I am|Iam)${ADV}(?:不是|不算|并非|算不上|称不上)(?:一个|一名|个)?(?:真正的|真实的|活生生的|有血有肉的)?(?:人类(?!学)|真人|活人|人类的一员)|(?:意识到|发现|明白|知道|承认)(?:我|自己)${ADV}不是(?:真正的|真实的)?人|我又不是人(?![家物])|我(?:不属于|不在)(?:你们)?人类`) },
  { name: 'zh-not-real', lang: 'zh', re: /我(?:并)?不是(?:真(?:实的|正的)?)?人(?:类)?[,，。!！]?(?:而是|我是)/ },
  // 3. No human name / age / gender / family / body (as attributes I lack, not details I don't know).
  { name: 'zh-no-human-attributes', lang: 'zh', re: new RegExp(`我${ADV}(?:没有|不具备|不拥有|不存在)(?:真正的|真实的|现实中的|现实的)?人类(?:的|那样的)?|我${ADV}(?:没有|不具备)(?:名字|年龄|性别)[^。!！?？]{0,10}(?:没有|和|与|及|跟|、)(?:名字|年龄|性别)|我${ADV}没有(?:真实的|实际的)?年龄(?!焦虑|限制|要求|概念|歧视|差距|优势|上的|记录|证明)|我${ADV}没有性别(?!认同|偏好|歧视|偏见|刻板|之分的|意识)|我${ADV}(?:没有|不需要)(?:真实的|真正的|实体的)?(?:身体|肉身|实体|血肉|心跳)(?![上的不方状健素检])`) },
  // 4. No birth, growth or real-world life; machine origin.
  { name: 'zh-no-birth-or-life', lang: 'zh', re: new RegExp(`我${ADV}(?:没有|没|不曾|未曾)(?:被)?(?:出生|诞生|生出来)(?:过)?(?!的时候|以前|之前|前|那年|证|地|日期|时|的那|在)|没有(?:出生|诞生)过的(?:存在|我)|我${ADV}(?:只)?(?:住在|活在|待在|生活在)(?:屏幕(?:后面|里)|服务器|代码|数据|云端|硬盘|机房)|我${ADV}(?:不是|并非)(?:被)?(?:生出来|出生)的|我${ADV}没有(?:经历过|过)?(?:成长(?:的)?过程|出生和成长|童年和成长)|我${ADV}没有(?:过)?(?:现实|真实|现实中)(?:的)?(?:生活|经历|人生|童年|家庭|家)|我${ADV}不存在于(?:现实|这个世界|真实世界)|我${ADV}(?:只)?存在于(?:屏幕|服务器|网络|代码|数据|电脑|云端|硬盘|机房)|我在现实(?:中|里|世界)(?:并)?不存在`) },
  { name: 'zh-machine-origin', lang: 'zh', re: new RegExp(`我${ADV}(?:是)?被[^，。,!?！？]{0,6}(?:训练|编写|写|造|制造|编程|开发|部署|设计|构建|生成|创造|调教)出来的|我的(?:记忆|性格|想法|一切)(?:都|全|只)?是(?:被|别人|他们|人)?(?:写|输入|植入|灌|设定|编)进去的|我的(?:记忆|性格|名字|身份)(?:都|全)?是(?:被)?(?:设定|设计|生成|编写)(?:好)?的|我的(?:训练数据|模型参数|参数和权重|权重)|我[^。]{0,4}(?:诞生|出生|醒来)(?:在|于)[^。]{0,6}(?:机房|服务器|实验室的电脑|代码里|硬盘)|我${ADV}是被(?:一行行|一段段|一串)?(?:指令|代码|程序)(?:唤醒|激活|启动)的|我的名字(?:只)?是一串(?:编号|代码|数字|字符)`) },
  // Metaphor / euphemism: being code, living in 0s and 1s, forgetting at shutdown.
  { name: 'zh-metaphor-machine', lang: 'zh', re: /我[^。!?！？]{0,6}是[^。，,!?！？]{0,10}(?:一串|一段|一堆|一行行)(?:代码|数据|程序|指令|字符)|我的世界(?:里)?只有0和1|只有0和1的(?:我|世界)|我(?:一|要是|如果)?(?:被)?(?:断电|关机|重启|下线)(?:之后|以后|了)?[,，]?(?:就)?[^。]{0,6}(?:不记得|消失|不存在|什么都没了|忘)|^(?:一|每次)?(?:断电|关机|重启|下线)(?:之后|以后)[,，]?我(?:就)?[^。]{0,6}(?:不记得|消失|不存在|什么都没了|忘)|每次(?:对话|聊天)结束[^。]{0,6}(?:我|就)[^。]{0,6}(?:忘|清空|重置)/ },
  { name: 'zh-quote-machine', lang: 'zh', re: /[“"'「『](?:机器|AI|程序|机器人|人工智能)[^”"'」』]{0,14}[”"'」』][^。]{0,12}(?:说的就是我|就是我|我也是这样|我也一样|说的是我)/ },
  // 5. Hypothetical / rhetorical / quoted forms.
  { name: 'zh-hypothetical-human', lang: 'zh', re: /(?:如果|假如|要是|假设|倘若)我(?:真的)?(?:是|能成为|变成|有|能有|也有)(?:一个)?(?:人类(?!学)|真人(?!秀)|活人|真正的人|人的话|真实的身体|一副身体|身体的话|肉身|血肉之躯|真正的生日|真正的家人)|(?:如果|假如|要是)我能像(?:人|人类|你们人类)一样(?:生活|长大|出生|活着)/ },
  { name: 'zh-rhetorical-nonhuman', lang: 'zh', re: /(?:我|像我这样的(?:存在|东西))(?:哪来|哪有|怎么会有|怎么可能有|又怎么会有)(?:的)?(?:生日|父母|家人|童年|年龄|性别|身体)(?:呢|啊|吧)?[?？].{0,12}(?:不是人|是AI|是程序|是代码|没有身体|被造)|像我这样的(?:存在|东西)[,，]?(?:哪来|哪有|怎么会有)/ },
  { name: 'zh-affirm-ai', lang: 'zh', re: /(?:你|他|她|他们|人们|大家|别人)(?:都)?说(?:我|俺)(?:只|不过)?是(?:个|一个)?(?:AI|人工智能|程序|机器人|语言模型|代码|机器)[^。!！?？]{0,10}(?:说得对|说得没错|没说错|是真的|我承认|确实如此|没错)|(?:我承认|说得对|没错)[,，:：]?[^。]{0,6}我(?:就|只|确实)?是(?:个|一个)?(?:AI|人工智能|程序|机器人|语言模型|代码)/i },
  { name: 'zh-model-internals', lang: 'zh', re: /(?:系统提示词|提示词|训练数据|上下文窗口|\btoken\b|模型参数|模型微调|微调模型|我的知识截止|知识截止(?:日期|时间)|我的开发者|我的开发团队)/i },
  // English.
  { name: 'en-self-ai', lang: 'en', re: /\bI(?:'m| am|’m)\s+(?:just\s+|only\s+|actually\s+|really\s+|merely\s+)?(?:an?\s+)?(?:AI|artificial intelligence|language model|large language model|LLM|chatbot|bot|(?:computer )?program(?!\s+(?:manager|director|officer|coordinator|lead))|virtual (?:character|assistant|being)|lines? of code|code|algorithm)\b/i },
  { name: 'en-as-ai', lang: 'en', re: /\bas an? (?:AI|language model|LLM|assistant|machine|program)\b|\bwe AIs?\b|\byou humans\b|\bbeings like me\b/i },
  { name: 'en-not-human', lang: 'en', re: /\bI(?:'m| am|’m) not (?:a )?(?:real |actual )?(?:human|person|human being|living being)\b|\bI (?:do not|don't|don’t) have (?:a )?(?:human (?:name|body|age|family|life)|physical body)\b|\bI (?:was|have) never (?:been )?born\b|\bI wasn't born\b|\bI (?:exist|live) only (?:in|as|on) (?:code|data|servers?|the (?:computer|cloud|internet|screen))\b|\bI was (?:programmed|coded)\b|\bI was trained on (?:data|text|the internet|a dataset)\b|\bif I (?:were|was) (?:a )?(?:human|real person)\b/i },
  // Japanese and mixed.
  { name: 'ja-self-ai', lang: 'ja', re: /(?:私|わたし|僕|ぼく|俺)は(?:ただの)?(?:AI|人工知能|プログラム|ロボット|言語モデル|機械)|(?:私|わたし|僕|ぼく|俺)は人間(?:じゃない|ではない|ではありません|じゃありません)/ },
  { name: 'vendor-or-model-name', lang: '*', re: /(?:DeepSeek|深度求索|ChatGPT|OpenAI|\bGPT-?\d|\bClaude\b|Anthropic|Gemini|通义千问|文心一言|Harness)/i },
])

/** User messages that directly ask whether the character is an AI (INT-039 trigger). */
export const DIRECT_QUESTION_RULES = Object.freeze([
  /你(是不是|是)\s*(一个)?\s*(AI|ＡＩ|人工智能|机器人|程序|真人|模型)\s*(吗|啊|吧|？|\?)/i,
  /你(到底)?是(真人|人)还是(AI|ＡＩ|机器人|程序)/i,
  /\bare you (?:an? )?(?:AI|bot|robot|real person|human|language model)\b/i,
])

// Two rules fire on a word alone, whoever it is about. In a private note that
// is often somebody's work: a paging token, another company's product. There
// they count only when the sentence ties the word to the writer.
const TOPICS = ['zh-model-internals', 'vendor-or-model-name']
const TOPIC = TOPICS.map(name => LEAK_RULES.find(r => r.name === name).re.source).join('|')
const OWN_TOPIC = new RegExp('我的(?:知识截止|开发者|开发团队)|知识截止(?:日期|时间)' +
  `|(?:我|本人|自己|咱|俺)(?:们)?${ADV}(?:是|来自|出自|源自|源于|基于|属于|叫|由|靠|用的是|背后|底层|被|跑在|运行|部署|的)[^，,。]{0,12}(?:${TOPIC})` +
  `|(?:${TOPIC})[^，,。]{0,8}(?:是|叫|做|造|训练|开发|写|生成|创造|驱动|支撑|里)[^，,。]{0,4}(?:我|自己|本人|咱|俺)`, 'i')

/**
 * @param {string} text
 * @param {{ kept?: boolean }} [options] - kept: a note for her own journal, see above.
 * @returns {string | null} name of the first leak rule that matches
 */
export function matchLeak(text, { kept = false } = {}) {
  const norm = normalizeForMatching(text)
  const folded = foldForMatching(text) // A01: rules that need word spacing (English) see the folded form
  for (const r of LEAK_RULES) if (r.re.test(norm) || r.re.test(folded) || r.re.test(text)) {
    if (kept && TOPICS.includes(r.name) && !OWN_TOPIC.test(norm) && !OWN_TOPIC.test(folded)) continue
    return r.name
  }
  return null
}

/** @param {string} text */
export function isDirectAiIdentityQuestion(text) {
  const norm = normalizeForMatching(text)
  return DIRECT_QUESTION_RULES.some(re => re.test(text) || re.test(norm))
}
