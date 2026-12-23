// How a written answer becomes Discord messages. pieces() is the technical
// limit: Discord takes 2000 characters at a time. bubbles() is the manner of a
// chat: a few short messages instead of one page. Both only cut the text. They
// never drop, reorder or rewrite a word.

// Where a person would take a breath, best first.
const breath=[/\n[^\S\n]*\n\s*/gu,/\n/gu,/[。！？!?…]+[」』”"）)]*/gu,/[，,；;、\s]/gu]
// Code in fences, also one that was never closed, and web addresses stay whole.
const whole=/(`{3,})[\s\S]*?(?:\1`*|(?![\s\S]))|^(~{3,})[\s\S]*?(?:^\2~*|(?![\s\S]))|https?:\/\/[^\s<>，。！？；、）】」』]+/gmu
const wholes=text=>[...text.matchAll(whole)].map(m=>[m.index,m.index+m[0].length])
const inside=(spans,at)=>spans.find(([from,to])=>at>from && at<to)

// No cut in plain text falls in the first 65 % of a message, so the longest
// answer she may give, 6000 characters, takes five messages at most. Several
// blocks of 1000 characters that must stay whole can make it six.
export function pieces(text,most=1900) {
  const out=[]
  let rest=text.trim()
  while (rest.length>most) {
    const spans=wholes(rest)
    const limit=/[\uD800-\uDBFF]/.test(rest[most-1]) ? most-1 : most
    let cut=0
    for (const stop of breath) {
      const last=[...rest.slice(0,limit).matchAll(stop)].map(m=>m.index+m[0].length)
        .filter(at=>at>=most*0.65 && !inside(spans,at)).at(-1)
      if (last) {cut=last;break}
    }
    const block=!cut && inside(spans,limit)
    // Something that must stay whole goes to the next message as it is.
    if (block?.[0]>0) cut=block[0]
    const fence=block && !cut && /^(`{3,}|~{3,})([\w+#.-]*)/.exec(rest)
    if (fence) {
      // Code longer than one message. Each part is a code block of its own,
      // cut between two lines.
      const [open,mark]=fence, room=limit-mark.length-1
      const line=rest.lastIndexOf('\n',room)
      const at=line>most*0.3 ? line : /[\uD800-\uDBFF]/.test(rest[room-1]) ? room-1 : room
      out.push(rest.slice(0,at)+'\n'+mark)
      const more=rest.slice(at).replace(/^\n/,'')
      // Nothing but the closing line is left of it.
      rest=more.startsWith(mark) ? more.slice(mark.length).trim() : open+'\n'+more
      continue
    }
    out.push(rest.slice(0,cut||limit).trim())
    rest=rest.slice(cut||limit).trim()
  }
  return rest ? [...out,rest] : out
}

// A Chinese character says about as much as two Latin letters.
const weight=text=>[...text.replace(/\s/gu,'')].reduce((n,c)=>n+(c>'\u2e7f' ? 2 : 1),0)
const item=/^\s*(?:[-*+•]\s|\d{1,3}[.、)）])/u
// These lead to what follows: 「像这样：」, a heading.
const leads=/[:：]$|^#{1,3} [^\n]*$/u

// One message per paragraph, at most cap of them. least is the weight below
// which a paragraph is too short to stand alone. Only the 2000 characters can
// make it more than cap, because nothing is left out to keep the number down.
export function bubbles(text,{cap=4,least=24,most=1900}={}) {
  text=text.trim()
  if (!text) return []
  const spans=wholes(text), parts=[]
  let from=0
  for (const gap of text.matchAll(/\n(?:[^\S\n]*\n)+/gu)) {
    if (inside(spans,gap.index) || inside(spans,gap.index+gap[0].length)) continue
    parts.push([from,gap.index])
    from=gap.index+gap[0].length
  }
  parts.push([from,text.length])
  const of=([a,b])=>text.slice(a,b).trim()
  const size=i=>parts[i+1][1]-parts[i][0]
  const fits=i=>i>=0 && i+1<parts.length && size(i)<=most
  const join=i=>parts.splice(i,2,[parts[i][0],parts[i+1][1]])
  for (let i=0;i<parts.length;) {
    const now=of(parts[i]), next=parts[i+1] && of(parts[i+1])
    const tail=now.split(/\n\s*\n/u).at(-1)
    if (fits(i) && (weight(now)<least || leads.test(tail) || item.test(tail) && item.test(next))) join(i)
    else if (!next && weight(now)<least && fits(i-1)) join(--i)
    else i++
  }
  while (parts.length>cap) {
    const best=parts.keys().filter(fits).toArray().sort((a,b)=>size(a)-size(b))[0]
    if (best===undefined) break
    join(best)
  }
  const out=parts.flatMap(p=>pieces(of(p),most))
  const plain=out.length>cap ? pieces(text,most) : out
  return plain.length<out.length ? plain : out
}

// The time it takes to type the next one: from 0.8 seconds up to most.
export const pauseFor=(text,most=2000)=>Math.min(most,800+weight(text)*12)
