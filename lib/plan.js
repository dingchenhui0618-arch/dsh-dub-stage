// 分轨计划。
//
// 一个台词本文件 -> 一个「交付包」，包里是 (角色 × 归一化情绪) 各一条音轨，外加
// 一张交付单。包和轨的输出路径在这里定死，落盘之前只算不写 —— dry-run 打印的
// 就是这份计划里的路径。
//
// 路径约定（这就是「保留原始文件名、扩展名与目录结构」的实现）：
//
//   in/S01/E01/第1集-第1场.md
//     -> out/S01/E01/第1集-第1场.md/            <- 目录名 = 原文件名（含扩展名）
//          林婉-愤怒.wav
//          陈默-冷漠.wav
//          _index.md
//
// 相对目录逐段镜像，原始文件名的每一段（含扩展名）逐字保留在包目录名里，所以
// 任何一条轨都能反向定位到它来自哪个文件；不会把多集台词本压平到同一个目录，
// 也不会用 uuid 改名。`layout: 'stem'` 只是把包目录名的扩展名去掉（更好看，但
// 信息量少一截）。

import { resolveVoice } from './voices.js'

const AUDIO_EXT = '.wav'
const FALLBACK_NAME = '未命名'
const MAX_COMPONENT = 80
const ILLEGAL = /[\\/:*?"<>|\u0000-\u001f\u007f]/g
// 同一个字符集、非全局版本：`test()` 用在 /g 正则有 lastIndex 状态，会漏判。
const ILLEGAL_ONCE = /[\\/:*?"<>|\u0000-\u001f\u007f]/

/** 文件 / 目录名清洗：保留点号（否则扩展名也会被吃掉），去掉 Windows 非法字符。 */
export function sanitizeComponent(value) {
  let text = String(value === undefined || value === null ? '' : value)
    .replace(ILLEGAL, '_')
    .replace(/[\s\u3000]+/g, ' ')
    .replace(/^[.\s]+/, '')
    .replace(/[.\s]+$/, '')
  if (text.length > MAX_COMPONENT) text = text.slice(0, MAX_COMPONENT).replace(/[.\s]+$/, '')
  return text.length === 0 ? FALLBACK_NAME : text
}

/** 原名为什么会被改写：warning 里要说准，不能把「空白折叠」也说成非法字符。 */
function sanitizeReasons(name) {
  const reasons = []
  if (ILLEGAL_ONCE.test(name)) reasons.push('含文件系统不允许的字符')
  if (/[\t\n\r\u3000]| {2,}/.test(name)) reasons.push('含连续空白或全角空格')
  if (/^[.\s]/.test(name) || /[.\s]$/.test(name)) reasons.push('首尾是点或空格')
  if (name.length > MAX_COMPONENT) reasons.push('超过 ' + String(MAX_COMPONENT) + ' 个字符')
  return reasons
}

function posixDirname(rel) {
  const index = rel.lastIndexOf('/')
  return index < 0 ? '' : rel.slice(0, index)
}

function posixBasename(rel) {
  const index = rel.lastIndexOf('/')
  return index < 0 ? rel : rel.slice(index + 1)
}

function posixExtname(name) {
  const index = name.lastIndexOf('.')
  return index <= 0 ? '' : name.slice(index)
}

function joinRel(dir, name) {
  return dir.length === 0 ? name : dir + '/' + name
}

/** 包目录名的比较键：Windows 上大小写不敏感，最终落盘会真的撞在一起。 */
function packageKey(packageRel) {
  return process.platform === 'win32' ? packageRel.toLowerCase() : packageRel
}

/** 在扩展名前面加 `-2`：`A` -> `A-2`，`第1集.md` -> `第1集-2.md`。 */
function withSuffix(name, suffix) {
  const ext = posixExtname(name)
  const stem = ext.length > 0 ? name.slice(0, -ext.length) : name
  return sanitizeComponent(stem) + '-' + String(suffix) + ext
}

/** 输出目录名：mirror 保留完整原名（含扩展名），stem 去掉扩展名。 */
export function packageDirName(sourceRel, layout) {
  const base = posixBasename(sourceRel)
  const ext = posixExtname(base)
  const stem = ext.length > 0 ? base.slice(0, -ext.length) : base
  const safeBase = sanitizeComponent(base)
  if (layout === 'stem') return sanitizeComponent(stem)
  return safeBase
}

/**
 * @param {Array<{path: string, parsed: object}>} sources 已解析的台词本（path 为相对输入根的 posix 路径）
 * @param {{layout?: 'mirror'|'stem', voices?: Map<string, object>, voicesPath?: string}} options
 */
export function buildPlan(sources, options) {
  const settings = options !== null && options !== undefined && typeof options === 'object' ? options : {}
  const layout = settings.layout === 'stem' ? 'stem' : 'mirror'
  const voices = settings.voices instanceof Map ? settings.voices : new Map()
  const voicesPath = typeof settings.voicesPath === 'string' ? settings.voicesPath : undefined

  const packages = []
  const tracks = []
  const warnings = []
  const usedPackages = new Map()

  for (const source of sources) {
    const relPath = String(source.path || '')
    const parsed = source.parsed || { lines: [], warnings: [], stats: {} }
    const dir = posixDirname(relPath)
    const rawName = packageDirName(relPath, layout)
    if (layout === 'mirror' && rawName !== posixBasename(relPath)) {
      const reasons = sanitizeReasons(posixBasename(relPath))
      warnings.push({
        source: relPath,
        line: 0,
        message: '原文件名' + (reasons.length > 0 ? reasons.join('、') : '清洗后与原名不同') +
          '，包目录名已替换为「' + rawName + '」',
      })
    }

    // 两个台词本可能清洗 / 去扩展名后落到同一个包目录（`A.md` + `A.txt`，或只差
    // 一个空格的两个文件名）。静默覆盖会直接丢交付物，所以在这里加后缀并留 warning。
    let packageName = rawName
    let packageRel = joinRel(dir, packageName)
    let suffix = 1
    while (usedPackages.has(packageKey(packageRel))) {
      suffix += 1
      packageName = withSuffix(rawName, suffix)
      packageRel = joinRel(dir, packageName)
    }
    if (suffix > 1) {
      warnings.push({
        source: relPath,
        line: 0,
        message: '与另一个台词本映射到同一个包目录名，已改成「' + packageName + '」以免互相覆盖',
      })
    }
    usedPackages.set(packageKey(packageRel), relPath)

    const groups = new Map()
    for (const line of parsed.lines) {
      const key = line.character + '\u0000' + line.emotion
      let group = groups.get(key)
      if (group === undefined) {
        group = { character: line.character, emotion: line.emotion, emotionRaw: [], lines: [] }
        groups.set(key, group)
      }
      if (line.emotionRaw.length > 0 && !group.emotionRaw.includes(line.emotionRaw)) group.emotionRaw.push(line.emotionRaw)
      group.lines.push({ line: line.line, text: line.text, scene: line.scene, tag: line.tag })
    }

    const used = new Map()
    const packageTracks = []
    for (const group of groups.values()) {
      const voice = resolveVoice(group.character, voices.get(group.character), voicesPath)
      if (voice.warnings !== undefined) {
        for (const message of voice.warnings) warnings.push({ source: relPath, line: 0, message: message })
      }

      const baseName = sanitizeComponent(group.character) + '-' + sanitizeComponent(group.emotion)
      let fileName = baseName + AUDIO_EXT
      let suffix = 1
      while (used.has(fileName)) {
        suffix += 1
        fileName = baseName + '-' + String(suffix) + AUDIO_EXT
      }
      if (suffix > 1) {
        warnings.push({
          source: relPath,
          line: group.lines[0].line,
          message: '两条轨清洗后同名，已把「' + group.character + '/' + group.emotion + '」写成 ' + fileName,
        })
      }
      used.set(fileName, true)

      const track = {
        id: relPath + '::' + group.character + '::' + group.emotion,
        source: relPath,
        scene: group.lines[0].scene || '',
        character: group.character,
        emotion: group.emotion,
        emotionRaw: group.emotionRaw.slice(),
        lines: group.lines,
        lineCount: group.lines.length,
        textChars: group.lines.reduce(function (sum, item) { return sum + item.text.length }, 0),
        voice: {
          id: voice.id,
          pitchHz: voice.pitchHz,
          rate: voice.rate,
          gain: voice.gain,
          formants: voice.formants.slice(),
          engineVoice: voice.engineVoice,
        },
        fileName: fileName,
        relPath: joinRel(packageRel, fileName),
      }
      packageTracks.push(track)
      tracks.push(track)
    }

    packages.push({
      source: relPath,
      dir: dir,
      packageName: packageName,
      packageRel: packageRel,
      sheetRelPath: joinRel(packageRel, '_index.md'),
      tracks: packageTracks,
      parsed: parsed,
    })
  }

  return {
    layout: layout,
    packages: packages,
    tracks: tracks,
    warnings: warnings,
    totals: {
      sources: packages.length,
      tracks: tracks.length,
      lines: tracks.reduce(function (sum, track) { return sum + track.lineCount }, 0),
      characters: new Set(tracks.map(function (track) { return track.character })).size,
      textChars: tracks.reduce(function (sum, track) { return sum + track.textChars }, 0),
    },
  }
}

export const internals = {
  AUDIO_EXT: AUDIO_EXT,
  FALLBACK_NAME: FALLBACK_NAME,
  MAX_COMPONENT: MAX_COMPONENT,
  posixDirname: posixDirname,
  posixBasename: posixBasename,
  posixExtname: posixExtname,
}
