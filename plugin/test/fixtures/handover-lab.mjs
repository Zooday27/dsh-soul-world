import { mkdtempSync,mkdirSync,writeFileSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { localFile } from './seedream-lab.mjs'

// Synthetic test-owned tree only. Never open the installation's directory
// or local settings. The default-folder test uses a temporary plugin root.
export function samples(t,files={},extra={}) {
  const root=mkdtempSync(join(tmpdir(),'handover-'))
  const plugin=join(root,'app','plugin')
  const dir=join(plugin,'.persona-local')
  mkdirSync(dir,{recursive:true})
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:4}))
  const put=(name,text)=>writeFileSync(join(dir,name),text)
  for (const [name,text] of Object.entries(files)) put(name,text)
  const file=localFile(t,{PERSONA_HANDOVER_DIR:dir.replaceAll('\\','/'),...extra})
  return {file,plugin,dir,root,put}
}
