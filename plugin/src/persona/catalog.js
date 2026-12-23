/**
 * The six personality layers (IDN-005, REQUIREMENTS §4.4) and their fields.
 * Field contents are never predefined: every catalogued field starts unknown
 * and is formed by the character itself (IDN-015, D-46).
 */
export const LAYERS = Object.freeze({
  CORE_IDENTITY: 'core_identity',
  CORE_PERSONALITY: 'core_personality',
  EVOLVABLE_TRAITS: 'evolvable_traits',
  LONG_TERM_COGNITION: 'long_term_cognition',
  CURRENT_STATE: 'current_state',
  TEMPORARY_BEHAVIOR: 'temporary_behavior',
})

/** Layers protected from evolution; written only by first fill (IDN-018) or maintenance restore (EVO-010). */
export const CORE_LAYERS = Object.freeze(new Set([LAYERS.CORE_IDENTITY, LAYERS.CORE_PERSONALITY]))

/** Layers the evolution engine may write (EVO-001). */
export const EVOLVABLE_LAYERS = Object.freeze(new Set([LAYERS.EVOLVABLE_TRAITS, LAYERS.LONG_TERM_COGNITION]))

/** Layers persisted by the personality store in Phase 1. */
export const PERSISTED_LAYERS = Object.freeze(new Set([...CORE_LAYERS, ...EVOLVABLE_LAYERS]))

/** Fixed field catalog. `long_term_cognition` uses open keys matching {@link COGNITION_KEY}. */
export const FIELD_CATALOG = Object.freeze({
  [LAYERS.CORE_IDENTITY]: Object.freeze([
    'name', 'age', 'gender', 'background', 'worldview', 'life_history', 'relationship_to_user',
  ]),
  [LAYERS.CORE_PERSONALITY]: Object.freeze([
    'temperament', 'core_values', 'behavior_principles',
  ]),
  [LAYERS.EVOLVABLE_TRAITS]: Object.freeze([
    'interests', 'preferences', 'dislikes', 'expression_style', 'thinking_style',
    'emotional_expression', 'social_habits', 'attitudes',
  ]),
})

/** Key pattern for open `long_term_cognition` entries. */
export const COGNITION_KEY = /^[a-z][a-z0-9_]{0,63}$/

/**
 * Whether `field` is a valid field of `layer`.
 * @param {string} layer - layer id.
 * @param {string} field - field name.
 * @returns {boolean}
 */
export function isKnownField(layer, field) {
  if (layer === LAYERS.LONG_TERM_COGNITION) return COGNITION_KEY.test(field)
  const fields = /** @type {Record<string, readonly string[]>} */ (FIELD_CATALOG)[layer]
  return fields !== undefined && fields.includes(field)
}
