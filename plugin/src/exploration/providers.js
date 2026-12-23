import { publicQuery } from './topics.js'
import { requireWorld } from '../phase2/ledger.js'

// Trusted adapter configuration, never derived from an article or a message.
const publisher = /^[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/
const providers = new WeakSet()
export const registered = provider => providers.has(provider)
export function readingProvider(sources, search) {
  requireWorld(Array.isArray(sources) && sources.length > 0 && typeof search === 'function','PROVIDER')
  const catalog = Object.create(null)
  for (const {host,group,grade} of sources) {
    requireWorld(typeof host === 'string' && publisher.test(host) && !catalog[host] &&
      typeof group === 'string' && /^[a-z0-9-]{1,36}$/.test(group) &&
      ['primary','institute','media','community'].includes(grade), 'PUBLISHER')
    catalog[host] = Object.freeze({group,grade})
  }
  const provider = Object.freeze({ catalog:Object.freeze(catalog), search(query, {signal}) {
    requireWorld(publicQuery(query) && !signal.aborted,'TOPIC')
    return search(query,{signal})
  } })
  providers.add(provider)
  return provider
}

// A reviewed public JSON endpoint only. No discovery of arbitrary hosts,
// cookies, API keys, redirects, HTML, subrequests or pagination.
export function httpProvider({ enabled = false, endpoint, sources, fetcher = globalThis.fetch } = {}) {
  requireWorld(enabled === true, 'NETWORK_DISABLED')
  const u = new URL(endpoint)
  requireWorld(u.protocol === 'https:' && publisher.test(u.hostname) && u.href === endpoint &&
    !/\.(?:local|lan|internal|localhost)$/.test(u.hostname) && !u.username && !u.password &&
    !u.port && !u.hash && !u.search && /^\/[a-z0-9/_-]*$/i.test(u.pathname), 'ENDPOINT')
  return readingProvider(sources, async (query,{signal}) => {
    const url = new URL(u)
    url.searchParams.set('q',query)
    const response = await fetcher(url,{method:'GET',credentials:'omit',redirect:'error',
      referrerPolicy:'no-referrer',cache:'no-store',headers:{accept:'application/json'},signal})
    if (!response.ok || response.redirected || !/^application\/json(?:;|$)/i.test(response.headers.get('content-type')) ||
        Number(response.headers.get('content-length')) > 65536) {
      await response.body?.cancel()
      throw Error('FEED')
    }
    const bytes = []
    let size = 0
    for await (const part of response.body) {
      size += part.length
      requireWorld(size <= 65536, 'FEED_SIZE')
      bytes.push(part)
    }
    return JSON.parse(Buffer.concat(bytes).toString('utf8'))
  })
}
