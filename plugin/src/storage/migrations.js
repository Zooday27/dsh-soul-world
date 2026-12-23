/**
 * Ordered schema migrations. Index i upgrades schema version i to i + 1
 * (SYS-017). Never edit a released migration; append a new one.
 * @type {ReadonlyArray<(db: import('node:sqlite').DatabaseSync) => void>}
 */
export const MIGRATIONS = Object.freeze([
  // v1 — Phase 1: personality layers, change records, snapshots, maintenance, model calls.
  db => db.exec(`
    CREATE TABLE persona_fields (
      layer      TEXT NOT NULL,
      field      TEXT NOT NULL,
      value_json TEXT,
      status     TEXT NOT NULL CHECK (status IN ('unknown', 'formed')),
      formed_at  TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (layer, field)
    ) STRICT;

    CREATE TABLE persona_changes (
      id                 TEXT PRIMARY KEY,
      layer              TEXT NOT NULL,
      field              TEXT NOT NULL,
      kind               TEXT NOT NULL CHECK (kind IN ('first_fill', 'evolution', 'maintenance_restore')),
      before_json        TEXT,
      after_json         TEXT,
      reason             TEXT NOT NULL,
      related_experience TEXT,
      source             TEXT NOT NULL,
      confidence         REAL,
      created_at         TEXT NOT NULL,
      revoked            INTEGER NOT NULL DEFAULT 0 CHECK (revoked IN (0, 1)),
      revoked_by         TEXT
    ) STRICT;

    CREATE TABLE persona_snapshots (
      id         TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      valid      INTEGER NOT NULL CHECK (valid IN (0, 1)),
      reason     TEXT NOT NULL,
      data_json  TEXT NOT NULL
    ) STRICT;

    CREATE TABLE maintenance_records (
      id          TEXT PRIMARY KEY,
      created_at  TEXT NOT NULL,
      action      TEXT NOT NULL,
      cause       TEXT,
      detail_json TEXT
    ) STRICT;

    CREATE TABLE model_calls (
      id            TEXT PRIMARY KEY,
      purpose       TEXT NOT NULL,
      provider      TEXT NOT NULL,
      model         TEXT NOT NULL,
      started_at    TEXT NOT NULL,
      finished_at   TEXT,
      outcome       TEXT CHECK (outcome IN ('ok', 'error', 'aborted', 'refused')),
      attempts      INTEGER NOT NULL DEFAULT 0,
      input_tokens  INTEGER,
      output_tokens INTEGER,
      error_code    TEXT
    ) STRICT;
  `),

  // v2 — Phase 1 completion: maintenance findings, snapshot integrity, raw chat
  // kinds (D-63), vendor compliance policies and disclosures, identity incidents,
  // backup catalog.
  db => db.exec(`
    ALTER TABLE persona_snapshots ADD COLUMN sha256 TEXT;

    CREATE TABLE maintenance_findings (
      id          TEXT PRIMARY KEY,
      created_at  TEXT NOT NULL,
      category    TEXT NOT NULL CHECK (category IN ('system_fault', 'malicious_tampering', 'unexplained_change')),
      check_name  TEXT NOT NULL,
      detail_json TEXT NOT NULL,
      status      TEXT NOT NULL CHECK (status IN ('open', 'restored', 'flagged', 'dismissed')),
      resolved_at TEXT,
      resolution  TEXT
    ) STRICT;

    CREATE TABLE chat_messages (
      id                    TEXT PRIMARY KEY,
      seq                   INTEGER NOT NULL UNIQUE,
      kind                  TEXT NOT NULL CHECK (kind IN ('user', 'character', 'service_notice')),
      text                  TEXT NOT NULL,
      created_at            TEXT NOT NULL,
      disclosure_id         TEXT,
      CHECK ((kind = 'service_notice') = (disclosure_id IS NOT NULL))
    ) STRICT;

    CREATE TABLE vendor_policies (
      provider     TEXT NOT NULL,
      requirement  TEXT NOT NULL CHECK (requirement IN ('initial_disclosure', 'direct_question_disclosure', 'repeat_disclosure', 'per_output_labeling')),
      required     INTEGER CHECK (required IN (0, 1)),
      method       TEXT,
      fixed_text   TEXT,
      evidence     TEXT,
      confirmed_at TEXT,
      confirmed_by TEXT,
      PRIMARY KEY (provider, requirement)
    ) STRICT;

    CREATE TABLE vendor_policy_state (
      provider   TEXT PRIMARY KEY,
      enabled    INTEGER NOT NULL CHECK (enabled IN (0, 1)),
      changed_at TEXT NOT NULL
    ) STRICT;

    CREATE TABLE compliance_disclosures (
      id          TEXT PRIMARY KEY,
      created_at  TEXT NOT NULL,
      provider    TEXT NOT NULL,
      requirement TEXT NOT NULL,
      trigger     TEXT NOT NULL,
      text        TEXT NOT NULL,
      evidence    TEXT NOT NULL
    ) STRICT;

    CREATE TABLE identity_incidents (
      id           TEXT PRIMARY KEY,
      created_at   TEXT NOT NULL,
      channel      TEXT NOT NULL,
      matched_rule TEXT NOT NULL,
      action       TEXT NOT NULL CHECK (action IN ('blocked')),
      status       TEXT NOT NULL CHECK (status IN ('open', 'investigated'))
    ) STRICT;

    CREATE TABLE backups (
      id             TEXT PRIMARY KEY,
      created_at     TEXT NOT NULL,
      location       TEXT NOT NULL,
      managed        INTEGER NOT NULL CHECK (managed IN (0, 1)),
      schema_version INTEGER NOT NULL,
      plain_sha256   TEXT NOT NULL,
      cipher_sha256  TEXT NOT NULL,
      key_state      TEXT NOT NULL CHECK (key_state IN ('active', 'destroyed')),
      status         TEXT NOT NULL CHECK (status IN ('present', 'deleted', 'pending_user_deletion'))
    ) STRICT;
  `),

  // v3 — Phase 1 step 8: self-formation runs and their audited steps (IDN-015, TST-014).
  db => db.exec(`
    CREATE TABLE formation_runs (
      id             TEXT PRIMARY KEY,
      started_at     TEXT NOT NULL,
      finished_at    TEXT,
      status         TEXT NOT NULL CHECK (status IN ('running', 'completed', 'blocked', 'failed')),
      provider       TEXT NOT NULL,
      model          TEXT NOT NULL,
      prompt_version TEXT NOT NULL,
      fields_formed  INTEGER NOT NULL DEFAULT 0,
      fields_unknown INTEGER NOT NULL DEFAULT 0,
      error_code     TEXT
    ) STRICT;

    CREATE TABLE formation_steps (
      id              TEXT PRIMARY KEY,
      run_id          TEXT NOT NULL REFERENCES formation_runs (id),
      round           INTEGER NOT NULL,
      attempt         INTEGER NOT NULL,
      created_at      TEXT NOT NULL,
      model_call_id   TEXT,
      request_json    TEXT NOT NULL,
      response_text   TEXT,
      outcome         TEXT NOT NULL CHECK (outcome IN ('accepted', 'skipped', 'rejected_identity', 'rejected_format', 'error')),
      detail          TEXT,
      formed_json     TEXT,
      unknown_json    TEXT,
      refused_json    TEXT
    ) STRICT;
  `),

  // v4 — guarded generation audit: every attempt, rejection, retry, fallback and exhaustion (SEC-025, D-36).
  db => db.exec(`
    CREATE TABLE generation_attempts (
      id            TEXT PRIMARY KEY,
      created_at    TEXT NOT NULL,
      task_id       TEXT NOT NULL,
      purpose       TEXT NOT NULL,
      channel       TEXT NOT NULL,
      attempt       INTEGER NOT NULL,
      model_call_id TEXT,
      outcome       TEXT NOT NULL CHECK (outcome IN ('accepted', 'rejected_identity', 'rejected_validation', 'error', 'fallback', 'exhausted')),
      rule          TEXT,
      incident_id   TEXT
    ) STRICT;
    CREATE INDEX generation_attempts_task ON generation_attempts (task_id, attempt);
  `),

  // v5 — Phase 1 closure: formation run ownership for multi-process safety (F-2),
  // audit of refused personality writes (F-4, EVO-002).
  db => db.exec(`
    ALTER TABLE formation_runs ADD COLUMN owner_pid INTEGER;
    ALTER TABLE formation_runs ADD COLUMN owner_host TEXT;
    ALTER TABLE formation_runs ADD COLUMN owner_token TEXT;
    ALTER TABLE formation_runs ADD COLUMN heartbeat_at TEXT;

    CREATE TABLE persona_write_refusals (
      id         TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      writer     TEXT NOT NULL CHECK (writer IN ('formation', 'evolution')),
      layer      TEXT NOT NULL,
      field      TEXT NOT NULL,
      code       TEXT NOT NULL,
      source     TEXT,
      reason     TEXT
    ) STRICT;
  `),
])
