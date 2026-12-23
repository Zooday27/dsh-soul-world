// This vocabulary is intentionally disjoint from identity, values and core
// personality. Only a new first-hand episode can start a transition.
const focus = {
  pair: 'interest', note: 'habit', collect: 'goal', detail: 'preference', space: 'view',
  revisit: 'reinterpretation', voice: 'expression', routine: 'lifestyle',
}
export const facets = Object.freeze([...Object.values(focus), 'relationship'])

function direction(facet, craft) {
  const ideas = {
    interest: ['给' + craft.interest + '配一行小诗', '给每组作品留一首收尾诗'],
    habit: ['留下一句创作手记', '做完一篇就重读自己的手记'],
    goal: ['把零散的小品凑成一辑', '给每一辑找一个共同的题目'],
    preference: ['从小景物开始构思', '把目光放在容易错过的细节上'],
    view: ['短短一句也能留住一个下午', '留白有时候比解释更贴切'],
    reinterpretation: ['过去攒下的片段也能成为作品', '以前的零散记录原来是串故事的线'],
    expression: ['用一个具体画面说感受', '试着用短句给画面收尾'],
    lifestyle: ['给自己留一段慢慢创作的时间', '让下午的创作成为一天的重心'],
  }
  return ideas[facet]
}

// A repeated observation advances a candidate once per civil day. Do not
// count diary entries, prompts, imported history or rereadings as evidence.
export function proposalWriter(batch, event, source = 'experience') {
  const { records, cfg, add, validate } = batch
  const snapshots = records.filter(r => r.type === 'p4-snapshot')
  const proposals = records.filter(r => r.type === 'p4-proposal' && r.source === source)
  return function propose(facet, value, sources, why, reasonKey) {
    const previous = snapshots.findLast(r => r.facet === facet)
    if (batch.blocked.has(facet) || previous?.value === value) return
    const prior = proposals.findLast(r => r.facet === facet && r.id > (previous?.id ?? 0))
    if (prior?.date === event.date) return
    const continued = prior && prior.value === value && prior.date < event.date
    const reasons = continued ? prior.reasons ?? [] : []
    if (reasonKey && reasons.includes(reasonKey)) return
    const evidence = [...(continued ? prior.evidence : []), ...sources]
    const dates = [...(continued ? prior.dates : []), event.date]
    const proposal = { facet, value, dates, evidence, reason: why, date: event.date,
      before: previous?.value ?? null, source, ...(reasonKey && {reasons:[...reasons, reasonKey]}), level: (previous?.level ?? 0) + 1 }
    // Bind comparisons as well as quoted evidence. No owner-proposed text
    // or explicit approval can enter the evolution writer.
    const parents = [...evidence, ...(previous ? [previous.id] : []), ...(continued ? [prior.id] : [])]
    if (!batch.fits(parents)) return
    validate(value)
    const candidate = add('proposal', proposal, event.at, parents)
    if (dates.length < cfg.evidenceDays) return
    const active = add('snapshot', { ...proposal, proposal: candidate.id,
      confidence: '反复经历', status: 'active' }, event.at, [candidate.id])
    batch.heads.set(facet, active.id)
  }
}

export function consider(batch, event, craft, relationship) {
  const propose = proposalWriter(batch, event)
  const snapshots = batch.records.filter(r => r.type === 'p4-snapshot')
  // Only the practice actually recorded in a new original work counts.
  const next = focus[event.practice]
  if (next && event.work.source === 'original') {
    const level = snapshots.findLast(r => r.facet === next)?.level ?? 0
    const idea = direction(next, craft)[level]
    if (idea) propose(next, idea, [event.id], '做' + craft.title + '时，' + event.note + '。')
  }
  // This facet can only consolidate the role's own repeated, delivered
  // perceptions. Never infer a belief about the owner from private hobbies.
  if (relationship) propose('relationship', relationship.value, [event.id, relationship.id],
    '整理作品时，又想起我亲口说过的相处感受。')
}
