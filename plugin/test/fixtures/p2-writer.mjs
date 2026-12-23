import { openPhase2 } from '../../src/phase2/runtime.js'

const [directory, prefix] = process.argv.slice(2)
const world = openPhase2({ directory, synthetic: true })
try {
  for (let n = 0; n < 6; n++) world.say(prefix + n)
} finally { world.close() }
