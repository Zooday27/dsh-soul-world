// Where her notes live. The Desktop plugin and the Discord window use the same
// folder, so she is one person in both. Nothing here deletes or moves a store.
import { createHash } from 'node:crypto'
import { closeSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, realpathSync, renameSync,
  rmSync, statSync, utimesSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path'
import { openDesktopJournal } from '../phase2/runtime.js'

const named=/^desktop-[0-9a-f]{16}$/
export const profileIdentity=dir=>createHash('sha256').update('soul-desktop-v1:'+dir).digest('hex')
export const storeName=identity=>'desktop-'+identity.slice(0,16)
export const usualFolder=(env=process.env)=>env.LOCALAPPDATA && join(env.LOCALAPPDATA,'DSH-Soul-World')
const complete=path=>existsSync(join(path,'synthetic-world.v2'))
// One store, not the folder that stores lie in.
export const isStore=path=>named.test(basename(path)) && complete(path)

const below=(parent,child)=>{
  const rel=relative(parent,child)
  return !isAbsolute(rel) && rel!=='..' && !rel.startsWith('..'+sep)
}
// On this computer, not on a network share, and nowhere inside a DSH home.
const plain=raw=>isAbsolute(raw) && !/^[\\/]{2}/.test(raw) && !/[\x00-\x1f]/.test(raw) && !/(^|[\\/])\.dsh([\\/]|$)/i.test(raw)
// Validate each existing ancestor before following a path. A link among them
// could lead anywhere.
function walk(path,create=false) {
  const root=parse(path).root
  let parent=root
  for (const part of path.slice(root.length).split(sep)) {
    if (part.includes(':') || /[. ]$/.test(part)) throw Error('LOCATION')
    parent=join(parent,part)
    if (create && !existsSync(parent)) mkdirSync(parent,{mode:0o700})
    const st=lstatSync(parent)
    if (!st.isDirectory() || st.isSymbolicLink() || relative(parent,realpathSync.native(parent))) throw Error('LOCATION')
  }
}
// Never fall back from an explicitly invalid location to a different, empty world.
export function localDirectory(raw,profile,create=false) {
  if (!plain(raw)) throw Error('LOCATION')
  const path=resolve(raw)
  if (path===parse(path).root || [profile.home,profile.dir].some(p=>p && (below(p,path)||below(path,p)))) throw Error('LOCATION')
  walk(path,create)
  return realpathSync.native(path)
}
// The same rules for a single file that the owner names in a setting. Reading
// the file itself, and refusing a link in its place, is up to the caller.
export function localFile(raw,profile={}) {
  try {
    if (!plain(raw)) return false
    const path=resolve(raw), folder=dirname(path)
    if (basename(path).includes(':') || [profile.home,profile.dir].some(p=>p && below(p,path))) return false
    if (folder!==parse(path).root) walk(folder)
    return true
  } catch { return false }
}

// For the Discord window, which cannot ask Desktop for its profile. raw is a
// parent folder like the Desktop setting dataDir, or one store in it. The only
// store there is the one. Between several it never guesses. When there is none
// yet, take the name that Desktop's own profile will look for.
export function sharedPlace(raw,{env=process.env,home=env.DSH_HOME?.trim() || join(homedir(),'.dsh')}={}) {
  const profile={home:resolve(home),dir:join(resolve(home),'profiles','desktop')}
  const identity=profileIdentity(profile.dir)
  const target=raw?.trim() || usualFolder(env)
  if (!target) throw Error('LOCATION')
  if (isStore(target)) {
    const directory=localDirectory(target,profile)
    return {directory,identity,found:true}
  }
  const folder=localDirectory(target,profile,true)
  const stores=readdirSync(folder,{withFileTypes:true})
    .filter(e=>e.isDirectory() && named.test(e.name) && complete(join(folder,e.name))).map(e=>e.name)
  const wanted=storeName(identity)
  if (stores.length>1 && !stores.includes(wanted)) throw Error('STORE_CHOICE')
  const name=stores.includes(wanted) || !stores.length ? wanted : stores[0]
  return {directory:join(folder,name),identity,found:stores.includes(name)}
}
export function checkedStore(value) {
  try {
    const directory=resolve(value)
    if (!isAbsolute(value) || !named.test(basename(directory))) throw Error('LOCATION')
    const folder=localDirectory(dirname(directory),{})
    if (existsSync(directory)) localDirectory(directory,{})
    return join(folder,basename(directory))
  } catch {throw Error('DSH_STORE')}
}

// A new store is finished beside its place and then renamed. So neither a
// crash nor two windows starting at once can leave half a store behind.
export function ensureStore(directory,identity) {
  if (existsSync(directory)) return
  const draft=mkdtempSync(join(dirname(directory),'new-'))
  try {
    const place=join(draft,basename(directory))
    openDesktopJournal(place,true,identity).close()
    renameSync(place,directory)
  } catch (error) {
    if (!complete(directory)) throw error
  } finally {rmSync(draft,{recursive:true,force:true,maxRetries:4})}
}

// Every read and write waits for the other window by itself. Only opening can
// meet it halfway through opening or closing the same files.
export function patiently(open) {
  for (let left=4;;left--) {
    try {return open()}
    catch (error) {
      if (!left || error.code!=='ISOLATE') throw error
      try {Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,120)} catch { /* No waiting here. Try again. */ }
    }
  }
}

// When the owner last wrote on one side. Only a time stamp on an empty file in
// the store's folder, so a chat adds nothing to the journal.
export function presence(directory,side) {
  const path=join(directory,'last-'+side)
  return {
    mark(at) {
      try {
        closeSync(openSync(path,'a'))
        utimesSync(path,at/1000,at/1000)
      } catch { /* She may then write a little early. Nothing else depends on it. */ }
    },
    last() {try {return statSync(path).mtimeMs} catch {return -Infinity}},
  }
}
