// Three invented weeks in a store, for the owner's page about her: written by
// the real journal and the real outreach with a clock that is set by hand. The
// pictures are painted here as well. Synthetic text only.
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { imageBudget } from '../../src/model/image-budget.js'
import { openSharedWorld } from '../../src/phase2/runtime.js'
import { ensureStore, presence } from '../../src/native/store.js'

const minute=60000, hour=60*minute, day=24*hour

// A sky, a sun, some water and a paper boat, as a PNG.
export function painting([top,low,sun],size=320) {
  const chunk=(type,data)=>{
    const body=Buffer.concat([Buffer.from(type),data]), out=Buffer.alloc(body.length+8)
    out.writeUInt32BE(data.length)
    body.copy(out,4)
    out.writeUInt32BE(crc32(body),body.length+4)
    return out
  }
  const mix=(a,b,k)=>a.map((v,i)=>Math.round(v+(b[i]-v)*k)), rows=[]
  for (let y=0;y<size;y++) {
    const row=Buffer.alloc(size*3+1), v=y/size
    for (let x=0;x<size;x++) {
      const u=x/size, boat=v>0.56 && v<0.66 && Math.abs(u-0.45)<0.2-(v-0.56)*0.9, sail=v>0.36 && v<0.56 && Math.abs(u-0.45)<(v-0.36)*0.7
      const water=v>0.64, glow=Math.hypot(u-0.72,v-0.28)
      let c=mix(top,low,water ? 1-(v-0.64)*1.4 : v*1.2)
      if (glow<0.1) c=sun
      else if (glow<0.2) c=mix(sun,c,(glow-0.1)*10)
      if (water && Math.sin(v*90+Math.sin(u*14)*2)>0.86) c=mix(c,[255,255,255],0.35)
      if (sail) c=u<0.45 ? [250,250,246] : [226,229,232]
      if (boat) c=u<0.45 ? [240,241,238] : [205,210,216]
      row.set(c,x*3+1)
    }
    rows.push(row)
  }
  const head=Buffer.alloc(13)
  head.writeUInt32BE(size)
  head.writeUInt32BE(size,4)
  head.set([8,2,0,0,0],8)
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',head),chunk('IDAT',deflateSync(Buffer.concat(rows))),chunk('IEND',Buffer.alloc(0))])
}
const skies=[[[126,170,214],[236,222,206],[255,244,214]],[[52,62,104],[150,120,150],[250,236,200]],[[150,196,180],[232,240,222],[255,250,226]]]

// What she wrote, oldest first: [days ago, hour of the day in UTC+8, kind, text, more].
// before looks something up first, so that the new note is written with it in view.
export const written=[
  [20,10,'memory','对方喜欢在周末早上喝手冲咖啡。'],
  [15,21,'relationship','对方说话不急，这样聊天很自在。'],
  [14,15,'memory','对方养了一只橘猫，叫团子。'],
  [13,16,'feeling','听了一下午的雨。',{emotion:'平静'}],
  [12,11,'memory','对方的书桌靠着窗，窗外有一棵桂花树。'],
  [11,19,'event','把书架按颜色重新排了一遍。'],
  [10,15,'discovery','雨落在荷叶上的声音最低沉，因为叶面大。',{source:'https://www.example.com/rain'}],
  [9,20,'memory','团子怕打雷，一下雨就躲进衣柜。'],
  [9,22,'diary','今天的雨一直没停。知道了团子也怕打雷，忽然觉得离得近了一点。'],
  [7,11,'event','给窗台的薄荷换了大一点的盆。'],
  [6,16,'memory','对方现在改喝红茶了，咖啡喝了睡不着。',{before:'咖啡'}],
  [5,17,'memory','旧书店周五关门早。'],
  [5,22,'diary','翻到一本讲纸船的旧书，照着折了三只，有一只总是站不稳。'],
  [4,15,'discovery','桂花要在花刚开的清晨采，香味最浓。',{source:'https://www.example.org/osmanthus',skimmed:true}],
  [4,19,'feeling','整理了一整天的旧照片。',{emotion:'疲惫'}],
  [3,20,'relationship','觉得对方愿意把事情听完，也记得那些小事。'],
  [2,17,'memory','旧书店周五关门早。'],
  [1,20,'memory','对方下个月想学做桂花糕。'],
]

// now is the hour at which somebody looks. Everything else lies before it.
export async function weeks({store,identity,now,settings}) {
  const real=Date.now
  let at=now
  Date.now=()=>at
  const midnight=Math.floor((now+8*hour)/day)*day-8*hour
  const when=(days,h)=>midnight-days*day+h*hour
  let world
  try {
    ensureStore(store,identity)
    world=openSharedWorld({directory:store,clock:()=>at,scheduler:false,
      contact:{online:()=>true,compose:async()=>'薄荷剪一截插在水里，过几天也能生根。',send:async()=>({delivered:true})}})
    const journal=world.native
    const turn=()=>journal.open()
    const note=(kind,text,{before,...more}={})=>{
      const t=turn()
      if (before) journal.inspect(t,kind,before)
      return journal.save(t,kind,text,more)
    }
    at=when(16,20)
    let said=0
    const talk=(mine,hers)=>{
      const t=journal.begin('native:'+String(++said).padStart(64,'0'),mine,false,new Set())
      journal.replied(t,hers)
      return t
    }
    const plan=[...written.map(([days,h,...rest])=>({at:when(days,h),run:()=>note(...rest)})),
      {at:when(16,20),run:()=>{talk('晚上好','晚上好呀。');world.interaction.configure({enabled:true})}},
      // Told by a message of her own the next morning.
      {at:when(6,20),run:()=>note('share','薄荷插在水里也能生根。')},
      {at:when(5,10.5),run:()=>world.interaction.poll()},
      {at:when(4,12),run:()=>talk('真的能生根吗','能，我试过。')},
      // Something small on three days becomes a habit, on two days not yet.
      ...[8,7,6].map(d=>({at:when(d,22),run:()=>{const t=turn();t.seen.add(note('event',['绕着湖走了一圈。','路上捡到一片很红的叶子。','早起看见了薄雾。'][8-d]));journal.lean(t,{facet:'习惯',value:'清晨散步',why:'走完一圈，人会清醒很多。'})}})),
      ...[3,2].map(d=>({at:when(d,22),run:()=>{const t=turn();t.seen.add(note('event',['学会了折一种新的纸船。','泡了一壶桂花茶，喝到凉。'][3-d]));journal.lean(t,{facet:'偏好',value:'桂花茶',why:'香味很淡，不抢话。'})}}))]
    // Three pictures. Two were an avatar, one of them still is.
    const media=join(store,'media'), files=[]
    mkdirSync(media)
    for (const [i,[d,h,text]] of [[9,9,'一只纸船停在清晨的湖面上，远处有薄雾。'],[5,18,'傍晚的窗边，一只白色的纸船。'],[2,9,'浅绿色的水面上有一只纸船，太阳刚升起来。']].entries())
      plan.push({at:when(d,h),run() {
        const file=new Date(at+8*hour).toISOString().slice(0,10)+'-'+['1f3a9c','7b20de','c4581e'][i]+'.png'
        writeFileSync(join(media,file),painting(skies[i]))
        utimesSync(join(media,file),at/1000,at/1000)
        note('picture',text,{file})
        files.push(file)
        if (i!==1) journal.dress(turn(),{file,text})
      }})
    // The last hours.
    for (const [ago,...rest] of [[26,'feeling','想知道桂花糕要蒸多久。',{emotion:'好奇'}],[25,'share','今天折的纸船能立在水面上。'],
      [3,'feeling','窗台上的薄荷冒了新芽。',{emotion:'快乐'}],[1,'routine','在整理夏天拍的照片。']]) plan.push({at:now-ago*hour,run:()=>note(...rest)})
    plan.sort((a,b)=>a.at-b.at)
    for (const step of plan) if (step.at<now) {at=step.at;await step.run()}
    const near=presence(store,'desktop'), away=presence(store,'discord')
    near.mark(now-40*minute)
    away.mark(when(4,12))
    if (settings) {
      const folder=join(settings,'data')
      mkdirSync(folder,{recursive:true})
      const count=imageBudget(3,folder,()=>at)
      // The last two are from today, also shortly after midnight.
      for (const [time,record] of [[now-2*day,{result:'OK',stage:'DONE',status:200,waited:11000,reading:6000,bytes:180000}],
        [Math.max(midnight,now-30*minute),{result:'IMAGE_TIMEOUT',stage:'ANSWER',waited:120000,bytes:0}],
        [Math.max(midnight,now-20*minute),{result:'OK',stage:'DONE',status:200,waited:12000,reading:9000,bytes:240000}]]) {
        at=time
        count.settle(count.reserve(),record)
      }
    }
    return {files}
  } finally {
    world?.close()
    Date.now=real
  }
}
