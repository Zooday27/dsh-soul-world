import { requireWorld } from '../phase2/ledger.js'

// The trial admits only these authored sketches. No file-based persona loader.
const cast = {
  paint: { name:'阿禾', bio:'我叫阿禾，喜欢水彩，出门总带着一本被雨淋皱的画本。性格直率，开心时爱接梗，认真起来会讲清楚自己的看法。我习惯从一件具体的小事聊起。' },
  music: { name:'微澜', bio:'我叫微澜，喜欢吉他和音乐，常把路上的声音哼成一小段旋律。我说话含蓄，习惯用短句，有点冷幽默。朋友难过时，我宁愿留点安静陪着。' },
  verse: { name:'小满', bio:'我叫小满，爱读短诗，常坐在早班车的最后一排。我很好奇，喜欢问一个出人意料的小问题。偶尔打个俏皮的比方，但不把每句话写成诗。' },
}
export function trialPersona(id) {
  requireWorld(typeof id === 'string' && Object.hasOwn(cast,id),'PERSONA')
  return Object.freeze({...cast[id]})
}
