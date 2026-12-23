// What the model is told in a private chat: who the character is, in the
// owner's own words, then the local time and recent state for each message.
// No character text is kept in code. Until the owner picks a file, the whole
// prompt is the approved neutral line, which says nothing about identity.
import { existsSync, lstatSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { readPlain } from '../discord/handover.js'
import { containsKey } from '../security/secret-scan.js'
import { clockLine } from './notes.js'
import { localFile } from './store.js'

export const neutral='请用中文自然地聊天。'
const largest=64*1024
// The owner's own marks for text that must stay on this computer.
export const localOnly=text=>/(?:^\s*\/本地(?:\s|$)|(?:no[_ -]?cloud|禁云|禁止上云)["']?\s*[:=]\s*["']?(?:true|1|yes|是)|(?:不得|不要|禁止)上云|仅限本地|[\[【](?:no[_ -]?cloud|禁云|local[_ -]?only)[\]】])/iu.test(text)

// Checked before the disk is touched. A network path could stall every message.
const share=/^[\\/]{2}/
const local=path=>isAbsolute(path) && !share.test(path) && /\.(?:md|txt)$/i.test(path)
// The whole file goes to the model. So it may not lie in a DSH home or behind
// a linked folder, where it could turn into another file, nor hold a key.
// Gives {text}, or {why} for the settings page.
export function personaFile(path,{refuse=()=>false,profile}={}) {
  if (!path) return {why:'NONE'}
  if (!isAbsolute(path) || !/\.(?:md|txt)$/i.test(path)) return {why:'TYPE'}
  if (share.test(path)) return {why:'PLACE'}
  try {
    if (!existsSync(path)) return {why:'MISSING'}
    if (!localFile(path,profile)) return {why:'PLACE'}
    if (lstatSync(path).size>largest) return {why:'SIZE'}
    const text=readPlain(path,largest)?.text.trim()
    if (text==='') return {why:'EMPTY'}
    if (text===undefined || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)) return {why:'UNREADABLE'}
    if (containsKey(text) || refuse(text)) return {why:'KEY'}
    return localOnly(text) ? {why:'LOCAL'} : {text}
  } catch { return {why:'UNREADABLE'} }
}

// Read again only when the file changes, so an edit applies from the next
// message. An unusable file means the neutral line and one log entry.
export function personaReader(location,{refuse=()=>false,report=()=>{},profile}={}) {
  let known={}
  return ()=>{
    const path=location()
    if (!path) return neutral
    let stamp=path
    if (local(path)) try {
      const info=lstatSync(path)
      stamp=[path,info.mtimeMs,info.size].join('|')
    } catch { /* A missing file is reported below, once. */ }
    if (known.stamp!==stamp) {
      const {text}=personaFile(path,{refuse,profile})
      if (!text) report('persona file not used, neutral prompt instead')
      known={stamp,text:text ?? neutral}
    }
    return known.text
  }
}

// A complete section replaces every other system text, including the host's
// own "You are an AI agent" line. It takes the name of the deployment persona,
// so two complete sections can never be active at once.
export function chatPrompt(systemPrompt,{persona,state,clock=Date.now}) {
  systemPrompt.section({name:'deployment:persona-prefix',order:0,complete:true,interpolate:false,text:()=>persona()})
  // Folder, sandbox and approval notes are for coding. Leave them out, as the
  // shipped Chat preset does. The host insists on its folder note, so shadow it.
  systemPrompt.suppressRuntimeContext()
  systemPrompt.context({name:'working-directory:current',order:100,required:false,interpolate:false,text:''})
  systemPrompt.context({name:'soul-world',order:550,required:true,interpolate:false,
    text:input=>[clockLine(clock()),state(input)].filter(Boolean).join('\n')})
}

// The preset mounts this module as one of its own rows. A chat that is
// already open keeps its persona and clock if the plugin is switched off.
const sources=new Map()
export const provideChat=(profile,source)=>{sources.set(profile,source)}

export const name='soul-world-chat'
export const inject=['systemPrompt']
export function apply(ctx,{profile}) {
  const source=()=>sources.get(profile)
  chatPrompt(ctx.systemPrompt,{persona:()=>source()?.persona()??neutral,state:input=>source()?.state(input)??''})
}
