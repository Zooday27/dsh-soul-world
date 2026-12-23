/**
 * Placeholder detection shared by formation (normalisation) and maintenance (repair).
 * A placeholder labels a gap instead of stating something, e.g. "开心时的具体表现：null"
 * (found in the first live formation run).
 */
export const UNKNOWN_WORDS = Object.freeze(new Set(['', 'null', 'none', 'n/a', '不知道', '不清楚', '还没想好', '未知', '暂时不知道', '想不起来', '记不清', '无', '暂无', '待定']))
const PLACEHOLDER_ITEM = /[:：]\s*(?:null|none|n\/a|未知|无|暂无|不知道|还没想好|待定)\s*$/i

/** @param {unknown} item */
export function isPlaceholder(item) {
  if (typeof item !== 'string') return false
  const s = item.trim()
  return UNKNOWN_WORDS.has(s.toLowerCase()) || PLACEHOLDER_ITEM.test(s)
}

/**
 * Remove placeholder items from a stored value.
 * @param {unknown} value
 * @returns {{ value: unknown, removed: number }} `value` is `undefined` when nothing real remains.
 */
export function stripPlaceholders(value) {
  if (Array.isArray(value)) {
    const kept = value.filter(x => !isPlaceholder(x))
    return { value: kept.length > 0 ? kept : undefined, removed: value.length - kept.length }
  }
  if (isPlaceholder(value)) return { value: undefined, removed: 1 }
  return { value, removed: 0 }
}
