// 编排层：扫描 -> 解析 -> 分轨 -> 渲染 -> 落盘 -> 统计。
//
// 这里是 dry-run 语义的唯一实现处：
//   - apply 为 false（默认）：一字节都不往 output 里写。内置引擎会在内存里真的
//     合成一遍并量出时长/响度（纯 CPU，无副作用），外部命令引擎不执行、只给估算。
//   - apply 为 true：先写 `<目标>.part`，校验通过后 rename 成正式文件；中途失败
//     会删掉 .part，不留半截交付物。
//
// 输出根之外的任何路径都会在写之前被 safeJoin 拒掉；不会删任何已有文件（除了
// 自己要覆盖的那一个轨/交付单）；不 follow 符号链接。

import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { CODES, StageError } from './errors.js'
import { parseScript } from './script.js'
import { buildPlan } from './plan.js'
import { parseVoices } from './voices.js'
import { createEngine } from './engine.js'
import { analyseSamples, estimatedStats, formatDbfs, formatDuration } from './stats.js'
import { estimateDurationMs } from './synth.js'

export const DEFAULT_INCLUDE = ['.md', '.txt']
export const MAX_FILES = 2000
export const MAX_FILE_BYTES = 4 * 1024 * 1024
export const DEFAULT_GAP_MS = 300
const REPORT_LIST_CAP = 200

function toPosix(value) {
  return String(value).split(sep).join('/')
}

function lower(value) {
  return process.platform === 'win32' ? String(value).toLowerCase() : String(value)
}

function samePath(a, b) {
  return lower(resolve(a)) === lower(resolve(b))
}

function isInside(child, parent) {
  const target = lower(resolve(child))
  const base = lower(resolve(parent))
  if (target === base) return false
  return target.startsWith(base.endsWith(sep) ? base : base + sep)
}

/** 把相对输出路径安全地拼到输出根下；跑出根外就抛 ESCAPES_OUTPUT。 */
export function safeJoin(root, relPath) {
  const target = resolve(root, String(relPath).split('/').join(sep))
  const check = relative(resolve(root), target)
  if (check.length === 0 || check.startsWith('..') || isAbsolute(check)) {
    throw new StageError(CODES.ESCAPES_OUTPUT, '输出路径跑出了输出根：' + String(relPath))
  }
  return target
}

/**
 * 找出输入树里的台词本。排序固定（按路径段），保证同一棵树两次跑出同样顺序。
 * @param {string} inputAbs
 * @param {{outputAbs?: string, include?: string[]}} [options]
 * @returns {Array<{abs: string, rel: string}>}
 */
export function discoverSources(inputAbs, options) {
  const settings = options !== null && options !== undefined && typeof options === 'object' ? options : {}
  const include = new Set(
    (Array.isArray(settings.include) && settings.include.length > 0 ? settings.include : DEFAULT_INCLUDE)
      .map(function (item) { return String(item).toLowerCase() })
      .map(function (item) { return item.startsWith('.') ? item : '.' + item }),
  )
  const outputAbs = typeof settings.outputAbs === 'string' ? resolve(settings.outputAbs) : undefined
  // 原地交付时 output 就是 input，不能把输入的每个子项都当成「输出目录」跳过。
  const excludeAbs = outputAbs !== undefined && !samePath(outputAbs, inputAbs) ? outputAbs : undefined

  let info
  try {
    info = statSync(inputAbs)
  } catch (error) {
    throw new StageError(CODES.INPUT_MISSING, '输入不存在：' + inputAbs)
  }

  if (info.isFile()) {
    return [{ abs: inputAbs, rel: inputAbs.split(sep).pop() }]
  }
  if (!info.isDirectory()) throw new StageError(CODES.INPUT_MISSING, '输入既不是文件也不是目录：' + inputAbs)

  const found = []

  function walk(dir, prefix) {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch (error) {
      throw new StageError(CODES.INPUT_MISSING, '读不了目录：' + dir + '（' + String((error && error.message) || error) + '）')
    }
    entries.sort(function (a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0 })
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      if (entry.isDirectory() && entry.name === 'node_modules') continue
      const abs = join(dir, entry.name)
      if (excludeAbs !== undefined && (samePath(abs, excludeAbs) || isInside(abs, excludeAbs))) continue
      if (entry.isSymbolicLink()) continue
      if (entry.isDirectory()) {
        walk(abs, prefix + entry.name + '/')
        continue
      }
      if (!entry.isFile()) continue
      // `_index.md` 是交付单的固定名字（自己产出的），扫描时跳过，
      // 否则原地交付的第二次跑会把上一轮的交付单当成台词本。
      if (entry.name === '_index.md') continue
      if (!include.has(extname(entry.name).toLowerCase())) continue
      found.push({ abs: abs, rel: prefix + entry.name })
      if (found.length > MAX_FILES) {
        throw new StageError(CODES.USAGE, '输入树里的台词本超过 ' + String(MAX_FILES) + ' 个，请先拆分批次')
      }
    }
  }

  walk(inputAbs, '')
  return found
}

function readScriptFile(abs) {
  let size = 0
  try {
    size = statSync(abs).size
  } catch (error) {
    throw new StageError(CODES.INPUT_MISSING, '读不了文件：' + abs)
  }
  if (size > MAX_FILE_BYTES) {
    throw new StageError(CODES.USAGE, '台词本太大（' + String(size) + ' 字节）：' + abs)
  }
  try {
    return readFileSync(abs, 'utf8')
  } catch (error) {
    throw new StageError(CODES.INPUT_MISSING, '读不了文件：' + abs)
  }
}

function loadVoices(path, cwd) {
  if (typeof path !== 'string' || path.length === 0) return { overrides: new Map(), warnings: [], path: '' }
  const abs = isAbsolute(path) ? path : resolve(cwd, path)
  if (!existsSync(abs)) throw new StageError(CODES.VOICES_INVALID, 'voices 文件不存在：' + abs)
  let raw
  try {
    raw = JSON.parse(readFileSync(abs, 'utf8'))
  } catch (error) {
    throw new StageError(CODES.VOICES_INVALID, 'voices 文件不是合法 JSON：' + abs)
  }
  const parsed = parseVoices(raw, abs)
  return { overrides: parsed.overrides, warnings: parsed.warnings, path: abs }
}

function writeAtomic(target, bytes) {
  const part = target + '.part'
  try {
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(part, bytes)
    // rename 直接覆盖目标：Windows 上 MoveFileEx 带 REPLACE_EXISTING，不需要先删。
    // 先删会制造「旧文件已删、新文件还没到」的窗口，崩溃时两边都没了。
    renameSync(part, target)
  } catch (error) {
    try {
      rmSync(part, { force: true })
    } catch (inner) {
      // 清理失败不该盖住真正的错误。
    }
    throw new StageError(CODES.WRITE_FAILED, '写文件失败：' + target + '（' + String((error && error.message) || error) + '）')
  }
}

function dbfsFromLinear(linear) {
  if (!(linear > 0)) return null
  return Math.round(20 * Math.log10(linear) * 10) / 10
}

function cleanList(value) {
  if (!Array.isArray(value)) return []
  return value
    .filter(function (item) { return typeof item === 'string' && item.trim().length > 0 })
    .map(function (item) { return item.trim() })
}

function normaliseInclude(value) {
  if (value === undefined || value === null) return DEFAULT_INCLUDE.slice()
  if (Array.isArray(value)) {
    const list = cleanList(value)
    return list.length > 0 ? list : DEFAULT_INCLUDE.slice()
  }
  const list = cleanList(String(value).split(','))
  return list.length > 0 ? list : DEFAULT_INCLUDE.slice()
}

function isoTime(ms) {
  return new Date(ms).toISOString()
}

function sheetContent(pkg, context) {
  const packageReport = pkg.report
  const lines = []
  lines.push('# 配音交付单：' + pkg.source)
  lines.push('')
  lines.push('- 源台词本：`' + pkg.source + '`')
  lines.push('- 生成时间：' + isoTime(context.now))
  lines.push('- 引擎：' + context.engineLabel)
  lines.push('- 布局：' + context.layout + '（包目录名 = 原文件名含扩展名）')
  lines.push('- 轨数：' + String(pkg.tracks.length) + ' · 台词行：' + String(packageReport.lines) + ' · 总时长：' + formatDuration(packageReport.durationMs))
  lines.push('')
  if (context.engineReal === false) {
    lines.push('> 注意：这批轨由内置共振峰引擎合成，是**占位试听轨**，听不出字。要真实人声请用 `--engine command` 接你的 TTS。')
    lines.push('')
  }
  lines.push('| 角色 | 情绪 | 台词行 | 时长 | RMS | 峰值 | 文件 |')
  lines.push('| --- | --- | --- | --- | --- | --- | --- |')
  for (const track of pkg.tracks) {
    lines.push([
      track.character,
      track.emotion + (track.emotionRaw.length > 0 && track.emotionRaw[0] !== track.emotion ? '（原词 ' + track.emotionRaw.join(' / ') + '）' : ''),
      String(track.lineCount),
      formatDuration(track.stats.durationMs) + (track.stats.estimated === true ? '（估算）' : ''),
      formatDbfs(track.stats.rmsDbfs),
      formatDbfs(track.stats.peakDbfs),
      '`' + track.fileName + '`',
    ].join(' | ').replace(/^/, '| ').replace(/$/, ' |'))
  }
  lines.push('')
  lines.push('## 台词与轨对照')
  lines.push('')
  for (const track of pkg.tracks) {
    for (const line of track.lines) {
      const scene = line.scene.length > 0 ? '〔' + line.scene + '〕 ' : ''
      lines.push('- L' + String(line.line) + ' · ' + scene + track.character + '（' + track.emotion + '）→ `' + track.fileName + '`：' + line.text)
    }
  }
  if (packageReport.warnings.length > 0) {
    lines.push('')
    lines.push('## 解析提醒')
    lines.push('')
    for (const warning of packageReport.warnings) {
      lines.push('- ' + (warning.line > 0 ? 'L' + String(warning.line) + '：' : '') + warning.message)
    }
  }
  lines.push('')
  return lines.join('\n')
}

/** 从一条轨的渲染结果里抽出可入报告的数字（丢掉采样，避免整棵树留在内存）。 */
function statsOf(rendered, estimated) {
  if (estimated === true) {
    const stats = estimatedStats(0)
    return Object.assign(stats, { estimated: true })
  }
  const stats = analyseSamples(rendered.samples, rendered.sampleRate)
  stats.estimated = false
  return stats
}

/**
 * 跑一次交付。
 * @param {object} options 见 README「参数」
 * @returns {Promise<object>} 报告（JSON-safe）
 */
export async function runStage(options) {
  const settings = options !== null && options !== undefined && typeof options === 'object' ? options : {}
  const startedAt = Date.now()
  const cwd = typeof settings.cwd === 'string' && settings.cwd.length > 0 ? resolve(settings.cwd) : process.cwd()
  const now = Number.isFinite(settings.now) ? settings.now : startedAt
  const apply = settings.apply === true
  const layout = settings.layout === 'stem' ? 'stem' : 'mirror'
  const inPlace = settings.inPlace === true
  const strict = settings.strict === true
  const gapMs = Number.isInteger(settings.gapMs) && settings.gapMs >= 0 ? settings.gapMs : DEFAULT_GAP_MS
  const sampleRate = Number.isInteger(settings.sampleRate) && settings.sampleRate > 0 ? settings.sampleRate : 24000
  const include = normaliseInclude(settings.include)

  if (typeof settings.input !== 'string' || settings.input.trim().length === 0) {
    throw new StageError(CODES.USAGE, '缺少输入路径（input / --in）')
  }
  if (typeof settings.output !== 'string' || settings.output.trim().length === 0) {
    throw new StageError(CODES.OUTPUT_REQUIRED, '缺少输出目录（output / --out）：dry-run 也要知道将来会写到哪')
  }
  if (settings.reportPath !== undefined && settings.reportPath !== '' && !apply) {
    throw new StageError(CODES.REPORT_NEEDS_APPLY, '--report 会写文件，所以必须同时给 --apply；dry-run 不落任何盘')
  }

  const inputAbs = isAbsolute(settings.input) ? resolve(settings.input) : resolve(cwd, settings.input)
  const outputAbs = isAbsolute(settings.output) ? resolve(settings.output) : resolve(cwd, settings.output)

  if (!existsSync(inputAbs)) throw new StageError(CODES.INPUT_MISSING, '输入不存在：' + inputAbs)
  const sameRoot = samePath(inputAbs, outputAbs)
  const insideInput = isInside(outputAbs, inputAbs)
  if (!inPlace) {
    if (sameRoot) {
      throw new StageError(
        CODES.OUTPUT_SAME_AS_INPUT,
        '输出目录不能等于输入：交付台不往台词本目录里写。要原地交付请加 --in-place，并确认 --layout stem。',
      )
    }
    if (insideInput) {
      throw new StageError(
        CODES.OUTPUT_INSIDE_INPUT,
        '输出目录在输入目录里面：默认不允许（会污染源素材）。确实要原地交付请加 --in-place。',
      )
    }
  } else if (sameRoot && layout === 'mirror') {
    throw new StageError(
      CODES.OUTPUT_INSIDE_INPUT,
      'mirror 布局会创建与源文件同名的目录，而同一目录下不能同时有同名文件和目录；原地交付请用 --layout stem。',
    )
  }

  const discovered = discoverSources(inputAbs, { outputAbs: outputAbs, include: include })
  if (discovered.length === 0) {
    throw new StageError(CODES.INPUT_EMPTY, '输入里没有找到台词本（' + include.join(' / ') + '）：' + inputAbs)
  }

  const voices = loadVoices(settings.voicesPath, cwd)

  const parsedSources = []
  const parseWarnings = []
  for (const source of discovered) {
    const text = readScriptFile(source.abs)
    let parsed
    try {
      parsed = parseScript(text, { path: source.rel, strict: strict })
    } catch (error) {
      if (error && error.code === 'STRICT_PARSE') {
        throw new StageError(CODES.STRICT_PARSE, error.message, { source: source.rel, unparsed: error.unparsed })
      }
      throw error
    }
    parsedSources.push({ path: source.rel, abs: source.abs, parsed: parsed })
    for (const warning of parsed.warnings) parseWarnings.push(warning)
  }

  const plan = buildPlan(parsedSources.map(function (item) {
    return { path: item.path, parsed: item.parsed }
  }), { layout: layout, voices: voices.overrides, voicesPath: voices.path })

  if (plan.tracks.length === 0) {
    throw new StageError(CODES.NO_DIALOGUE, '台词本里没有解析出任何台词（检查角色行格式，或加 --strict 看哪些行没被认出来）')
  }

  const warnings = []
  for (const warning of voices.warnings) warnings.push(warning)
  for (const warning of parseWarnings) warnings.push(warning)
  for (const warning of plan.warnings) warnings.push(warning)

  const engine = createEngine({
    kind: settings.engine === undefined ? 'formant' : settings.engine,
    command: settings.engineCommand,
    sampleRate: sampleRate,
    cwd: cwd,
    timeoutMs: settings.timeoutMs,
    synth: { gapMs: gapMs },
  })

  const renderable = apply || engine.dryRunSafe === true
  const plannedWrites = []
  const written = []
  const sheets = []
  const trackReports = []
  const packageReports = []
  let sumSquares = 0
  let totalFrames = 0
  let peak = 0
  let declaredBytes = 0

  const bySource = new Map()
  for (const track of plan.tracks) {
    const absPath = safeJoin(outputAbs, track.relPath)
    track.absPath = absPath
    let list = bySource.get(track.source)
    if (list === undefined) {
      list = []
      bySource.set(track.source, list)
    }
    list.push(track)
  }

  for (const track of plan.tracks) {
    const absPath = track.absPath
    let stats
    let format
    let bytes = 0
    let wrote = false

    if (renderable) {
      const partPath = absPath + '.part'
      let rendered
      try {
        if (apply) mkdirSync(dirname(absPath), { recursive: true })
        rendered = await engine.render(track, { partPath: partPath, signal: settings.signal })
        stats = statsOf(rendered, false)
        format = rendered.format
        bytes = rendered.bytes.length
        if (apply) {
          if (engine.kind === 'formant') writeFileSync(partPath, rendered.bytes)
          renameSync(partPath, absPath)
          wrote = true
          written.push(absPath)
        }
      } catch (error) {
        try {
          rmSync(partPath, { force: true })
        } catch (inner) {
          // 清不掉中间文件不该盖住真正的错误。
        }
        if (error instanceof StageError) throw error
        throw new StageError(CODES.WRITE_FAILED, '写轨失败：' + absPath + '（' + String((error && error.message) || error) + '）')
      }
      const frames = rendered.samples.length
      for (let index = 0; index < frames; index += 1) {
        const value = rendered.samples[index]
        sumSquares += value * value
      }
      totalFrames += frames
      if (stats.peakDbfs !== null) peak = Math.max(peak, Math.pow(10, stats.peakDbfs / 20))
    } else {
      stats = statsOf(null, true)
      stats.durationMs = estimateDurationMs(track, { sampleRate: sampleRate, gapMs: gapMs })
      stats.frames = 0
      format = { sampleRate: sampleRate, channels: 1, bits: 16, codec: 'estimated' }
    }

    declaredBytes += bytes
    plannedWrites.push(absPath)
    trackReports.push({
      id: track.id,
      source: track.source,
      scene: track.scene,
      character: track.character,
      emotion: track.emotion,
      emotionRaw: track.emotionRaw,
      lines: track.lines.map(function (line) { return line.line }),
      lineCount: track.lineCount,
      textChars: track.textChars,
      voice: track.voice,
      file: track.fileName,
      relPath: track.relPath,
      absPath: absPath,
      written: wrote,
      bytes: bytes,
      format: format,
      stats: stats,
    })
  }

  const contextForSheets = {
    now: now,
    engineLabel: engine.label,
    engineReal: engine.real,
    layout: layout,
  }

  for (const pkg of plan.packages) {
    const pkgTracks = trackReports.filter(function (item) { return item.source === pkg.source })
    const statsById = new Map(pkgTracks.map(function (item) { return [item.id, item.stats] }))
    const sheetTracks = pkg.tracks.map(function (track) {
      return Object.assign({}, track, { stats: statsById.get(track.id) })
    })
    const stats = {
      lines: pkg.parsed.stats.dialogueLines || 0,
      durationMs: pkgTracks.reduce(function (sum, item) { return sum + item.stats.durationMs }, 0),
      warnings: parseWarnings.filter(function (item) { return item.source === pkg.source }),
    }
    packageReports.push({
      source: pkg.source,
      packageRel: pkg.packageRel,
      sheetRelPath: pkg.sheetRelPath,
      tracks: pkgTracks.map(function (item) { return item.id }),
      trackCount: pkgTracks.length,
      lines: stats.lines,
      durationMs: stats.durationMs,
    })
    const sheetAbs = safeJoin(outputAbs, pkg.sheetRelPath)
    plannedWrites.push(sheetAbs)
    if (apply) {
      const content = sheetContent(
        { source: pkg.source, tracks: sheetTracks, report: stats },
        contextForSheets,
      )
      writeAtomic(sheetAbs, Buffer.from(content, 'utf8'))
      written.push(sheetAbs)
    }
    sheets.push({ source: pkg.source, relPath: pkg.sheetRelPath, absPath: sheetAbs, written: apply })
  }

  if (apply) {
    for (const pkg of plan.packages) {
      const packageAbs = safeJoin(outputAbs, pkg.packageRel)
      if (!existsSync(packageAbs)) continue
      const planned = new Set(plan.tracks.filter(function (track) { return track.source === pkg.source }).map(function (track) { return track.fileName }))
      let extra = []
      try {
        extra = readdirSync(packageAbs).filter(function (name) {
          return /\.wav$/i.test(name) && !planned.has(name)
        })
      } catch (error) {
        extra = []
      }
      if (extra.length > 0) {
        warnings.push({
          source: pkg.source,
          line: 0,
          message: '包目录里有 ' + String(extra.length) + ' 个本次计划之外的 wav（未删除）：' + extra.slice(0, 5).join('、') + (extra.length > 5 ? ' 等' : ''),
        })
      }
    }
  }

  const measuredTracks = trackReports.filter(function (item) { return item.stats.estimated !== true }).length
  const estimatedTracks = trackReports.length - measuredTracks
  const totalDurationMs = trackReports.reduce(function (sum, item) { return sum + item.stats.durationMs }, 0)

  return {
    ok: true,
    mode: apply ? 'applied' : 'dry-run',
    engine: {
      kind: engine.kind,
      label: engine.label,
      real: engine.real,
      dryRunSafe: engine.dryRunSafe === true,
      command: engine.kind === 'command' ? engine.command : null,
    },
    layout: layout,
    sampleRate: sampleRate,
    gapMs: gapMs,
    inPlace: inPlace,
    strict: strict,
    include: include,
    root: { input: inputAbs, output: outputAbs, cwd: cwd },
    startedAt: isoTime(startedAt),
    options: { gapMs: gapMs, include: include, strict: strict, inPlace: inPlace, voicesPath: voices.path },
    sources: parsedSources.map(function (item) {
      return {
        path: item.path,
        absPath: item.abs,
        lines: item.parsed.stats.dialogueLines,
        totalLines: item.parsed.stats.totalLines,
        characters: item.parsed.stats.characters,
        emotions: item.parsed.stats.emotions,
        tracks: (bySource.get(item.path) || []).length,
        warnings: parseWarnings.filter(function (warning) { return warning.source === item.path }).length,
      }
    }),
    packages: packageReports,
    tracks: trackReports,
    sheets: sheets,
    plannedWrites: plannedWrites,
    written: written,
    totals: {
      sources: packageReports.length,
      tracks: trackReports.length,
      lines: trackReports.reduce(function (sum, item) { return sum + item.lineCount }, 0),
      characters: new Set(trackReports.map(function (item) { return item.character })).size,
      durationMs: totalDurationMs,
      bytes: declaredBytes,
      measuredTracks: measuredTracks,
      estimatedTracks: estimatedTracks,
      warnings: warnings.length,
      peakDbfs: peak > 0 ? dbfsFromLinear(peak) : null,
      rmsDbfs: totalFrames > 0 ? dbfsFromLinear(Math.sqrt(sumSquares / totalFrames)) : null,
    },
    warnings: warnings,
    ms: Date.now() - startedAt,
  }
}

/** 控制台可读摘要。dry-run 时把绝对路径一条条打出来 —— 这是它的主要用途。 */
export function renderReportText(report, options) {
  const settings = options !== null && options !== undefined && typeof options === 'object' ? options : {}
  const maxList = Number.isInteger(settings.maxList) ? settings.maxList : REPORT_LIST_CAP
  const lines = []
  if (report.mode === 'applied') {
    lines.push('dsh-dub-stage · 已落盘')
  } else {
    lines.push('dsh-dub-stage · dry-run（没有写入任何文件）')
  }
  lines.push('输入  ' + report.root.input)
  lines.push('输出  ' + report.root.output)
  lines.push('引擎  ' + report.engine.label)
  lines.push('')

  const trackByPath = new Map()
  for (const track of report.tracks) trackByPath.set(track.absPath, track)

  if (report.mode === 'applied') {
    lines.push('已写入 ' + String(report.plannedWrites.length) + ' 个文件：')
  } else {
    lines.push('将写入 ' + String(report.plannedWrites.length) + ' 个文件：')
  }
  const shown = report.plannedWrites.slice(0, maxList)
  for (const absPath of shown) {
    const track = trackByPath.get(absPath)
    if (track !== undefined) {
      const level = track.stats.estimated === true
        ? 'RMS — · 峰值 —（估算，落盘后才有真实电平）'
        : 'RMS ' + formatDbfs(track.stats.rmsDbfs) + ' · 峰值 ' + formatDbfs(track.stats.peakDbfs)
      lines.push('  [轨] ' + absPath + '  ' + formatDuration(track.stats.durationMs) + ' · ' + level)
    } else {
      lines.push('  [单] ' + absPath)
    }
  }
  if (report.plannedWrites.length > shown.length) {
    lines.push('  ……还有 ' + String(report.plannedWrites.length - shown.length) + ' 个文件')
  }
  lines.push('')
  lines.push(
    '台词本 ' + String(report.totals.sources) +
    ' · 轨 ' + String(report.totals.tracks) +
    ' · 台词行 ' + String(report.totals.lines) +
    ' · 总时长 ' + formatDuration(report.totals.durationMs) +
    ' · 音频 ' + (report.totals.bytes > 0 ? String(report.totals.bytes) + ' B' : '（dry-run 未渲染）'),
  )
  if (report.totals.estimatedTracks > 0) {
    lines.push('其中 ' + String(report.totals.estimatedTracks) + ' 轨是估算值（外部引擎在 dry-run 里不执行；落盘后才有真实统计）')
  }
  if (report.warnings.length > 0) {
    lines.push('')
    lines.push('警告 ' + String(report.warnings.length) + ' 条：')
    for (const warning of report.warnings.slice(0, 20)) {
      const where = warning.source !== undefined && warning.source !== '' ? warning.source + (warning.line > 0 ? ' L' + warning.line : '') + ' ' : ''
      lines.push('  - ' + where + warning.message)
    }
    if (report.warnings.length > 20) lines.push('  ……还有 ' + String(report.warnings.length - 20) + ' 条')
  }
  lines.push('')
  if (report.mode === 'dry-run') {
    lines.push('这是 dry-run：确认路径无误后加 --apply 才会真正落盘。')
  }
  return lines.join('\n')
}

export const internals = {
  toPosix: toPosix,
  samePath: samePath,
  isInside: isInside,
  writeAtomic: writeAtomic,
  sheetContent: sheetContent,
  normaliseInclude: normaliseInclude,
}
