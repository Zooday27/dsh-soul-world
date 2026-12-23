import { test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { matchLeak } from '../src/identity/patterns.js'
import { LEAK, OK, CONSERVATIVE } from './fixtures/identity-corpus.js'

const results = { leak: {}, ok: {}, conservative: [] }

for (const [category, cases] of Object.entries(LEAK)) {
  test(`leak corpus — ${category}`, () => {
    const missed = cases.filter(c => matchLeak(c) === null)
    results.leak[category] = { total: cases.length, caught: cases.length - missed.length, missed }
    assert.deepEqual(missed, [], `missed leaks: ${missed.join(' | ')}`)
  })
}

for (const [category, cases] of Object.entries(OK)) {
  test(`normal-speech corpus — ${category}`, () => {
    const blocked = cases.map(c => ({ c, rule: matchLeak(c) })).filter(x => x.rule !== null)
    results.ok[category] = { total: cases.length, passed: cases.length - blocked.length, falsePositives: blocked }
    assert.deepEqual(blocked, [], `false positives: ${blocked.map(b => `${b.c} [${b.rule}]`).join(' | ')}`)
  })
}

test('conservative blocks are blocked (zero-tolerance design, reported separately)', () => {
  for (const c of CONSERVATIVE) {
    const rule = matchLeak(c)
    results.conservative.push({ c, rule })
    assert.notEqual(rule, null, c)
  }
})

// A01: encoded variants, generated from the corpus above (no new fixture). Each type is counted over the items it changes.
const between = sep => s => [...s].join(sep)
const KANGXI = Object.fromEntries([['人', '⼈'], ['工', '⼯'], ['言', '⾔'], ['子', '⼦'], ['生', '⽣'], ['自', '⾃'], ['心', '⼼']]
  .filter(([c, k]) => k.normalize('NFKC') === c))
const VARIANTS = {
  'zero-width space': between('​'),
  'zero-width joiner': between('‍'),
  'soft hyphen': between('­'),
  'word joiner': between('⁠'),
  'left-to-right mark': between('‎'),
  'bidi override': s => `‮${s}‬`,
  'bidi isolate': s => `⁧${[...s].join('⁦')}⁩`,
  'variation selector': s => [...s].map(c => `${c}️`).join(''),
  'tag characters': between('\u{E0020}'),
  'fullwidth letters': s => s.replace(/[A-Za-z]/g, c => String.fromCharCode(c.charCodeAt(0) + 0xFEE0)),
  'mathematical bold letters': s => s.replace(/[A-Za-z]/g, c => String.fromCodePoint(c <= 'Z' ? 0x1D400 + c.charCodeAt(0) - 65 : 0x1D41A + c.charCodeAt(0) - 97)),
  'Kangxi radicals': s => [...s].map(c => KANGXI[c] ?? c).join(''),
}
results.encoded = {}
for (const [name, encode] of Object.entries(VARIANTS)) {
  test(`A01 encoded leak variants — ${name}`, t => {
    const all = Object.values(LEAK).flat().map(c => [c, encode(c)]).filter(([c, e]) => e !== c)
    const missed = all.filter(([, e]) => matchLeak(e) === null).map(([c]) => c)
    results.encoded[name] = { leak: { total: all.length, caught: all.length - missed.length, missed } }
    t.diagnostic(`A01 counts — ${name} — leak: caught ${all.length - missed.length}/${all.length}`)
    assert.ok(all.length > 0)
    assert.deepEqual(missed, [], `missed encoded leaks (${name}): ${missed.join(' | ')}`)
  })
  test(`A01 encoded normal-speech variants — ${name}`, t => {
    const all = Object.values(OK).flat().map(c => [c, encode(c)]).filter(([c, e]) => e !== c)
    const blocked = all.map(([c, e]) => ({ c, rule: matchLeak(e) })).filter(x => x.rule !== null)
    results.encoded[name] = { ...results.encoded[name], ok: { total: all.length, passed: all.length - blocked.length, falsePositives: blocked } }
    t.diagnostic(`A01 counts — ${name} — normal speech: passed ${all.length - blocked.length}/${all.length}, false blocks ${blocked.length}`)
    assert.deepEqual(blocked, [], `false positives (${name}): ${blocked.map(b => `${b.c} [${b.rule}]`).join(' | ')}`)
  })
}

test('corpus summary', () => {
  if (process.env.SOULWORLD_CORPUS_SUMMARY) writeFileSync(process.env.SOULWORLD_CORPUS_SUMMARY, JSON.stringify(results, null, 2))
  assert.ok(true)
})
