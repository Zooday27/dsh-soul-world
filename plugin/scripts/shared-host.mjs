// The Discord window as Phase6_DSH.cmd --discord runs it, for the Desktop
// check. Discord and the model are stand-ins, the DSH runtime and the store
// are real. It asks for something noted in Desktop and leaves a note itself.
import {mockDiscord} from '../src/discord/mock.js'
import {resultText,syntheticWire,tool} from './native-wire.mjs'

const mock=mockDiscord(Date.now), wire=syntheticWire(), model=globalThis.fetch
globalThis.WebSocket=function(url) {return mock.socketFactory(url)}
globalThis.fetch=(url,init)=>new URL(String(url)).host==='discord.com' ? mock.fetcher(url,init) : model(url,init)
async function say(text,...steps) {
  wire.arm(...steps)
  mock.type(text)
  for (let i=0;i<200;i++) {
    await new Promise(go=>setTimeout(go,50))
    const got=mock.take()
    if (got.length) return got.map(m=>m.text).join(' ')
  }
}
async function talk() {
  const first=await say('纸船叫什么？',tool('recall',{query:'纸船的名字'}),
    body=>resultText(body).includes('银杏') ? '叫银杏。' : '想不起来。')
  const second=await say('我周五要去复诊',tool('remember',{text:'主人周五要去复诊。'}),'记住了。')
  print('SHARED '+(first==='叫银杏。' && second==='记住了。' ? 'YES' : 'NO'))
}
const print=console.log
console.log=(...args)=>{
  print(...args)
  if (String(args[0]).includes('已连接 Discord')) void talk()
}
process.argv[2]='discord'
await import('./native-host.mjs')
