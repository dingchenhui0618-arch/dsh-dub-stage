// 两个渲染引擎。
//
// formant：内置、离线、确定性。它产出的是「占位试听轨」而不是可懂的人声 —— 见
//          synth.js 顶部那段说明。dry-run 时它照样渲染（纯 CPU、无副作用），
//          所以报告里的时长和响度是量出来的，不是估的。
//
// command：把一条外部命令模板交给你的 TTS CLI。模板按空格切成 argv，**不经过
//          shell**（所以没有管道、通配符、`&&`），带空格的台词作为单个参数传入。
//          可用的占位符：{text} {character} {emotion} {voice} {out} {lines} {chars}
//          其中 {out} 必须出现 —— 我们得知道你写到哪，才能读回来量统计。
//
//          命令把音频写到 {out}，插件读回来解码（PCM 8/16/24/32 与 float 32/64，
//          多声道下混）拿真实时长与响度，然后把原文件按原子替换落到交付路径，
//          **不重新编码**：44.1 kHz 立体声就保持 44.1 kHz 立体声，报告里照实写。

import { spawn } from 'node:child_process'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { decodeWav, encodeWav, WavError } from './wav.js'
import { renderTrackAudio } from './synth.js'
import { CODES, StageError } from './errors.js'

export const PLACEHOLDERS = ['text', 'character', 'emotion', 'voice', 'out', 'lines', 'chars']

/** 把模板切成 argv；双引号 / 单引号内的空格不切。 */
export function tokenizeCommand(template) {
  const text = String(template === undefined || template === null ? '' : template)
  const tokens = []
  let current = ''
  let quote = ''
  let started = false

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (quote !== '') {
      if (char === '\\' && text[index + 1] === quote) {
        current += quote
        index += 1
        continue
      }
      if (char === quote) {
        quote = ''
        continue
      }
      current += char
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      started = true
      continue
    }
    if (/\s/.test(char)) {
      if (started || current.length > 0) {
        tokens.push(current)
        current = ''
        started = false
      }
      continue
    }
    current += char
    started = true
  }
  if (quote !== '') throw new StageError(CODES.ENGINE_TEMPLATE, '引擎命令里有没闭合的引号')
  if (started || current.length > 0) tokens.push(current)
  return tokens
}

/** 校验模板：必须有可执行文件、必须有 {out}、不能有未知占位符。 */
export function validateTemplate(template) {
  const tokens = tokenizeCommand(template)
  if (tokens.length === 0) throw new StageError(CODES.ENGINE_TEMPLATE, '引擎命令是空的')
  if (tokens[0].length === 0) throw new StageError(CODES.ENGINE_TEMPLATE, '引擎命令的第一个词是空字符串')

  const used = new Set()
  const pattern = /\{([a-zA-Z][a-zA-Z0-9]*)\}/g
  for (const token of tokens) {
    let match
    while ((match = pattern.exec(token)) !== null) {
      if (!PLACEHOLDERS.includes(match[1])) {
        throw new StageError(CODES.ENGINE_TEMPLATE, '引擎命令里有不认识的占位符 {' + match[1] + '}；可用：' + PLACEHOLDERS.map(function (name) { return '{' + name + '}' }).join(' '))
      }
      used.add(match[1])
    }
  }
  if (!used.has('out')) {
    throw new StageError(CODES.ENGINE_TEMPLATE, '引擎命令里必须出现 {out}，否则插件不知道产物写到了哪')
  }
  return { tokens: tokens, used: Array.from(used) }
}

/** 把占位符换成实际值。值里的空格不会被再次切开（已经切完词了）。 */
export function substituteTokens(tokens, values) {
  const pattern = /\{([a-zA-Z][a-zA-Z0-9]*)\}/g
  return tokens.map(function (token) {
    return token.replace(pattern, function (whole, name) {
      const value = values[name]
      return value === undefined || value === null ? '' : String(value)
    })
  })
}

function trackText(track) {
  return track.lines.map(function (line) { return line.text }).join('\n')
}

function baseValues(track) {
  return {
    text: trackText(track),
    character: track.character,
    emotion: track.emotion,
    voice: track.voice.engineVoice === '' ? track.voice.id : track.voice.engineVoice,
    lines: track.lineCount,
    chars: track.textChars,
  }
}

const OUTPUT_CAP = 64 * 1024

/**
 * 异步跑一条外部命令。
 *
 * 刻意不用 spawnSync：这个插件活在 DSH 宿主进程里，spawnSync 会在 TTS 跑多久就把
 * 整个宿主 UI 冻多久；而且同步阻塞期间 AbortSignal 的回调永远轮不到执行，取消
 * 就成了假承诺。spawn + Promise 让出事件循环，取消和时间到都能真正杀掉子进程。
 */
function runCommand(argv, options) {
  return new Promise(function (resolve) {
    let stdout = ''
    let stderr = ''
    let settled = false
    let child

    function finish(result) {
      if (settled) return
      settled = true
      resolve(result)
    }
    function collect(current, chunk) {
      if (current.length >= OUTPUT_CAP) return current
      return current + chunk.toString('utf8')
    }

    try {
      child = spawn(argv[0], argv.slice(1), {
        cwd: options.cwd,
        timeout: options.timeoutMs,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        signal: options.signal,
      })
    } catch (error) {
      finish({ error: error })
      return
    }

    if (child.stdout !== null) child.stdout.on('data', function (chunk) { stdout = collect(stdout, chunk) })
    if (child.stderr !== null) child.stderr.on('data', function (chunk) { stderr = collect(stderr, chunk) })
    child.on('error', function (error) { finish({ error: error }) })
    child.on('close', function (status, signal) {
      finish({ status: status, signal: signal, stdout: stdout, stderr: stderr })
    })
  })
}

function tailOf(text) {
  return String(text || '').trim().split('\n').slice(-3).join(' / ')
}

/**
 * @param {{kind?: 'formant'|'command', command?: string, sampleRate?: number,
 *          cwd?: string, timeoutMs?: number, synth?: object}} options
 */
export function createEngine(options) {
  const settings = options !== null && options !== undefined && typeof options === 'object' ? options : {}
  const kind = settings.kind === undefined ? 'formant' : settings.kind
  const cwd = typeof settings.cwd === 'string' && settings.cwd.length > 0 ? settings.cwd : process.cwd()
  const sampleRate = Number.isInteger(settings.sampleRate) && settings.sampleRate > 0 ? settings.sampleRate : 24000
  const timeoutMs = Number.isInteger(settings.timeoutMs) && settings.timeoutMs > 0 ? settings.timeoutMs : 120000
  const synthOptions = settings.synth !== null && typeof settings.synth === 'object' ? settings.synth : {}

  if (kind === 'formant') {
    return {
      kind: 'formant',
      label: '内置占位试听轨（共振峰合成，不是真实语音）',
      real: false,
      dryRunSafe: true,
      render: function (track) {
        const audio = renderTrackAudio(track, Object.assign({ sampleRate: sampleRate }, synthOptions))
        const bytes = encodeWav(audio.samples, { sampleRate: audio.sampleRate })
        return {
          samples: audio.samples,
          sampleRate: audio.sampleRate,
          bytes: bytes,
          format: { sampleRate: audio.sampleRate, channels: 1, bits: 16, codec: 'pcm' },
        }
      },
    }
  }

  if (kind !== 'command') {
    throw new StageError(CODES.ENGINE_UNKNOWN, '不认识的引擎：' + String(kind) + '（可用 formant / command）')
  }

  const template = String(settings.command === undefined || settings.command === null ? '' : settings.command)
  const parsed = validateTemplate(template)

  return {
    kind: 'command',
    label: '外部命令：' + template,
    real: true,
    dryRunSafe: false,
    command: template,
    render: async function (track, context) {
      const ctx = context !== null && context !== undefined ? context : {}
      if (typeof ctx.partPath !== 'string' || ctx.partPath.length === 0) {
        throw new StageError(CODES.ENGINE_TARGET, '外部命令引擎需要 {out} 的落地路径')
      }
      const values = Object.assign(baseValues(track), { out: ctx.partPath })
      const argv = substituteTokens(parsed.tokens, values)
      try {
        rmSync(ctx.partPath, { force: true })
      } catch (error) {
        // 删不掉旧文件不是致命的，下一步的写入会暴露真正的问题。
      }

      const result = await runCommand(argv, { cwd: cwd, timeoutMs: timeoutMs, signal: ctx.signal })
      const aborted = ctx.signal !== undefined && ctx.signal !== null && ctx.signal.aborted === true

      if (result.error !== undefined && result.error !== null) {
        const error = result.error
        if (aborted || error.code === 'ABORT_ERR' || error.name === 'AbortError') {
          throw new StageError(CODES.ENGINE_FAILED, '外部命令被取消')
        }
        throw new StageError(CODES.ENGINE_SPAWN, '外部命令没跑起来：' + String((error && error.message) || error))
      }
      if (aborted) throw new StageError(CODES.ENGINE_FAILED, '外部命令被取消')
      if (result.status !== 0) {
        const reason = result.status === null
          ? '被信号 ' + String(result.signal) + ' 终止'
          : '退出码 ' + String(result.status)
        const stderr = tailOf(result.stderr)
        throw new StageError(CODES.ENGINE_FAILED, '外部命令' + reason + (stderr.length > 0 ? '：' + stderr : ''))
      }
      if (!existsSync(ctx.partPath)) {
        throw new StageError(CODES.ENGINE_NO_OUTPUT, '外部命令退出码是 0，但没有写出 {out}：' + ctx.partPath)
      }
      const bytes = readFileSync(ctx.partPath)
      let decoded
      try {
        decoded = decodeWav(bytes)
      } catch (error) {
        const message = error instanceof WavError ? error.message : String((error && error.message) || error)
        throw new StageError(CODES.ENGINE_BAD_WAV, '{out} 不是可读的 WAV：' + message)
      }
      return {
        samples: decoded.samples,
        sampleRate: decoded.sampleRate,
        bytes: bytes,
        format: {
          sampleRate: decoded.sampleRate,
          channels: decoded.channels,
          bits: decoded.bits,
          codec: decoded.format === 3 ? 'float' : 'pcm',
        },
      }
    },
  }
}

export const internals = {
  trackText: trackText,
  baseValues: baseValues,
}
