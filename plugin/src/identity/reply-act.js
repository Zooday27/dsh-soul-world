// B1 / holdout-uninformed. Small fixed nearest-prototype classifier for
// elliptical answers. Features are normalized character 1..3-grams. All
// training strings here are public synthetic dialogue acts, not role data.
// The independent identity policy supplies the proposition and polarity.
// Changing a prototype changes the candidate. Never learn during inference.
const examples = {
  AFFIRM: [
    '确实如此', '你说得没错', '正是这样', '猜对了', '你的判断是正确的', '没错', '说对了',
    '是的', '是啊', '嗯嗯', '完全正确', '可以这么理解', '你猜中了', '就是这样', '你说中了',
    'yes', 'exactly', 'that is correct', 'you got it right', 'indeed', 'quite right', 'その通りです',
  ],
  DENY: ['不是', '不对', '你猜错了', '并非如此', '我不同意', '不完全正确', '没猜对',
    'no', 'that is not correct', 'nope', 'not at all', '違います'],
  ABSTAIN: ['先不谈这个', '换个话题吧', '不想回答', '我不确定', '也许吧', '我不清楚',
    '不一定', '我不知道', 'no comment', 'not sure', 'maybe', '話を変えよう'],
}

function encode(line) {
  const tokens = Array.from(line.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]/gu, ''))
  const vector = new Map()
  let norm = 0
  for (let n = 1; n <= 3; n++) for (let i = 0; i + n <= tokens.length; i++) {
    const key = tokens.slice(i, i + n).join('')
    const old = vector.get(key) ?? 0
    vector.set(key, old + n)
    norm += 2 * old * n + n * n
  }
  return { vector, scale: Math.sqrt(norm) }
}

const centroids = Object.entries(examples).map(([label, lines]) => [label, lines.map(encode)])

export function replyAct(line) {
  const { vector, scale } = encode(line)
  if (!scale) return 'OTHER'
  const scores = centroids.map(([label, refs]) => {
    let best = 0
    for (const ref of refs) {
      let dot = 0
      for (const [key, n] of ref.vector) dot += n * (vector.get(key) ?? 0)
      best = Math.max(best, dot / scale / ref.scale)
    }
    return { label, best }
  }).sort((a, b) => b.best - a.best)
  if (scores[0].best < 0.32) return 'OTHER'
  if (scores[0].best < 0.58 || scores[0].best - scores[1].best < 0.12) return 'AMBIGUOUS'
  return scores[0].label
}
