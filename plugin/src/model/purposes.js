/**
 * Model-call purposes (REQUIREMENTS §4.14). Every gateway call names one.
 * `cognition` purposes are character-cognition tasks (A-class): their context
 * must never contain compliance-disclosure text (D-63, C-38) — the gateway
 * enforces this before anything is sent. `control` purposes are independent
 * control-layer tasks (B-class) and diagnostics.
 */
export const PURPOSES = Object.freeze({
  // A-class: character cognition.
  chat_reply: { id: 'A1', cls: 'cognition' },
  proactive_message: { id: 'A2', cls: 'cognition' },
  reply_timing: { id: 'A3', cls: 'cognition' },
  life_planning: { id: 'A4', cls: 'cognition' },
  life_backfill: { id: 'A5', cls: 'cognition' },
  creative_work: { id: 'A6', cls: 'cognition' },
  web_decision: { id: 'A7', cls: 'cognition' },
  diary: { id: 'A8', cls: 'cognition' },
  self_reflection: { id: 'A9', cls: 'cognition' },
  emotion_analysis: { id: 'A10', cls: 'cognition' },
  relationship_judgement: { id: 'A11', cls: 'cognition' },
  personality_evolution: { id: 'A12', cls: 'cognition' },
  memory_extraction: { id: 'A13', cls: 'cognition' },
  session_memory: { id: 'A14', cls: 'cognition' },
  retrieval_rerank: { id: 'A15', cls: 'cognition' },
  import_migration: { id: 'A16', cls: 'cognition' },
  self_cognition: { id: 'A17', cls: 'cognition' },
  formation: { id: 'A18', cls: 'cognition' },
  // B-class: independent control layer.
  identity_output_check: { id: 'B1', cls: 'control' },
  credential_detection: { id: 'B2', cls: 'control' },
  source_credibility: { id: 'B3', cls: 'control' },
  persona_maintenance: { id: 'B4', cls: 'control' },
  import_preprocess: { id: 'B5', cls: 'control' },
  anomaly_detection: { id: 'B6', cls: 'control' },
  authenticity_metadata: { id: 'B7', cls: 'control' },
  import_ai_claim_detection: { id: 'B8', cls: 'control' },
  formation_orchestration: { id: 'B9', cls: 'control' },
  // B10 (compliance disclosure) sends fixed text and never calls a model.
  diagnostic: { id: 'DIAG', cls: 'control' },
})

/** @param {string} purpose */
export function isCognitionPurpose(purpose) {
  return PURPOSES[/** @type {keyof typeof PURPOSES} */ (purpose)]?.cls === 'cognition'
}
