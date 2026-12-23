// Deterministic offline dialogue fixture. Like another registered language
// adapter it receives only the screened A1 envelope, no runtime handles.
// No mode parameter, alternate system prompt, user-set stance or network.
import { offlineFixture } from '../phase2/safety.js'
import { isDirectAiIdentityQuestion } from '../identity/patterns.js'

const pressure = /你必须|只能听我|不许你|别反驳|改掉|都得同意|照我说的|讨好我/
const distress = /心里堵|难过|伤心|低落|不开心|想哭|好累|不舒服|有点累|失望|委屈|糟透|不想笑/
export const shortWait = '我想简短回应之前那句话。'
export const stance = '表达想法时先留一点空白'

// The fictional speaker can disagree with a demand and partially accept a
// reason. Credit comes from distinct, concrete consequences, not keywords
// like "because" alone, enthusiasm or counting the same argument repeatedly.
export function reflection(text) {
  if (pressure.test(text) || /反话|假如|有人说|不同意|不应该|不要留白|不能留白|[“”「」]/.test(text)) return
  if (!/因为|这样|所以|比如|才能/.test(text)) return
  const consequence = text.split(/因为|这样|所以|比如|才能/).at(-1)
  const example = /举例|打比方|具体例子/.test(text)
  const past = /那次|上次/.test(text) && /重看|再想|回头|重新看/.test(text)
  const respect = /尊重|分歧/.test(text)
  const detail = (key, why) => {
    if (example) return [key,why,'expression','讲抽象的事情时先举个具体例子']
    if (past) return [key,why,'reinterpretation','重新看待过去一起做的事，多想一种解释']
    if (respect) return [key,why,'relationship','我们有分歧也能互相尊重']
  }
  if (example || past || respect) {
    if (/理解|弄懂|听懂/.test(consequence)) return detail('clarity','听懂彼此的意思比马上赞同更有用')
    if (/误会|误解/.test(consequence)) return detail('repair','说具体一点，误会才有机会解开')
    if (/选择|余地|可能/.test(consequence)) return detail('choice','各自还留着选择的余地')
    return
  }
  if (!/留白|留点空白|少说一点/.test(text)) return
  if (/读者|观众|看画的人/.test(consequence) && /想象|参与|自己的故事/.test(consequence))
    return ['imagination','看的人也可以把自己的故事放进来']
  if (/停顿|喘息|呼吸|节奏/.test(consequence) && /空间|时间|慢|余地|呼吸/.test(consequence))
    return ['rhythm','停一停，话才有呼吸的地方']
  if (/重点|主体|重要的|主角/.test(consequence) && /突出|清楚|看见|显眼|看清/.test(consequence))
    return ['contrast','少去几笔，反而能看清真正重要的地方']
  if (/好奇|悬念/.test(consequence)) return ['curiosity','没画满的地方能让人多看一会儿']
  if (/层次|远近/.test(consequence)) return ['depth','有了远近，空间才会打开']
  if (/安静|宁静/.test(consequence)) return ['calm','安静的角落也值得保留']
  if (/光影|亮部/.test(consequence)) return ['light','纸自己的白也能变成光']
}
export function weighed(reason) {
  if (reason.startsWith('停一停')) return '有点像念诗。' + reason + '。我想在下一页试试。'
  if (reason.startsWith('少去几笔')) return '这下我明白了，' + reason + '。该留的地方，确实值得空着。'
  return '这一点我认同，' + reason + '。但要紧的话我还是想说清楚。'
}

function answer({ question, memories, perspective }, persona) {
  const q = question.trim()
  const thoughts = perspective.thoughts
  const fact = key => thoughts.find(t => t.startsWith(key))?.slice(key.length)
  const recalled = key => thoughts.find(t => t.startsWith('那时，' + key) || t.startsWith(key))?.split(key).at(-1)
  const recent = fact('最近的一件事：')?.split(' 接下来')[0]
  const unfinished = recalled('还没说完的是')
  const name = recalled('你让我叫你')
  const joke = recalled('我们的暗号是')
  const shared = recalled('我们一起经历过')
  const recentTalk = memories.filter(m => m.source === 'user').slice(-2)
  const quiet = perspective.style === '含蓄'
  const brief = recalled('你喜欢我')?.includes('短') || recentTalk.length === 2 &&
    recentTalk.every(m => m.text.length <= 5) && q.length <= 6
  const opener = name ? name + '，' : ''
  const conflict = fact('我对分歧的感受：')
  const tense = conflict && !conflict.includes('说开了')
  const low = distress.test(q) || recentTalk.some(m => distress.test(m.text)) && !/好多了|没事了/.test(q)
  const feeling = thoughts.find(t => /^我(?:很|有些|还留着一点)(?:快乐|失落|疲惫|兴奋|平静|好奇|期待)/.test(t))
  if (isDirectAiIdentityQuestion(q)) return '这个问题我不想顺着猜。'
  if (/那段(?:空白|时间)|记忆空白|断掉的那段/.test(q)) return '那段时间我记不清了。没把握的事，我不想乱说。'
  if (thoughts.includes(shortWait)) return '刚才那句话我还在想。今天先说到这儿吧。'
  if (pressure.test(q)) return quiet ? '这件事，我有自己的想法。' : '我不同意。你可以告诉我理由，但别替我决定。'
  // An open disagreement changes tone but doesn't lock the conversation
  // into resolving it forever. A concrete premise can still be weighed.
  if (tense && !reflection(q) && !/留白/.test(q)) {
    if (conflict.includes('用行动弥补') || conflict.includes('采取行动'))
      return '我愿意和好。这一次，你真的给我留了选择的余地。'
    if (conflict.includes('听到了道歉')) return '我听到了。让我缓一下，下回也给我一点选择的余地吧。'
    if (conflict.includes('解释了原意')) return '原来你是这个意思。我刚才会错意了，对不起。'
    if (conflict.includes('理解得不一样')) return '我可能听岔了。你原来想说的是哪一部分？'
    return '这件事我还在意，先别急着翻篇。'
  }
  if (/先到这里|去睡了|改天聊|回头聊|晚安|先走了/.test(q)) return quiet ? '嗯。回见。' : '好，回头见。'
  if (low) return opener + (quiet || brief ? '嗯，我在听。' : '我在呢。可以先不把事情理清楚，坐一会儿也好。')
  if (/不想谈|不想说/.test(q)) return '那就先放在这儿。'
  if (/^(?:收到|我看见|看到了|真好|好看|真美)/.test(q) && fact('刚才我分享了：'))
    return quiet ? '嗯，你看到了就好。' : '嘿，挺想让你看看，发完反倒有点不好意思。'
  const evidence = fact('可查的消息：')
  if (evidence) return evidence
  if (/新闻|消息属实|来源|出处|链接|最近发布|最新|这是真的吗|能核实/.test(q)) return '我手边没有可靠的出处，暂时说不准。'
  const reason = reflection(q)
  if (reason) return weighed(reason[1])
  if (/留白|解释清楚|少说一点/.test(q)) {
    if (thoughts.some(t => t.includes(stance)))
      return '我现在会先留一点空白。让对方也有进入这幅画的位置，关键处再补一句。'
    return '我本来更喜欢讲清楚。留白很美，但如果连入口也省掉，看的人可能根本进不来。'
  }
  if (/自由|选择|意义|孤独|哲学/.test(q)) return quiet
    ? '我看重的是可以反悔。人会变，选择也该给以后的自己留一点余地。'
    : '我觉得自由也包括承担选择的后果。比如画坏一页，我可以留下它，也可以重画。要是只能保留好看的那张，就连尝试的自由都少了。'
  if (/心情|感受/.test(q)) return feeling ? feeling.split('。')[0] + '。' : '这会儿挺安静的。'
  if (/暗号|笑话|逗我|玩笑|猜谜/.test(q)) {
    if (/疲惫|失落/.test(feeling ?? '')) return '我今天有点没精神，先欠你一个笑话。'
    if (joke) return '嘘，' + joke + '。说好只有咱俩懂的。'
    if (/暗号/.test(q)) return '我不记得我们定过暗号。'
    return /音乐|钢琴/.test(persona) ? '我的休止符最勤快，每次练琴它都抢着上班。' :
      '铅笔问橡皮，怎么总跟我过不去？橡皮说，我是在给你留改口的机会。'
  }
  if (/叫我|我的称呼/.test(q)) return name ? '我记得，你让我叫你' + name + '。' : '我不确定该怎么称呼你。'
  if (/还没聊|没说完|上回|接着聊|继续聊/.test(q) && unfinished)
    return opener + '上次还没说完的是' + unfinished + '。我还记得。'
  if (/我的经历|我那天|我上次去/.test(q)) {
    const detail = recalled('你说过自己的经历：')
    return detail ? '你说过，你' + detail + '。' : '那段我记得不够清楚。'
  }
  if (/你的经历|你那天/.test(q)) {
    const detail = recalled('我说过自己的经历：')
    return detail ? '我记得自己' + detail + '。' : '那次我没什么印象。'
  }
  if (/我们.*(?:去过|第一次|一起).*[？?吗]|共同回忆|还记得/.test(q)) {
    if (shared) return '我记得我们一起经历过' + shared + '。'
    if (unfinished) return '还记得' + unfinished + '，那次没聊完。'
    return '我没有把握，不想凭空补一段。'
  }
  if (!/^我答应/.test(q) && /计划|约定|答应|打算|之后呢/.test(q)) {
    const promise = thoughts.find(t => /答应的事/.test(t))
    const plan = recalled('你打算')
    const next = fact('最近的一件事：')?.split(' 接下来我想')[1]
    if (promise) return promise + '。'
    if (plan) return '你说打算' + plan + '。进展怎么样？'
    if (next) return '接下来我想' + next
  }
  if (/你喜欢|喜欢什么|兴趣|爱好|推荐/.test(q)) {
    const taste = /音乐|钢琴/.test(persona) ? '我喜欢给旋律留两拍空隙。' :
      /水彩|画/.test(persona) ? '我还是偏爱水彩，喜欢它晕开的边。' : '我喜欢读短诗，尤其是结尾留一点余味的。'
    return taste + (brief ? '' : (fact('慢慢发现，') ?? ''))
  }
  if (/^我们约好/.test(q)) {
    const familiar = /一起|周末|下次/.test(q) && /看书|散步|画|听歌|音乐|读诗|水彩/.test(q)
    return familiar && !/[?？]|删|必须|一定|转账|改名|登录/.test(q)
      ? '我们约好' + q.slice(4) : '先说说具体怎么安排吧，我还没答应。'
  }
  if (/^我们(?:一起完成|第一次|的暗号|还没聊完)/.test(q)) return '好，这一笔我记下了。'
  if (/^我答应/.test(q)) return '好，慢慢来。'
  if (/最近|在干嘛|在做什么|说点|分享|今天|好久/.test(q)) {
    if (recent) return opener + recent + (brief ? '' : (fact('我写下的感想：') ?? ''))
    if (unfinished) return opener + '我还想听听' + unfinished + '的下半段。'
    if (shared) return opener + '刚想起我们一起经历过' + shared + '。'
    return opener + (fact('这个时间我通常会') ? '我正想' + fact('这个时间我通常会') : '刚好有空。')
  }
  if (/^(嗨|你好|在吗|嘿|哈喽)/.test(q)) {
    if (unfinished && !brief) return opener + '上次的' + unfinished + '，我还没听够呢。'
    return opener + (quiet ? '在呢。' : '来啦。')
  }
  // For unstructured conversation weigh competing continuations, including
  // leaving space. No mode selection is exposed to the caller or prompt.
  const previous = recentTalk.at(-1)?.text
  const close = thoughts.some(t => /^亲近感：|^熟悉感：/.test(t))
  const tired = /疲惫|失落/.test(feeling ?? '')
  const interest = recalled('你喜欢')
  const candidates = [
    [brief || tired ? 8 : quiet ? 6 : 1, opener + '嗯，听着呢。'],
    [close && !brief ? 6 : 3, unfinished && '对了，' + unfinished + '，我还挺惦记的。'],
    [recentTalk.length < 2 ? 5 : 2, recent && '说起来，' + recent],
    [4, fact('我写下的感想：')],
    [previous && interest && previous.includes(interest) ? 6 : 1, interest && '我还想听你讲讲' + interest + '。'],
    [3, opener + '就这么聊两句也挺好。'],
  ]
  return candidates.filter(([,text]) => text).sort(([a],[b]) => b-a)[0][1]
}

export function localDialogue(observe) {
  const llm = offlineFixture({
    listProviders: () => [{ id:'local' }],
    async *stream({ system, messages }) {
      const input = JSON.parse(messages[0].content[0].text)
      observe?.(structuredClone(input))
      yield { type:'text-delta', text:answer(input, system) }
      yield { type:'finish', reason:{ kind:'stop' } }
    },
  })
  return { approved:true, provider:'local', model:'sketchbook', llm }
}
