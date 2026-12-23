import { grams, overlap } from '../phase5/context.js'

// Only operate on the ordered, prefiltered owner turns of this conversation.
// The terms come exclusively from the current message. In particular, the
// assistant's guesses and the handover are never evidence of what was said.
const lookup = /记得|还记|之前|上[次回]|昨天|[说讲提]过|刚才|当时|那天|到底|后来|还叫|叫什么|哪天|什么颜色|什么材质|有说|告诉你|真的.{1,16}[吗?？]|你知道|是我说的|那.{1,12}呢[?？。]*$/u
const stop = /[了的呢吗呀啊是我你他她它么嘛吧也就才和与在到着没不很那这个有又只还说过去来得真最哪时几多后给叫对想都要以能下上]/gu
const parts = /还?记得|还记|之前|上[次回]|昨天|当时|那天|刚才|到底|后来|[说讲提]过|什么|哪个|那[个只盏台]|这个|有说|告诉你|知道|怎么|多少|自己/g
const when = r => r.occurred ?? r.created

function score(query, chars, text) {
  const hits = overlap(query,grams(text))
  // A single distinctive character can connect a compound with a
  // shorter later reference. Do not match arbitrary parts of Latin words.
  let common = 0
  for (const ch of chars) if (text.includes(ch)) common++
  return {paired:hits>0,weight:hits * 4 + common}
}

export function recallWindow(eligible, question) {
  if (!lookup.test(question) || eligible.length<=6) return []
  const terms = question.normalize('NFKC').split(parts)
  const query = new Set(terms.flatMap(part=>[...grams(part)]))
  const chars = new Set(terms.join('').replace(stop,'').match(/\p{Script=Han}/gu))
  if (!query.size && !chars.size) return []
  // Preserve chronology across topic collisions. Do not let a more recent
  // question displace either the original statement or a later correction.
  const old = eligible.slice(-102,-6)
  const matches = []
  for (const [i,r] of old.entries()) {
    if (r.body.length>240) continue
    const {paired,weight} = score(query,chars,r.body)
    if (weight) matches.push({i,weight,paired})
  }
  if (!matches.length) return []
  const exact = matches.filter(m=>m.paired)
  const hits = exact.length ? exact : matches
  const ranked = [...hits].sort((a,b)=>b.weight-a.weight || b.i-a.i)
  const anchors = [...new Set([ranked[0].i,hits.at(-1).i,hits[0].i,...ranked.map(m=>m.i)])].slice(0,4)
  const selected = new Set()
  let budget = 720
  const add = i=>{
    const row = old[i]
    if (selected.size>=8 || selected.has(i) || row.body.length>budget) return
    budget -= row.body.length
    selected.add(i)
  }
  for (const i of anchors) add(i)
  for (let distance=1;distance<=3;distance++) {
    for (const i of anchors) {
      const next=old[i+distance]
      if (!next || next.body.length>72 || Math.abs(when(next)-when(old[i]))>120000) continue
      add(i+distance)
    }
  }
  return [...selected].sort((a,b)=>a-b).map(i=>old[i])
}
