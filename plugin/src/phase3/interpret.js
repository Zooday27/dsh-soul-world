// Small offline reader for explicit speech acts. It is deliberately sparse:
// unrecognized, hypothetical and quoted statements produce no new belief.
// Never interpret a description of the owner's feelings as the role's own.
const hour = 3600000
const recoveryHours = {
  快乐: 8, 悲伤: 24, 生气: 3, 焦虑: 6, 兴奋: 2, 孤独: 12, 疲惫: 8,
  平静: 4, 好奇: 6, 期待: 12, 失落: 12, 不满: 6, 失望: 12,
}
export const emotions = Object.freeze(Object.keys(recoveryHours))
export const categories = Object.freeze(['topic', 'plan', 'milestone', 'conflict', 'goal', 'unfinished', 'habit'])

export function voice(persona) {
  if (/含蓄|内敛|慢热|寡言/.test(persona)) return '含蓄'
  if (/直率|坦率|直说|直爽/.test(persona)) return '直率'
  return '平和'
}

export function recoverEmotion(row, now) {
  const elapsedMs = Math.max(0, now - row.at)
  if (elapsedMs >= row.durationMs) return null
  return { ...row, elapsedMs, strength: Math.round(row.intensity * 1000 * 2 ** (-elapsedMs / row.halfLifeMs)) / 1000 }
}

// A new utterance is evidence of what was said, not of an external fact.
// Dependencies name only the judgments actually consulted in this transition.
export function interpret({ actor, text, history, feeling }, persona, names, current) {
  const owner = actor === 'owner'
  const mine = actor === 'role'
  const life = actor === 'life'
  const value = text.trim().replace(/[。！!]+$/u, '')
  if (!value || /[？?「」“”"『』\n]|假如|如果|要是|比如|举例|转述|开玩笑|他说|她说|听说|代为|角色扮演|并没有|才怪|并不想|反话|狗头/.test(value)) return []
  const out = []
  const strict = /守约|守信|重视约定|言出必行/.test(persona)
  function add(item, previous) {
    out.push({ item, previous })
  }
  function feel(name, intensity, reason, previous, expressed = false) {
    if (history && !expressed) return
    const halfLifeMs = (Object.hasOwn(recoveryHours, name) ? recoveryHours[name] : 8) * hour
    const layer = ['平静','疲惫','孤独'].includes(name) ? 'background' : 'episode'
    add({ type: 'emotion', name, layer, intensity, durationMs: 6 * halfLifeMs,
      halfLifeMs, trend: '自然缓和', reason, expressed }, previous)
  }
  // Only an admitted role utterance can author a relationship judgment.
  // Certainty belongs to that utterance. It never inherits a previous value.
  function bond(facet, statement, previous) {
    const confidence = /我(?:还)?不确定|也许|可能/.test(statement) ? '表达为不确定'
      : /我(?:很)?确定|我确信/.test(statement) ? '表达为确定' : '未表达'
    add({ type: 'relation', facet, value: statement, reason: /因为(.+)/.exec(statement)?.[1] ??
      '我在这次对话中说出了自己的看法', confidence }, previous)
  }
  function share(category, subject, previous) {
    add({ type: 'shared', category, subject }, previous)
  }

  // No inferred medical, financial or private family profile. Subjective
  // understanding is limited to the role's own interpersonal judgments.
  const sensitive = /抑郁|病|焦虑症|健康|服药|诊断|收入|欠债|负债|存款|财务|贷款|家庭|父母|离婚|宗教|身份证|护照/
  if (mine && sensitive.test(value)) return []
  // Explicit self-reports can name a personal feeling.
  if (life || mine) {
    for (const clause of value.split(/[。；、]/u)) {
      if (clause.length > 120) continue
      const match = /^我(?:有点|感到|觉得|很|特别|有些)([\p{L}]{1,12}?)(?:[，,]?因为|[，,：:]|$)/u.exec(clause.trim())
      if (match && names.has(match[1])) {
        feel(match[1], /有点|有些/.test(clause) ? 0.4 : /特别/.test(clause) ? 0.9 : 0.7,
          clause.trim(), null, true)
      }
    }
  }
  if (life) {
    // An internal episode can have a mood without reciting its label
    // aloud. Only the local author has this field, never a chat packet.
    if (feeling && names.has(feeling)) feel(feeling, 0.7, value)
    if (/^(?:我)?(?:完成了|收到了|学会了|通过了)/.test(value)) feel('快乐', 0.8, value.length <= 120 ? value : '今天发生的一件事')
    if (/^(?:我)?(?:错过了|丢了|弄丢了)/.test(value)) feel('失落', 0.65, value.length <= 120 ? value : '今天发生的一件事')
    return out
  }

  const together = /^(?:我们|咱们)(?:一起)?(聊了|讨论了|计划|约好|完成了|第一次|的目标是|想一起|还没聊完|还没说完|每次都|总是)(.{1,120})$/u.exec(value)
  if (together && !/^我们完成了约定/.test(value)) {
    const [, verb, subject] = together
    const category = { 聊了: 'topic', 讨论了: 'topic', 计划: 'plan', 约好: 'plan', 完成了: 'milestone',
      第一次: 'milestone', 的目标是: 'goal', 想一起: 'goal', 还没聊完: 'unfinished', 还没说完: 'unfinished',
      每次都: 'habit', 总是: 'habit' }[verb]
    share(category, subject)
    if (!history && (category === 'plan' || category === 'goal')) feel('期待', 0.65, '我们谈到了' + subject)
    if (!history && category === 'milestone') {
      feel('快乐', 0.85, '我们一起经历了' + subject)
      feel('兴奋', 0.72, '想和你记住这件事')
    }
    // The role may recognize a habit or accept a joint plan. An assertion
    // from the owner alone cannot bind the role or establish intimacy.
    if (mine && category === 'habit') bond('familiarity', value)
    if (mine && verb === '约好') promise('both', subject, 'open')
  }

  function promise(by, subject, status) {
    const existing = current('commitment', by + ':' + subject)
    if (status === 'open' ? existing?.status === 'open' : existing?.status !== 'open') return
    add({ type: 'commitment', by, subject, status }, status === 'open' ? null : existing)
    if (!history && by === 'owner' && status === 'done') {
      feel('快乐', 0.75, '你还记得我们的约定', existing)
    }
  }
  const pledged = /^(我答应|我承诺|我履行了承诺|我完成了承诺|我取消承诺|我们完成了约定|我们取消约定)[：:]?(.{1,100})$/u.exec(value)
  if (pledged && !/^我(?:答应|承诺)(?:不了|的是|过吗|过的|的话|不代表|了吗|的不是|才怪)/u.test(value)) {
    const [, verb, subject] = pledged
    const both = verb.startsWith('我们')
    if (subject.trim() && (!both || mine)) promise(both ? 'both' : actor, subject.trim(),
      verb.includes('取消') ? 'cancelled' : /履行|完成/.test(verb) ? 'done' : 'open')
  }

  if (mine) {
    for (const line of value.split(/[。；！]/u)) {
      const statement = line.trim()
      if (!statement || statement.length > 160) continue
      const body = statement.replace(/^(?:现在|这次|不过|后来|但|我确定|我确信|我很确定|我不确定|也许|可能)[，,]?/u, '')
      if (/^我(?:(?:愿意|很|一直|重新|暂时不|不再|没法)?信任你|对你(?:的信任)?(?:还)?有保留|想重新试着信任你)/.test(body))
        bond('trust', statement)
      else if (/^我(?:觉得)?(?:和你|跟你)(?:已经)?(?:很亲近|还不太亲近|有些疏远)/.test(body))
        bond('intimacy', statement)
      else if (/^我(?:已经)?(?:很熟悉你|还不熟悉你|对你很熟悉)/.test(body))
        bond('familiarity', statement)
      else if (/^我(?:觉得|发现|认为|开始觉得)你/.test(body) &&
        /意见|说|约定|感受|承诺|选择|尊重|听|商量|守信|可靠|理解|守时|认真|信任|诚实|在意|答应/.test(body))
        bond('perception', statement)
    }
  }

  // Do not reconstruct historical emotions from another person's behavior.
  if (owner && /^(?:谢谢你|多亏了你|你帮了我)/.test(value)) {
    feel('快乐', 0.8, '你特意向我道谢')
  }
  if (owner && /^我愿意听(?:你的|你不同的)意见/.test(value)) {
    feel('平静', 0.65, '可以放心说出不同意见')
  }
  if (owner && /^我记得你喜欢/.test(value)) {
    const what = value.slice('我记得你喜欢'.length)
    if (what.length >= 2 && /喜欢/.test(persona) && persona.includes('喜欢' + what)) {
      feel('快乐', 0.75, '你记得我喜欢' + what)
    }
  }

  const conflict = current('dispute')
  const open = conflict && conflict.status !== 'repaired' ? conflict : null
  function step(status, reason, previous) {
    add({ type: 'dispute', status, reason }, previous)
    // Index only the exchange here. Never store our interpretation as
    // something the other participant said.
    share('conflict', { open: '出现分歧', clarified: '解释原意', apology: '对方道歉',
      amends: '对方表示已采取行动', repaired: '我表达了和好意愿' }[status], previous)
  }
  const pressure = /^(?:你必须同意我|你只能听我的|不许你反对)/.test(value)
  const broken = /^我(?:又)?(?:失约了|没遵守约定|爽约了)/.test(value)
  if (owner && (pressure || broken)) {
    const why = pressure ? '我不同意被要求一味附和' : '你说没有遵守约定'
    step('open', why)
    feel(pressure ? '不满' : strict ? '失望' : '失落', pressure || strict ? 0.85 : 0.55, why)
    if (broken && /关心|担心/.test(persona)) feel('焦虑', 0.45, '我还不知道你为什么失约')
  } else if (owner && /^(?:你误会我了|我们有误会|我不同意你的看法)/.test(value)) {
    step('open', '我们理解得不一样，我想先听听你的意思')
    feel('好奇', 0.55, '我想弄清楚分歧')
  } else if (open && owner && /^(?:我的意思是|我想澄清|其实我想说)/.test(value)) {
    step('clarified', '你解释了原意，我愿意再听听', open)
    feel('平静', 0.5, '你愿意解释', open)
  } else if (open && owner && /^(?:对不起|我向你道歉|是我误会了)/.test(value)) {
    step('apology', '我听到了道歉，还需要时间和行动', open)
  } else if (open && owner && ['clarified', 'apology'].includes(open.status) &&
      /^(?:我已经补上|我已经按约定|我把选择权还给你)/.test(value)) {
    step('amends', '你愿意用行动弥补，我想自己决定怎么回应', open)
  } else if (open && mine && ['amends', 'clarified', 'apology'].includes(open.status) &&
      /^(?:我愿意和好|我接受你的道歉|这次误会说开了)/.test(value)) {
    step('repaired', '我愿意把这次分歧放下', open)
    if (!history) feel('平静', 0.85, '我们终于说开了', open)
  }
  return out
}
