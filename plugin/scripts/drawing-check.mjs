// What became of the last drawings, for whoever has to find a fault. It reads
// the local record only. With --pay it also has one real test picture drawn,
// which the service charges for and which counts like any other.
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createSeedream } from '../src/index.js'
import { drawingLine } from '../src/native/pictures.js'

const args=process.argv.slice(2)
if (args.some(a=>a!=='--pay')) {console.error('可用的只有 --pay。');process.exit(1)}
const when=at=>new Date(at+8*3600000).toISOString().slice(0,19).replace('T',' ')
try {
  const service=createSeedream({live:true})
  if (service.mode!=='seedream') throw Error('IMAGE_OFF')
  const rows=service.attempts()
  console.log(rows.length ? '最近的画图记录，北京时间：' : '还没有画图记录。')
  for (const row of rows) console.log(when(row.at)+'  '+drawingLine(row))
  if (args.length) {
    console.log('正在画一张测试图片，会计费，最长等三分钟。')
    try {
      const {bytes,mime}=await service.generateImage({prompt:'窗台上的一只纸船，旁边有一盆薄荷，清晨的光。',size:service.square})
      const file=fileURLToPath(new URL('../data/drawing-check-'+Date.now()+(mime==='image/png' ? '.png' : '.jpg'),import.meta.url))
      writeFileSync(file,bytes,{flag:'wx'})
      console.log('测试图片存在 '+file)
    } catch (error) {
      if (/^IMAGE_DAILY/.test(error.message)) throw error
      process.exitCode=1
    }
    console.log(drawingLine(service.attempts()[0]))
  }
  const {used,cap,failed,remaining}=service.status()
  console.log(`今天画了 ${used}/${cap} 张，没画成 ${failed} 次，还能画 ${remaining} 张。`+(args.length ? '' : '这次只看了本机的记录，没有联网。'))
} catch (error) {
  console.error({IMAGE_OFF:'没有设置绘图。',IMAGE_DAILY_CAP:'今天的张数用完了，没有画。',IMAGE_DAILY_TRIES:'今天没画成的次数太多，没有再画。',
    IMAGE_BUDGET_UNAVAILABLE:'记次数的文件打不开。'}[error.message] ?? '绘图设置不合格，请检查 .env.local 里 SEEDREAM 开头的几项。')
  process.exitCode=1
}
