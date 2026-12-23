// Hard exit with an open synthetic store, no graceful close.
import { openPhase6, loopback } from '../../src/index.js'
import { accounts, epoch, incoming } from './phase6-lab.mjs'

const [directory, point] = process.argv.slice(2)
const channel = loopback({...accounts,deliver() {
  if (point === 'handoff') process.exit(72)
  throw new Error('unexpected send')
}})
const world = openPhase6({synthetic:true,directory,channel,create:true,clock:() => epoch})
await world.ready
const event = incoming(1,'你好')
if (point === 'queued') {
  world.router.enqueue([event])
  process.exit(71)
}
await world.onText(event)
throw Error('missing handoff')
