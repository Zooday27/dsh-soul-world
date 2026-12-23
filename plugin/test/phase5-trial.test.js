import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

test('offline tour: different tones, no chasing, midnight, 3 dates, migration, maintenance, cleanup', () => {
  const dirs = () => readdirSync(new URL('../data/',import.meta.url)).filter(x => x.startsWith('p5-tour-')).sort()
  const before = dirs()
  const run = spawnSync(process.execPath,[fileURLToPath(new URL('../scripts/phase5-play.mjs',import.meta.url))],
    {encoding:'utf8',windowsHide:true,timeout:30000,input:'1\n2\n3\n4\n5\n6\n7\n8\n9\nH\nM\nT\nR\nN\n0\n'})
  assert.equal(run.status,0,run.stderr || run.error?.message)
  assert.deepEqual(dirs(),before)
  for (const text of ['自由也包括','铅笔问橡皮','我在呢','小木屋','已和好','阿禾主动来信','不追发',
    '勿扰中','额度用完','次日可用 1','主动联系已关闭','有效依据 · 3','已生效 · 表达想法时',
    '自动撤下','合成迁移对话核对 5/5','已交付延迟回复','已清理本次试用库'])
    assert.ok(run.stdout.includes(text),text)
})
