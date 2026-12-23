// Only the remote wire is synthetic. DSH still plans the turn, assembles
// its tools and context, decodes SSE, performs calls and appends messages.
import { randomUUID } from 'node:crypto'
import { flash } from '../src/model/official.js'

function events(step) {
  const call=typeof step!=='string'
  const start={id:randomUUID(),type:'message',role:'assistant',model:flash,content:[],
    stop_reason:null,usage:{input_tokens:10,output_tokens:0}}
  const block=call?{type:'tool_use',id:randomUUID(),name:step.name,input:{}}:{type:'text',text:''}
  const delta=call?{type:'input_json_delta',partial_json:JSON.stringify(step.args)}:{type:'text_delta',text:step}
  const chunks=[
    {type:'message_start',message:start},
    {type:'content_block_start',index:0,content_block:block},
    {type:'content_block_delta',index:0,delta},
    {type:'content_block_stop',index:0},
    {type:'message_delta',delta:{stop_reason:call?'tool_use':'end_turn'},usage:{output_tokens:3}},
    {type:'message_stop'},
  ]
  return new Response(chunks.map(c=>'event: '+c.type+'\ndata: '+JSON.stringify(c)+'\n\n').join(''),
    {headers:{'content-type':'text/event-stream'}})
}

// A model that never answers. Like a real connection it ends on abort.
export const hang=Symbol('hang')
export function syntheticWire() {
  const requests=[], drawings=[]
  let steps=[]
  globalThis.fetch=async(url,init)=>{
    const address=String(url)
    // The drawing service, for one invented key.
    if (address==='https://ark.cn-beijing.volces.com/api/v3/images/generations' && init.method==='POST') {
      drawings.push({key:init.headers.Authorization,...JSON.parse(init.body)})
      return Response.json({data:[{b64_json:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='}]})
    }
    if (address==='https://api.deepseek.com/models') return Response.json({data:[{id:flash,object:'model',owned_by:'deepseek'}]})
    if (address!=='https://api.deepseek.com/anthropic/v1/messages' || init.method!=='POST')
      throw Error('OFFLINE')
    const data=JSON.parse(init.body)
    if(data.model!==flash || !steps.length)throw Error('UNEXPECTED')
    if (requests.length===40) requests.shift()
    requests.push(data)
    const step=steps.shift()
    if (step===hang) return new Promise((_,no)=>init.signal.addEventListener('abort',()=>no(init.signal.reason),{once:true}))
    return events(typeof step==='function'?step(data):step)
  }
  return {requests,drawings,arm(...next){steps=next},get pending(){return steps.length}}
}
export const tool=(name,args={})=>({name:'soul_'+name,args})
// The whole system prompt of one request, whichever wire form it takes.
export const systemText=body=>[body.system??[],...body.messages.filter(m=>m.role==='system').map(m=>m.content)].flat()
  .map(part=>typeof part==='string'?part:part.text).join('\n\n')
export function resultText(body) {
  const entries=body.messages.flatMap(m=>Array.isArray(m.content)?m.content:[])
  const result=entries.findLast(m=>m.type==='tool_result')
  if(!result || result.is_error) return ''
  const value=typeof result.content==='string'?result.content:result.content.map(t=>t.text).join('')
  return value
}
