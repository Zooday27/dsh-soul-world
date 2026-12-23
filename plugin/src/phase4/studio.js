// Local synthetic author. No callbacks, model or exterior facts. A stable
// project and a changing motif are separate from the persona's core.
const scenes = [
  ['窗沿积雨', '雨珠在窗沿排队，最后一颗偏要往回走', '一滴雨拐了个弯，回去找另一滴'],
  ['树影', '树影挪了一把椅子，午后的光跟着坐下来', '树把影子借给一张空椅子'],
  ['晚风', '风把晾衣绳拨成了低音', '风没学过谱子，晾衣绳却跟它合了拍'],
  ['街角的灯', '路灯亮得很慢，像有人在一点点拧开一颗星星', '天色轻了下来，一盏灯兜住它'],
  ['纸船', '一只折歪的小船在水洼里绕圈', '纸船的地图，只有巴掌大的一片天'],
  ['归鸟', '鸟群散开，天空露出一小块没缝好的蓝', '一根羽毛，比傍晚慢了一步'],
  ['杯里的月亮', '杯沿磕掉的那一角，刚好补在月亮上', '我喝到杯底，月亮还在'],
  ['台阶上的青苔', '台阶缝里那点绿，一层一层地探出了头', '春天走得很轻，鞋底只沾了一点绿'],
  ['巷口的铃', '小铃响过，巷子又静了好一阵', '风把钥匙还给了门前的铃'],
  ['书里的叶脉', '两页纸之间还夹着半片旧叶子', '那页我没读完，叶脉替我画了线'],
  ['远处的汽笛', '很远的一声汽笛，把傍晚拉得好长', '一声长笛，从暮色的针眼里穿了过去'],
]
const palettes = {
  paint: ['水彩', '调一小格颜色', '在纸边试色', '换成铅笔先勾轮廓', '水还没干，叠上去有点糊'],
  music: ['旋律', '哼一小段旋律', '给两小节留白', '改用手指轻敲节拍', '尾音总赶着下一拍'],
  writing: ['短诗', '记下一行小诗', '把几行字念出声', '试试把长句断开', '念到中间有点喘不过气'],
}
export function craft(persona) {
  const key = /音乐|钢琴|吉他|唱歌|作曲/.test(persona) ? 'music'
    : /水彩|画|素描|色彩/.test(persona) ? 'paint' : 'writing'
  const [interest, exercise, habit, adjust, trouble] = palettes[key]
  return { key, interest, exercise, habit, adjust, trouble, title: '《路边拾来的六' +
    ({ paint: '幅画', music: '首曲子', writing: '首诗' })[key] + '》' }
}

// These are the activities performed at the desk. The evolution engine
// may interpret them later; merely leaving the clock running is not proof.
const practices = [
  ['pair', '给作品配短句'],
  ['note', '收笔时，我在背面记了一句创作手记'],
  ['collect', '我把散页铺开，试着排成一组'],
  ['detail', '这回我从最小的细节下手'],
  ['space', '我删掉了最后一句解释，留了一点空白'],
  ['revisit', '翻了翻从前的草稿，我给边角的片段找到了新用处'],
  ['voice', '我试着把心情藏进一句短句里'],
  ['routine', '我给自己留了一个安静的下午'],
]

export function episode(slot, index, special, craft, prior, study, morning) {
  const cycle = Math.floor(index / scenes.length)
  const [subject, scene, verse] = scenes[(index + cycle) % scenes.length]
  const ending = ['留给明天醒来的人', '藏进一本厚书里', '就让这一页停在这里', '像一句没说完的悄悄话']
  const line = [verse, scene, '把' + subject + '折成一封信，' + ending[index % ending.length],
    '我给' + subject + '画了个小小的句号，又把它擦掉了'][cycle % 4]
  const greeting = special.length ? '赶上' + special.join('和') + '，给自己留了朵纸花。' : ''
  const event = { subject, special, inputs: [], plan: null }
  const attach = (text, plan, why, previous) => ({
    ...event, text: greeting + text, plan: { text: plan, reason: why, from: previous?.id ?? null },
    inputs: previous ? [previous.id] : [],
  })
  if (slot === 'morning') {
    const text = ['早饭后把桌面腾出一小块，刚好放得下今天的本子。', '茶还烫手，我已经翻到空白的那一页了。',
      '开窗时掉进来一片叶子。先把它夹好。', '想了半天，还是把桌子挪到了窗前。'][index % 4]
    event.feeling = special.length ? '快乐' : '期待'
    return attach(text,
      '上午想围着' + subject + craft.exercise, '想试试这个题材')
  }
  if (slot === 'study') {
    const difficult = index % 4 === 1
    event.feeling = difficult ? '失落' : '好奇'
    const note = difficult ? craft.trouble + '。这回得换个办法。' : scene + '。'
    return { ...attach('练习时，' + note, difficult ? craft.adjust : '下午把' + subject + '放进' + craft.title,
      difficult ? craft.trouble : '想把这次练习接着做完', morning), adjusted: difficult }
  }
  if (slot === 'walk') {
    event.feeling = index % 3 === 2 ? '疲惫' : '平静'
    return attach(['散步回来才发现，口袋里还揣着一粒圆石子。', '沿着小路绕了一圈，脚步慢下来。', '走累了，坐下来听了一阵叶子响。'][index % 3], '晚点把今天最想留下的片段写下来', '走了一圈有了点新想法')
  }
  const previous = prior?.work.part < 6 ? prior : null
  const part = (previous?.work.part ?? 0) + 1
  const finish = part === 6
  event.feeling = finish ? '兴奋' : '快乐'
  // A three-day workshop is independent of the evidence threshold.
  const [practice, note] = practices[Math.floor(index / 3) % practices.length]
  const text = (finish ? '我完成了' + craft.title + '。' : '') +
    (study?.adjusted ? '后来' + study.plan.text + '，倒比原来顺手。' : '') +
    (practice === 'pair' ? '' : note + '。') +
    (slot === 'chapter' ? '这阵子最想留住的是' : '我给') + subject +
    (slot === 'chapter' ? '。来，念一句给你听。' : '配了一行字。') + line + '。'
  const completed = attach(text, finish ? '歇一歇，再挑下一个题材' : '下一篇试试' + craft.habit,
    finish ? '六篇终于齐了' : '刚做完第' + part + '篇，想换个角度', previous)
  if (study) completed.inputs.push(study.id)
  completed.practice = practice
  completed.note = note
  completed.work = { source: 'original', title: craft.title, part,
    piece: line + '。', subject, beginning: previous?.work.beginning ?? previous?.id ?? null }
  return completed
}

export function goals(events, date, craft) {
  const studio = events.findLast(r => r.work)
  const part = studio?.work.part ?? 0
  const today = events.filter(r => r.date === date)
  const goal = (range, text, done, total) => ({ range, text, done, total,
    status: done >= total ? 'done' : done ? 'active' : 'planned' })
  return [
    goal('temporary', '今天给' + craft.interest + '找个题材', Number(today.some(r => r.slot === 'study' || r.work)), 1),
    goal('short', '先做出两篇能放在一起的作品', Math.min(2, part), 2),
    goal('long', craft.title, part, 6),
  ]
}
