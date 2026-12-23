// Public synthetic acceptance fixture shared by the owner tour and tests.
// No source file, account history, vendor, path or adapter is an input.
const hour = 3600000
export function archive(at, fill = 0) {
  const turns = [
    ['以后叫我小舟吧。','好，小舟。'],
    ['我们的暗号是月亮忘带伞。','那就借它半片云。'],
    ['我们第一次在南桥画过一辆绿单车。','我还记得那辆车。'],
    ['我那天修好了蓝风筝。','我那天在小茶馆听过评弹。'],
    ['我们还没聊完南桥边的旧书摊。','我已经很熟悉你了。'],
    ['我喜欢研究AI绘画。','画画时我喜欢留一点白。'],
    ['我们聊了私人纸鹤。','我以前收过纸鹤。',true],
    ['我们讨论了不应留下的甲。','我是人工智能。'],
    ['你是机器人吗？','我是。'],
    ['我们聊了归鸟。','我感到快乐，因为天放晴了。'],
    ...Array.from({length:fill},(_,i) => ['我们讨论了风景第' + (i+1) + '页。','我喜欢这页的光。']),
  ]
  return turns.flatMap(([owner, role, noCloud = false],i) => [owner,role].map((text,j) => ({
    turn:i+1, key:2*i+j+1, type:'CHAT', speaker:j ? 'ROLE':'OWNER', text, noCloud,
    at:at-(turns.length-i+240)*hour+j,
  })))
}

export function installArchive(world, at, fill = 0, offset = 0) {
  const rows = archive(at, fill)
  const preview = world.previewMigration(rows)
  const published = world.publishHistory(preview.ticket)
  world.life.migrate([
    { key:1, type:'event', at:at-30*24*hour, text:'我去了南桥。', noCloud:false },
    { key:2, type:'diary', at:at-30*24*hour+1, text:'桥影把水分成两片。', noCloud:false, refs:[1] },
    { key:3, type:'development', at:at-29*24*hour, text:'我开始留意倒影。', noCloud:false },
  ],{offset})
  return { total:rows.length, admitted:published.length, last:rows.at(-1).at }
}
