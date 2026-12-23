import { createSeedream } from '../model/seedream.js'
import { requireWorld } from '../phase2/ledger.js'

// Only host code can submit a prompt or reference bytes. Discord commands
// can select a page, never a caption, reference, recipient or profile field.
export function pictureStudio({live,online,signal,profile,privateText,notice},io) {
  let provider
  try {
    provider = createSeedream({live,signal},io)
  } catch {
    notice('SEEDREAM_CONFIG')
    provider = createSeedream({signal})
  }
  const enabled = provider.mode==='seedream'
  async function generateImage(request) {
    requireWorld(!privateText(request?.prompt),'IMAGE_INPUT')
    return provider.generateImage(request)
  }
  async function apply(field,guild,request) {
    requireWorld(enabled && online(),'IMAGE_DISABLED')
    requireWorld(field!=='banner' || guild!==undefined,'DISCORD_GUILD')
    await profile.preflight(guild)
    requireWorld(online(),'DISCORD_OFFLINE')
    const size = field==='banner' ? '3200x1280' : '2048x2048'
    const picture = await generateImage({size,...request})
    requireWorld(online() && !picture.mock,'DISCORD_OFFLINE')
    const patch = {[field]:picture.bytes}
    return guild===undefined ? profile.hooks.globalProfile(patch) : profile.hooks.guildProfile(guild,patch)
  }
  async function illustrate(scene) {
    requireWorld(online() && !signal.aborted,'DISCORD_OFFLINE')
    return generateImage({prompt:'为一页生活手记画一张水彩小景。只画景物和静物，留出自然的光，不出现人物、文字和标志。场景：'+scene})
  }
  return {
    enabled,illustrate,sensitive:provider.sensitive,dailyShare:provider.dailyShare,
    hooks:Object.freeze({mode:provider.mode,generateImage,status:provider.status,
      updateAvatar:(request,guild)=>apply('avatar',guild,request),
      updateBanner:(guild,request)=>apply('banner',guild,request)}),
  }
}
