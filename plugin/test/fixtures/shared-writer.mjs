// One window of several on the same store. Opens, writes and reads like the
// real surfaces do, closes, opens again. Synthetic text only.
import { ensureStore,patiently } from '../../src/native/store.js'
import { openDesktopJournal,openSharedWorld } from '../../src/phase2/runtime.js'

const [directory,identity,side,rounds,each]=process.argv.slice(2)
const failed=[]
for (let r=0;r<Number(rounds);r++) {
  let world
  try {
    ensureStore(directory,identity)
    world=patiently(()=>side==='desktop' ? openDesktopJournal(directory,false,identity) :
      openSharedWorld({directory,scheduler:false}))
    const journal=world.journal ?? world.native
    for (let i=0;i<Number(each);i++) {
      const name=[side,process.pid,r,i].join('-')
      const turn=side==='desktop' ? journal.open() : journal.begin('native:'+name.padStart(64,'0'),'第'+i+'句。',false,new Set())
      journal.save(turn,'memory','记下 '+name+'。')
      if (!JSON.stringify(journal.inspect(turn,'memory',name)).includes(name)) failed.push('LOST '+name)
      if (journal.claim('2026-12-22','slot-'+r+'-'+i)) process.stdout.write('CLAIM slot-'+r+'-'+i+'\n')
    }
  } catch (error) {failed.push(String(error.code ?? error.message))}
  finally {world?.close()}
}
process.stdout.write(failed.length ? 'FAILED '+failed.slice(0,5).join(' ')+'\n' : 'OK\n')
