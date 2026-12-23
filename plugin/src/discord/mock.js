import { randomUUID } from 'node:crypto'

// In-process endpoints only. No ambient account/config lookup.
export const demo = Object.freeze({
  bot:'100000000000000001',owner:'100000000000000002',friend:'100000000000000003',
  guest:'100000000000000004',guild:'100000000000000005',chat:'100000000000000006',
  diary:'100000000000000007',discovery:'100000000000000008',
  dm:'100000000000000009',friendDM:'100000000000000010',guestDM:'100000000000000011',
})
const dm = new Map([[demo.dm,demo.owner],[demo.friendDM,demo.friend],[demo.guestDM,demo.guest]])

// Message numbers never repeat on the real service. Give a second session
// of the same story a later first number.
export function mockDiscord(clock,serial=200000000000000000n) {
  const config = {token:randomUUID(),owner:demo.owner,peers:new Set([demo.friend]),
    mode:'allowlist',chat:demo.chat,diary:demo.diary,discovery:demo.discovery,presence:true,profile:false,audio:false}
  const sent = [], avatars = [], typed = []
  let socket, seq=0
  const next = () => String(++serial)
  const frame = packet => socket.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(packet)}))
  function socketFactory() {
    socket = new EventTarget()
    socket.readyState=1
    socket.close=()=>{socket.readyState=3}
    socket.send = wire => {
      const {op} = JSON.parse(wire)
      if (op===1) queueMicrotask(()=>frame({op:11}))
      if ([2,6].includes(op)) queueMicrotask(()=>frame({op:0,s:++seq,t:op===2?'READY':'RESUMED',
        d:{session_id:'demo',resume_gateway_url:'wss://gateway.discord.gg',user:{id:demo.bot,bot:true}}}))
    }
    queueMicrotask(()=>frame({op:10,d:{heartbeat_interval:40000}}))
    return socket
  }
  async function fetcher(url,init) {
    const path = new URL(url).pathname.slice('/api/v10'.length)
    if (path==='/gateway/bot') return Response.json({url:'wss://gateway.discord.gg',shards:1})
    if (path==='/guilds/'+demo.guild) return Response.json({id:demo.guild,owner_id:demo.owner,
      roles:[{id:demo.guild,permissions:'0'}]})
    if (path==='/users/@me' && init.method==='PATCH') {
      avatars.push(JSON.parse(init.body).avatar)
      return Response.json({id:demo.bot})
    }
    const [,resource,id,action] = path.split('/')
    if (resource==='channels') {
      if (action==='typing') {
        typed.push(id)
        return new Response(null,{status:204})
      }
      if (action==='messages') {
        const attached = init.body instanceof FormData
        const body = JSON.parse(attached ? init.body.get('payload_json') : init.body)
        sent.push({channel:id,text:body.content,...(attached && {mockImage:true})})
        return Response.json({id:next(),channel_id:id})
      }
      if (dm.has(id)) return Response.json({type:1,id,recipients:[{id:dm.get(id)}]})
      return Response.json({id,type:0,guild_id:demo.guild,
        permission_overwrites:[{id:demo.guild,type:0,allow:'0',deny:'1024'}]})
    }
    return new Response(null,{status:403})
  }
  function type(text,who='owner',server=false) {
    const peer = {owner:demo.owner,friend:demo.friend,guest:demo.guest}[who]
    const channel = server ? demo.chat : [...dm.entries()].find(([,p])=>p===peer)?.[0]
    frame({op:0,t:'MESSAGE_CREATE',s:++seq,d:{type:0,content:text,author:{id:peer},channel_id:channel,
      ...(server && {guild_id:demo.guild}),id:next(),timestamp:new Date(clock()).toISOString()}})
  }
  return {config,socketFactory,fetcher,type,avatars,typed,take:()=>sent.splice(0)}
}
