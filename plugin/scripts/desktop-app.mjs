// Where DeepSeek Harness Desktop is installed. DSH_DESKTOP_DIR wins, then what
// its installer wrote down for this Windows account, then its default folder.
import {execFileSync} from 'node:child_process'
import {existsSync} from 'node:fs'
import {join,resolve} from 'node:path'

function installed() {
  try {
    const list=execFileSync(join(process.env.SystemRoot,'System32','reg.exe'),
      ['query','HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall','/s','/v','InstallLocation'],
      {encoding:'utf8',windowsHide:true,timeout:10000,stdio:['ignore','pipe','ignore']})
    return [...list.matchAll(/InstallLocation\s+REG_SZ\s+(.+?)\s*$/gm)].map(m=>m[1])
      .find(dir=>existsSync(join(dir,'DeepSeek Harness.exe')) && existsSync(join(dir,'resources','app.asar')))
  } catch {return undefined}
}
export const desktopApp=()=>resolve(process.env.DSH_DESKTOP_DIR || process.platform==='win32' && installed() ||
  join(process.env.LOCALAPPDATA || '.','Programs','DeepSeek Harness'))
