// 角色音色。
//
// 一个角色的音色必须可复现：同一份台词本跑两次得到同一个音高、同一组共振峰，
// 否则每次导出的轨都不可比对。所以音色完全由「角色名」的哈希决定，不掷骰子。
//
// 想让某个角色听起来像另一个人（或者接真实 TTS 时指定 voice id），写一份
// voices.json 覆盖即可：
//
//   {
//     "林婉": { "pitch": 235, "rate": 1.02, "gain": 1.0,
//               "formants": [760, 1250, 2750], "engineVoice": "zh-CN-XiaoxiaoNeural" }
//   }
//
// 覆盖只改被点名的字段，其余仍由哈希决定。

const CACHE = new Map()

/** FNV-1a：稳定、跨平台、不依赖 V8 的字符串哈希实现。 */
export function hashString(value) {
  let hash = 0x811c9dc5
  const text = String(value === undefined || value === null ? '' : value)
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash >>> 0
}

const MIN_PITCH = 60
const MAX_PITCH = 500
const MIN_RATE = 0.5
const MAX_RATE = 2
const MIN_GAIN = 0
const MAX_GAIN = 2

function numberInRange(value, min, max) {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
}

/**
 * 由角色名推出一个稳定音色。
 * 音高落在 96–232 Hz（男女声混在一起，靠名字区分），共振峰也随哈希偏移，
 * 所以两个角色的轨在频谱上确实不一样，而不是同一个波形换了个名字。
 */
export function voiceFor(character) {
  const name = String(character === undefined || character === null ? '' : character)
  const cached = CACHE.get(name)
  if (cached !== undefined) return cached

  const h = hashString(name)
  const pitch = 96 + (h % 137)
  const rate = 0.88 + ((h >>> 8) % 25) / 100
  const tilt = ((h >>> 16) % 21) - 10
  const voice = Object.freeze({
    id: 'v' + h.toString(36),
    name: name,
    pitchHz: pitch,
    rate: Math.round(rate * 1000) / 1000,
    gain: 1,
    formants: Object.freeze([
      Math.round(620 + (h % 180)),
      Math.round(1120 + ((h >>> 4) % 260)),
      Math.round(2450 + ((h >>> 12) % 420)),
    ]),
    tilt: tilt,
    engineVoice: '',
  })
  CACHE.set(name, voice)
  return voice
}

/**
 * 应用 voices.json 的覆盖。非法字段不静默忽略，而是生成一条 warning 后跳过该字段。
 * @param {string} character
 * @param {object|undefined} override
 * @param {string} [sourcePath] warning 里用来指明是哪份 voices.json
 */
export function resolveVoice(character, override, sourcePath) {
  const base = voiceFor(character)
  if (override === undefined || override === null || typeof override !== 'object') {
    return Object.freeze(Object.assign({}, base, { warnings: Object.freeze([]) }))
  }

  const warnings = []
  const where = sourcePath === undefined ? 'voices' : sourcePath
  const next = {
    id: base.id,
    name: base.name,
    pitchHz: base.pitchHz,
    rate: base.rate,
    gain: base.gain,
    formants: base.formants,
    tilt: base.tilt,
    engineVoice: base.engineVoice,
  }

  if (override.pitch !== undefined) {
    if (numberInRange(override.pitch, MIN_PITCH, MAX_PITCH)) next.pitchHz = override.pitch
    else warnings.push(where + '：角色「' + character + '」的 pitch 不在 ' + MIN_PITCH + '–' + MAX_PITCH + ' Hz 内，已忽略')
  }
  if (override.rate !== undefined) {
    if (numberInRange(override.rate, MIN_RATE, MAX_RATE)) next.rate = override.rate
    else warnings.push(where + '：角色「' + character + '」的 rate 不在 ' + MIN_RATE + '–' + MAX_RATE + ' 内，已忽略')
  }
  if (override.gain !== undefined) {
    if (numberInRange(override.gain, MIN_GAIN, MAX_GAIN)) next.gain = override.gain
    else warnings.push(where + '：角色「' + character + '」的 gain 不在 ' + MIN_GAIN + '–' + MAX_GAIN + ' 内，已忽略')
  }
  if (override.formants !== undefined) {
    const list = Array.isArray(override.formants) ? override.formants : []
    const valid = list.length === 3 && list.every(function (item, index) {
      return numberInRange(item, 100, 6000) && (index === 0 || item > list[index - 1])
    })
    if (valid) next.formants = Object.freeze(list.slice())
    else warnings.push(where + '：角色「' + character + '」的 formants 需要 3 个递增且都在 100–6000 Hz 内，已忽略')
  }
  if (override.engineVoice !== undefined) {
    if (typeof override.engineVoice === 'string' && override.engineVoice.length > 0) next.engineVoice = override.engineVoice
    else warnings.push(where + '：角色「' + character + '」的 engineVoice 不是非空字符串，已忽略')
  }

  next.warnings = Object.freeze(warnings)
  return Object.freeze(next)
}

/**
 * 解析 voices.json 的内容。
 * @param {unknown} raw
 * @param {string} [sourcePath]
 * @returns {{overrides: Map<string, object>, warnings: object[]}}
 */
export function parseVoices(raw, sourcePath) {
  const where = sourcePath === undefined ? 'voices.json' : sourcePath
  const overrides = new Map()
  const warnings = []
  if (raw === undefined || raw === null) return { overrides: overrides, warnings: warnings }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    warnings.push({ source: where, line: 0, message: 'voices 文件应该是一个 JSON 对象（角色名 -> 覆盖项），已忽略整个文件' })
    return { overrides: overrides, warnings: warnings }
  }
  for (const [character, value] of Object.entries(raw)) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      warnings.push({ source: where, line: 0, message: '角色「' + character + '」的覆盖项不是对象，已忽略' })
      continue
    }
    if (String(character).trim().length === 0) {
      warnings.push({ source: where, line: 0, message: 'voices 里有空角色名，已忽略' })
      continue
    }
    overrides.set(String(character).trim(), value)
  }
  return { overrides: overrides, warnings: warnings }
}

export const internals = {
  MIN_PITCH: MIN_PITCH,
  MAX_PITCH: MAX_PITCH,
  MIN_RATE: MIN_RATE,
  MAX_RATE: MAX_RATE,
  MIN_GAIN: MIN_GAIN,
  MAX_GAIN: MAX_GAIN,
}
