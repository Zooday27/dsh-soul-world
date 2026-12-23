// Stable API name. Never retry with a legacy model.
export const flash = 'deepseek-flash'
export function officialModel(name) {
  return /^(?:deepseek-chat|deepseek-v4-flash(?:-vision-exp)?|deepseek-flash)$/i.test(name)
    ? flash : name
}
