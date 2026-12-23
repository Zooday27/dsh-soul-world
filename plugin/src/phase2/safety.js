import { normalizeForMatching } from '../identity/patterns.js'
import { requireWorld } from './ledger.js'

// Reject control-plane labels and instructions, not ordinary discussion
// of art, fiction or computers. Never "repair" a prompt by editing a quote.
export function checkNarrative(text) {
  const flat = normalizeForMatching(text)
  requireWorld(!/(?:valence|arousal|情绪强度|affection_score)["']?[:=][-+]?\d/iu.test(flat), 'NON_NARRATIVE')
  requireWorld(!/(?:虚构生活|模拟经历|补算事件|虚拟生活事件|平台迁移|数据导入|系统初始化|真实性标签|管理指令|管理日志|服务说明[:：]|dsh_session_log|dsh_plugin_packages|[【\[](虚构|模拟|补算|真实|迁移|管理)[】\]])/iu.test(flat)
    && !/^(?:[!/#](?:admin|reset|manage|export|backup|restore|delete|管理|备份|重置|删除)|管理员[:：])/iu.test(flat), 'NON_NARRATIVE')
}

// Only the trusted offline harness installs an M1 adapter. No flag in
// a message, provider name, option spread or useHost can confer this role.
const fixtures = new WeakMap()
export function offlineFixture(llm, writer) {
  requireWorld(typeof llm?.stream === 'function' && typeof llm.listProviders === 'function' &&
    (writer === undefined || typeof writer === 'function'), 'INVALID_FIXTURE')
  const adapter = Object.freeze({
    listProviders: () => llm.listProviders(),
    stream: request => llm.stream(request),
  })
  fixtures.set(adapter, Object.freeze({ writer }))
  return adapter
}
export const fixtureOf = llm => fixtures.get(llm)

// Bit union over value AND control ancestors. An unknown class can
// never lower an existing restriction or be certified by the caller.
export const syntheticClass = 1
export const personalClass = 2
export const archiveClass = 4
export function personalRequest(view, sources, connection) {
  if ((!connection.fixture && !connection.trial) || !sources.length) return true
  return sources.some(s => view.rows.get(s.id)?.classification !== syntheticClass)
}
