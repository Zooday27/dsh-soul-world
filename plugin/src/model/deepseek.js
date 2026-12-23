// Direct chat completions. No session, SDK, tools, network discovery or
// model-selected endpoint. Keep the secret inside the transport closure.
import { localSettings } from '../security/local-settings.js'
export { localSettings }
import { containsSecret } from '../security/secret-scan.js'
import { requireWorld } from '../phase2/ledger.js'
import { flash, officialModel } from './official.js'

const connections = new WeakMap()
const official = 'https://api.deepseek.com'
const limit = 256 * 1024
const failure = code => ({ type:'finish', reason:{kind:'error',failure:{ code, message:'DeepSeek request refused' }} })

async function completion(response) {
  if (!response.ok) {
    await response.body?.cancel()
    return null
  }
  const chunks = []
  let n = 0
  for await (const chunk of response.body) {
    n += chunk.length
    if (n > limit) throw new Error('RESPONSE_LIMIT')
    chunks.push(chunk)
  }
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)))
}

// Select the complete group, never mix a key and another source's endpoint.
export function deepSeekConnection({ enabled = false, localFile = false, fetcher = globalThis.fetch,
  trustedOrigin = official } = {}) {
  if (enabled !== true) return null
  const file = localFile === true ? localSettings() : {}
  const source = Object.hasOwn(file,'DEEPSEEK_API_KEY') ? file : process.env
  const key = source.DEEPSEEK_API_KEY
  if (!key?.trim()) return null
  const base = source.DEEPSEEK_BASE_URL || official
  const configured = source.DEEPSEEK_MODEL || flash
  const model = trustedOrigin === official ? officialModel(configured) : configured
  requireWorld(/^[\x21-\x7e]{12,512}$/.test(key) && !model.includes(key) &&
    /^[a-z0-9._-]{1,64}$/i.test(model) && !containsSecret(model) &&
    typeof fetcher === 'function', 'DEEPSEEK_CONFIG')
  let url
  try { url = new URL(base) } catch { throw new Error('DEEPSEEK_CONFIG') }
  requireWorld(process.env.NODE_TLS_REJECT_UNAUTHORIZED !== '0' &&
    url.protocol === 'https:' && url.origin === trustedOrigin && !url.username &&
    !url.password && !url.search && !url.hash && !base.includes(key) &&
    /^\/(?:v1\/?)?$/.test(url.pathname), 'DEEPSEEK_CONFIG')
  const endpoint = url.href.replace(/\/$/,'') + '/chat/completions'
  const provider = url.origin === official ? 'deepseek-official' : 'deepseek-custom'
  const matches = text => typeof text !== 'string' || text.includes(key)
  const llm = Object.freeze({
    listProviders: () => [{id:provider}],
    async *stream({system,messages,signal,provider:target,model:chosen,maxTokens}) {
      try {
        if (signal.aborted || target !== provider || chosen !== model ||
            messages.length !== 1 || messages[0].role !== 'user' || messages[0].content.length !== 1 ||
            messages[0].content[0].type !== 'text') return yield failure('REFUSED')
        const content = messages[0].content[0].text
        if ([system,content].some(t => containsSecret(t) || matches(t))) return yield failure('REFUSED')
        // Invoke fetch before the first await, under the same release cut.
        const response = await fetcher(endpoint, {
          method:'POST', signal, redirect:'error', credentials:'omit', cache:'no-store',
          headers:{ 'Content-Type':'application/json', Authorization:'Bearer ' + key },
          body:JSON.stringify({ model, stream:false, thinking:{type:'disabled'}, max_tokens:maxTokens,
            messages:[{role:'system',content:system},{role:'user',content}] }),
        })
        const data = await completion(response)
        if (!response.ok) return yield failure(({401:'AUTH',402:'BALANCE',429:'RATE_LIMIT'})[response.status] ?? 'SERVER')
        const choice = data?.choices?.[0]
        const text = choice?.message?.content
        if (choice?.finish_reason === 'length') return yield {type:'finish',reason:{kind:'max-tokens'}}
        if (data?.choices?.length !== 1 || choice?.finish_reason !== 'stop' ||
            choice.message?.role !== 'assistant' || choice.message.tool_calls?.length ||
            typeof text !== 'string' || !text.trim() || text.length > 2048 ||
            /[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(text) || matches(text) || containsSecret(text))
          return yield failure('CONTENT_REFUSED')
        const {prompt_tokens:inputTokens,completion_tokens:outputTokens} = data.usage ?? {}
        if ([inputTokens,outputTokens].every(n => Number.isSafeInteger(n) && n >= 0))
          yield {type:'usage',usage:{inputTokens,outputTokens}}
        yield {type:'text-delta',text:text.trim()}
        yield {type:'finish',reason:{kind:'stop'}}
      } catch {
        // Never propagate HTTP error bodies, headers, SDK causes or URLs.
        yield signal.aborted ? {type:'finish',reason:{kind:'aborted'}} : failure('TRANSPORT')
      }
    },
  })
  const handle = Object.freeze({provider,model})
  connections.set(handle,Object.freeze({provider,model,llm,matches,endpoint,approved:true,timeout:30000}))
  return handle
}

export function resolveTrialModel(handle) {
  const route = connections.get(handle)
  requireWorld(route,'NOT_READY')
  return route
}
