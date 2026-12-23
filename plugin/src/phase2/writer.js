// Model output is never supplied by a caller of remember/revise. This
// build has only synchronous, in-process M1 authoring, with no transport.
const purposes = { view: 'self_cognition', memory: 'memory_extraction', summary: 'memory_extraction' }
const provider = 'offline-cognition'
const model = 'fixture'
const semantic = "('memory','view','summary')"
const fields = ['id','kind','body','parents','controls','no_cloud','thread','prior','origin','created','born','material','occurred']
const payload = fields.map(name => 'NEW.' + name).join(',')
const placeholders = fields.map(() => '?').join(',')
// node:sqlite binds JS numbers as REAL. Match the STRICT table's INTEGER
// representation when serializing the exact pre-insert authorization.
const proposal = fields.map(name => ['id','no_cloud','thread','prior','created','born','material','occurred'].includes(name)
  ? 'CAST(? AS INTEGER)' : '?').join(',')

function authorRule(journal = '') {
  return `
    CREATE TRIGGER p2_author BEFORE INSERT ON p2_items
    WHEN NEW.kind IN ${semantic} AND NOT EXISTS (
      SELECT 1 FROM p2_writes w JOIN model_calls c ON c.id=w.call_id
      WHERE NEW.origin IS NULL AND w.item=NEW.id AND w.payload=json_array(${payload})
        AND c.purpose=CASE NEW.kind WHEN 'view' THEN 'self_cognition' ELSE 'memory_extraction' END
        AND c.provider='${provider}' AND c.model='${model}' AND c.outcome='ok'
        AND c.finished_at IS NOT NULL AND c.attempts=1
        AND NEW.born=(SELECT seq+1 FROM p2_head WHERE singleton=1)
    )
    ${journal}
    BEGIN SELECT RAISE(ABORT, 'WRITER_REQUIRED'); END;`
}

// New v2 stores and existing SC v2 stores share the same schema. Extend
// the insert gate transactionally on the first journal write. A staged
// row needs both this exact payload and the in-flight SOCIAL publication.
// The committed projection contains neither pending grants nor duplicate text.
function grantJournal(db, values, operation) {
  if (!db.isTransaction) throw new Error('WRITER_TRANSACTION')
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='p3_pending'").get()) {
    const journal = `AND NOT EXISTS (
      SELECT 1 FROM p3_pending j JOIN p2_publications p USING(operation)
      WHERE p.status='SOCIAL' AND p.seq=NEW.born
        AND p.seq=(SELECT seq+1 FROM p2_head WHERE singleton=1)
        AND j.item=NEW.id AND j.payload=json_array(${payload})
        AND NEW.kind='memory' AND NEW.origin='p3:'||json_extract(NEW.body,'$.type')||':'||NEW.id
    )`
    db.exec(`
      CREATE TABLE p3_pending (
        operation TEXT PRIMARY KEY REFERENCES p2_publications(operation),
        item INTEGER NOT NULL UNIQUE, payload TEXT NOT NULL
      ) STRICT;
      CREATE TRIGGER p3_issue BEFORE INSERT ON p3_pending
      WHEN NOT EXISTS (
        SELECT 1 FROM p2_publications WHERE operation=NEW.operation AND status='SOCIAL'
          AND seq=(SELECT seq+1 FROM p2_head WHERE singleton=1)
      )
      BEGIN SELECT RAISE(ABORT, 'WRITER_CLOSED'); END;
      DROP TRIGGER p2_author;
      ${authorRule(journal)}
      CREATE TRIGGER p3_consume AFTER INSERT ON p2_items WHEN NEW.kind='memory'
      BEGIN DELETE FROM p3_pending WHERE item=NEW.id; END;
    `)
  }
  db.prepare(`INSERT INTO p3_pending VALUES(?,?,json_array(${proposal}))`).run(operation, values[0], ...values)
}

export function installWriter(db) {
  // A grant lives only inside one M transaction. Consume the exact proposal
  // in the insert trigger. The committed receipt retains no text or prompt.
  db.exec(`
    CREATE TABLE p2_writes (
      call_id TEXT PRIMARY KEY REFERENCES model_calls(id),
      item INTEGER NOT NULL UNIQUE,
      payload TEXT
    ) STRICT;
    CREATE TABLE p2_write_refusals (
      id INTEGER PRIMARY KEY, at INTEGER NOT NULL, reason TEXT NOT NULL
    ) STRICT;
    CREATE TRIGGER p2_grant_once BEFORE INSERT ON p2_writes
    WHEN NEW.payload IS NULL OR EXISTS (
      SELECT 1 FROM p2_writes WHERE item=NEW.item OR call_id=NEW.call_id
    ) OR EXISTS (SELECT 1 FROM p2_items WHERE id=NEW.item)
      OR NOT EXISTS (
        SELECT 1 FROM model_calls c WHERE c.id=NEW.call_id AND c.outcome='ok'
        AND c.provider='${provider}' AND c.model='${model}' AND c.attempts=1
        AND c.finished_at IS NOT NULL AND c.purpose IN ('memory_extraction','self_cognition')
      )
    BEGIN SELECT RAISE(ABORT, 'WRITER_REPLAY'); END;
    CREATE TRIGGER p2_no_reopen BEFORE UPDATE ON p2_writes
    WHEN OLD.payload IS NULL OR NEW.payload IS NOT NULL OR
      OLD.call_id IS NOT NEW.call_id OR OLD.item IS NOT NEW.item
    BEGIN SELECT RAISE(ABORT, 'WRITER_CLOSED'); END;
    CREATE TRIGGER p2_keep_grants BEFORE DELETE ON p2_writes
    BEGIN SELECT RAISE(ABORT, 'WRITER_CLOSED'); END;
    ${authorRule()}
    CREATE TRIGGER p2_consume AFTER INSERT ON p2_items WHEN NEW.kind IN ${semantic}
    BEGIN UPDATE p2_writes SET payload=NULL WHERE item=NEW.id; END;
    CREATE TRIGGER p2_no_replace BEFORE INSERT ON p2_items
    WHEN EXISTS (SELECT 1 FROM p2_items WHERE id=NEW.id AND kind IN ${semantic})
    BEGIN SELECT RAISE(ABORT, 'WRITER_REPLACE'); END;
    CREATE TRIGGER p2_no_rewrite BEFORE UPDATE ON p2_items
    WHEN (OLD.kind IN ${semantic} OR NEW.kind IN ${semantic}) AND
      (NEW.body IS NOT NULL OR NOT EXISTS (
        SELECT 1 FROM p2_marks WHERE kind='DELETE' AND seq=(SELECT seq+1 FROM p2_head WHERE singleton=1)
      ) OR ${fields.filter(x => x !== 'body').map(x => 'NEW.' + x + ' IS NOT OLD.' + x).join(' OR ')})
    BEGIN SELECT RAISE(ABORT, 'WRITER_APPEND_ONLY'); END;
    CREATE TRIGGER p2_no_remove BEFORE DELETE ON p2_items WHEN OLD.kind IN ${semantic}
    BEGIN SELECT RAISE(ABORT, 'WRITER_APPEND_ONLY'); END;
  `)
}

export function insertItem(db, values, callId, journalOperation) {
  if (journalOperation) grantJournal(db, values, journalOperation)
  if (callId) {
    if (!db.isTransaction) throw new Error('WRITER_TRANSACTION')
    // Commit success and consume its grant in the very same transaction.
    const updated = db.prepare("UPDATE model_calls SET finished_at=?,outcome='ok' WHERE id=? AND outcome IS NULL")
      .run(new Date().toISOString(), callId)
    if (updated.changes !== 1) throw new Error('WRITER_REPLAY')
    db.prepare(`INSERT INTO p2_writes VALUES(?,?,json_array(${proposal}))`)
      .run(callId, values[0], ...values)
  }
  db.prepare(`INSERT INTO p2_items (${fields.join(',')}) VALUES (${placeholders})`).run(...values)
  if (journalOperation && db.prepare('SELECT 1 FROM p3_pending').get()) throw new Error('WRITER_UNUSED')
  if (callId && !db.prepare('SELECT 1 FROM p2_writes WHERE call_id=? AND payload IS NULL').get(callId))
    throw new Error('WRITER_UNUSED')
}

export function localCognition(db, writer, kind, input, validate, id) {
  const purpose = purposes[kind]
  db.prepare('INSERT INTO model_calls(id,purpose,provider,model,started_at,attempts) VALUES(?,?,?,?,?,1)')
    .run(id, purpose, provider, model, new Date().toISOString())
  const text = writer(Object.freeze({ purpose, kind, ...input }))
  if (text instanceof Promise) {
    text.catch(() => {})
    throw new Error('SYNCHRONOUS_WRITER_REQUIRED')
  }
  validate(text)
  return text
}
