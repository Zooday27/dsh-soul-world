// Package only the Desktop entry's local JS import closure and public assets.
// No npm lifecycle, repository sweep, dotfile, compiled cache or user data.
import {execFileSync} from 'node:child_process'
import {copyFileSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,renameSync,rmSync,writeFileSync} from 'node:fs'
import {dirname,join,relative,resolve,sep} from 'node:path'
import {fileURLToPath} from 'node:url'

const root=fileURLToPath(new URL('../',import.meta.url))
const data=resolve(root,'data')
const read=file=>readFileSync(join(root,file),'utf8')
const manifest=JSON.parse(read('package.json'))
// The pages in the window. Only the package declares them, not the source folder.
// The Phase 1 runtime on DSH 0.2.2-rc.5 mounts files of this folder by path, and
// its web part would take each of them for a source of the page. DSH finds the
// second file beside the first one, by its name.
const page='src/client/settings.js', chunk='src/client/client.dashboard.js'
const {scripts,private:internal,files,...rest}=manifest
export const release={...rest,exports:{'.':'./'+manifest.main,'./client':'./'+page,'./*':'./*'},
  dsh:{...manifest.dsh,client:{platform:'web',inject:['@deepseek-ai/dsh-client-ui-settings']}}}
export const artifact=join(data,'dsh-soul-world-'+manifest.version+'.tgz')
export function publicFiles() {
  const files=new Set(['icon.svg','locale/en.json','locale/zh.json','cordis.patch.yml'])
  const visit=source=>{
    const file=relative(root,source).split(sep).join('/')
    if (!/^src\/(?:[\w-]+\/)*[\w.-]+\.js$/.test(file) || realpathSync.native(source)!==source ||
        !lstatSync(source).isFile()) throw Error('Unexpected source')
    if (files.has(file)) return
    files.add(file)
    for (const m of read(file).matchAll(/^\s*(?:import|export)\s+(?:[^'";]*?\s+from\s+)?['"](\.[^'"]+)['"]/gm))
      visit(resolve(dirname(source),m[1]))
  }
  visit(resolve(root,manifest.main))
  visit(resolve(root,page))
  visit(resolve(root,chunk))
  return [...files].sort()
}

export function pack(destination=artifact) {
  mkdirSync(data,{recursive:true})
  if(realpathSync.native(data)!==data) throw Error('Prohibited staging directory')
  const tmp=mkdtempSync(join(data,'sw-pkg-'))
  const target=join(tmp,'package')
  try {
    mkdirSync(target)
    writeFileSync(join(target,'package.json'),JSON.stringify(release,null,2)+'\n')
    const allowed=publicFiles()
    // The license lies beside the plugin folder and goes with every copy.
    for (const file of [...allowed,'DESKTOP.md','../LICENSE']) {
      const source=resolve(root,file)
      if(realpathSync.native(source)!==source || lstatSync(source).nlink!==1) throw Error('Linked input')
      const out=join(target,file==='DESKTOP.md'?'README.md':file==='../LICENSE'?'LICENSE':file)
      mkdirSync(dirname(out),{recursive:true})
      copyFileSync(source,out)
    }
    const tgz=join(tmp,'release.tgz')
    // The one that comes with Windows. A Git shell puts another one before it.
    execFileSync(join(process.env.SystemRoot,'System32','tar.exe'),['--format','ustar','--uid','0','--gid','0','--uname','root','--gname','root',
      '-czf',tgz,'package'],{cwd:tmp,windowsHide:true,stdio:'pipe'})
    renameSync(tgz,destination)
    return allowed
  } finally {
    if (dirname(tmp)===data && realpathSync.native(tmp)===tmp) rmSync(tmp,{recursive:true,maxRetries:4})
  }
}

if (resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  console.log('Desktop .tgz ready, '+(pack().length+3)+' files')
}
