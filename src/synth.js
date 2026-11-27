// 内置离线「占位试听轨」引擎。
//
// 这不是语音合成。它是确定性的共振峰合成：把每个字变成一个带声调轮廓的浊音
// 音节，用角色音高 + 三个共振峰 + 情绪语速/力度/音高曲线拼出来，能听出「谁在
// 什么情绪下说了多长一句」，但**听不出字**。用途有三个：
//   1. dry-run 时不用任何外部服务就能给出真实的时长与响度（不是猜的）；
//   2. 先把分轨、命名、目录结构、统计跑通，再接真实 TTS；
//   3. 真实 TTS 不可用时，交付一版可剪辑对位的占位轨。
//
// 要真的出声，用 --engine command 接你自己的 TTS CLI（见 engine.js）。
//
// 合成必须是确定性的：同一轨跑两次逐字节相同，否则交付物不可比对。所以这里
// 没有一个 Math.random()，所有抖动都来自字符串哈希。

import { hashString } from './voices.js'

export const DEFAULT_SAMPLE_RATE = 24000
export const LEAD_MS = 80
export const TAIL_MS = 150
export const GAP_MS = 300

/** 情绪 -> 韵律参数。认不出的情绪按「中性」的曲线走，但轨名不变。 */
export const EMOTION_PROSODY = {
  '中性': { rate: 1.0, gain: 1.0, pitchSt: 0, jitter: 0.008, contour: [0, 0.4, -0.3], weight: 1.0 },
  '愤怒': { rate: 1.16, gain: 1.32, pitchSt: 2.5, jitter: 0.028, contour: [0, 3.2, -1.4], weight: 1.25 },
  '悲伤': { rate: 0.8, gain: 0.74, pitchSt: -2.2, jitter: 0.008, contour: [0, -1.4, -2.6], weight: 0.8 },
  '高兴': { rate: 1.1, gain: 1.14, pitchSt: 3.0, jitter: 0.016, contour: [0, 2.2, 1.1], weight: 1.1 },
  '恐惧': { rate: 1.14, gain: 0.94, pitchSt: 2.0, jitter: 0.032, contour: [0, 1.6, 3.0], weight: 0.95 },
  '惊讶': { rate: 1.04, gain: 1.08, pitchSt: 4.0, jitter: 0.018, contour: [0, 4.0, -0.6], weight: 1.05 },
  '嘲讽': { rate: 0.94, gain: 0.96, pitchSt: -1.0, jitter: 0.012, contour: [0, -0.6, -3.2], weight: 0.95 },
  '温柔': { rate: 0.86, gain: 0.86, pitchSt: 1.0, jitter: 0.006, contour: [0, 0.6, -1.0], weight: 0.85 },
  '急切': { rate: 1.28, gain: 1.18, pitchSt: 1.5, jitter: 0.022, contour: [0, 1.0, -0.4], weight: 1.15 },
  '冷漠': { rate: 0.96, gain: 0.92, pitchSt: -0.5, jitter: 0.004, contour: [0, 0.1, -0.2], weight: 0.9 },
}

export const FALLBACK_PROSODY = EMOTION_PROSODY['中性']

/** 韵母「元音」的四个声调轮廓（音节内，单位：半音）。 */
const TONE_CONTOURS = [
  [0, 0.2, 0], // 阴平：平
  [0, 1.4, 2.2], // 阳平：升
  [0, -2.2, 0.6], // 上声：降后升
  [0, 2.4, -2.8], // 去声：降
]

const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/
const LATIN_OR_DIGIT = /[A-Za-z0-9]/

const PUNCTUATION_PAUSE = new Map([
  ['，', 110], [',', 110], ['、', 90], ['。', 240], ['.', 240], ['！', 260], ['!', 260],
  ['？', 260], ['?', 260], ['；', 180], [';', 180], ['：', 120], [':', 120],
  ['…', 220], ['—', 160], ['~', 80], ['“', 0], ['”', 0], ['「', 0], ['」', 0], ['（', 60], ['）', 60],
])

function isPauseAt(text, index) {
  const char = text[index]
  if (!PUNCTUATION_PAUSE.has(char)) return false
  if (char === '.') {
    // 只有句点不在数字 / 缩写中间时才当停顿。「3.5」「Mr.」不切。
    const prev = text[index - 1] || ''
    const next = text[index + 1] || ''
    if (/[0-9]/.test(prev) && /[0-9]/.test(next)) return false
    if (/[A-Za-z]/.test(prev) && /[A-Za-z]/.test(next)) return false
  }
  return true
}

/**
 * 把一句台词切成音节与停顿。
 * @param {string} text
 * @returns {Array<{kind: 'syllable', text: string} | {kind: 'silence', ms: number}>}
 */
export function tokenizeLine(text) {
  const source = String(text === undefined || text === null ? '' : text)
  const units = []
  let index = 0
  while (index < source.length) {
    const char = source[index]
    if (CJK.test(char)) {
      units.push({ kind: 'syllable', text: char })
      index += 1
      continue
    }
    if (LATIN_OR_DIGIT.test(char)) {
      let run = ''
      while (index < source.length && LATIN_OR_DIGIT.test(source[index])) {
        run += source[index]
        index += 1
      }
      const chunkSize = run.length <= 2 ? run.length : 3
      for (let offset = 0; offset < run.length; offset += chunkSize) {
        units.push({ kind: 'syllable', text: run.slice(offset, offset + chunkSize) })
      }
      continue
    }
    if (isPauseAt(source, index)) {
      units.push({ kind: 'silence', ms: PUNCTUATION_PAUSE.get(char) })
      index += 1
      continue
    }
    if (/\s/.test(char)) {
      units.push({ kind: 'silence', ms: 55 })
      index += 1
      continue
    }
    // 其余符号（引号、省略号变体、表情）不发音，也不占时长。
    index += 1
  }
  return units
}

function prosodyOf(emotion) {
  const found = EMOTION_PROSODY[emotion]
  return found === undefined ? FALLBACK_PROSODY : found
}

function syllableMs(text, voice, prosody, hash) {
  const base = 168 / Math.max(0.4, voice.rate * prosody.rate)
  const spread = 0.9 + (hash % 21) / 100
  const width = text.length > 1 ? 1.35 : 1
  return Math.max(45, Math.round(base * spread * width))
}

/**
 * 规划一整条轨的段序列（只算时长，不合成）。
 * 报告里的估算时长、以及真实合成的缓冲长度都来自这里，保证两边永远一致。
 * @param {object} track plan.js 产出的 track
 * @param {{sampleRate?: number, leadMs?: number, tailMs?: number, gapMs?: number}} [options]
 */
export function planSegments(track, options) {
  const settings = options !== null && options !== undefined && typeof options === 'object' ? options : {}
  const leadMs = Number.isInteger(settings.leadMs) ? settings.leadMs : LEAD_MS
  const tailMs = Number.isInteger(settings.tailMs) ? settings.tailMs : TAIL_MS
  const gapMs = Number.isInteger(settings.gapMs) ? settings.gapMs : GAP_MS
  const voice = track.voice
  const prosody = prosodyOf(track.emotion)

  const segments = [{ kind: 'silence', ms: leadMs, reason: 'lead' }]
  let seed = hashString(track.id)

  track.lines.forEach(function (line, lineIndex) {
    const units = tokenizeLine(line.text)
    const syllables = units.filter(function (unit) { return unit.kind === 'syllable' }).length
    let spoken = 0
    for (const unit of units) {
      if (unit.kind === 'silence') {
        if (unit.ms > 0) segments.push({ kind: 'silence', ms: unit.ms, reason: 'punctuation' })
        continue
      }
      seed = (Math.imul(seed ^ hashString(unit.text), 0x01000193) >>> 0)
      const progress = syllables <= 1 ? 0 : spoken / (syllables - 1)
      const ms = syllableMs(unit.text, voice, prosody, seed)
      segments.push({
        kind: 'syllable',
        text: unit.text,
        ms: ms,
        tone: seed % TONE_CONTOURS.length,
        progress: progress,
        lineIndex: lineIndex,
        seed: seed,
      })
      spoken += 1
    }
    if (lineIndex < track.lines.length - 1) segments.push({ kind: 'silence', ms: gapMs, reason: 'line-gap' })
  })

  segments.push({ kind: 'silence', ms: tailMs, reason: 'tail' })
  const durationMs = segments.reduce(function (sum, segment) { return sum + segment.ms }, 0)
  return { segments: segments, durationMs: durationMs }
}

/** 估算用：只返回时长。 */
export function estimateDurationMs(track, options) {
  return planSegments(track, options).durationMs
}

function contourAt(points, progress) {
  if (progress <= 0.5) {
    const t = progress / 0.5
    return points[0] + (points[1] - points[0]) * t
  }
  const t = (progress - 0.5) / 0.5
  return points[1] + (points[2] - points[1]) * t
}

function toneAt(contour, withinSyllable) {
  if (withinSyllable <= 0.5) return contour[0] + (contour[1] - contour[0]) * (withinSyllable / 0.5)
  return contour[1] + (contour[2] - contour[1]) * ((withinSyllable - 0.5) / 0.5)
}

function mulberry32(seed) {
  let state = seed >>> 0
  return function random() {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * 合成一条轨。
 * @param {object} track
 * @param {{sampleRate?: number, leadMs?: number, tailMs?: number, gapMs?: number}} [options]
 * @returns {{samples: Float32Array, sampleRate: number, durationMs: number}}
 */
export function renderTrackAudio(track, options) {
  const settings = options !== null && options !== undefined && typeof options === 'object' ? options : {}
  const sampleRate = Number.isInteger(settings.sampleRate) && settings.sampleRate > 0 ? settings.sampleRate : DEFAULT_SAMPLE_RATE
  const planned = planSegments(track, settings)
  const voice = track.voice
  const prosody = prosodyOf(track.emotion)
  const totalFrames = Math.max(1, Math.round((planned.durationMs / 1000) * sampleRate))
  const samples = new Float32Array(totalFrames)

  const maxHarmonic = Math.max(4, Math.min(32, Math.floor((sampleRate * 0.45) / Math.max(60, voice.pitchHz))))
  const formants = voice.formants
  const weights = [1.0, 0.62, 0.4]
  const bandwidths = [90, 130, 210]

  function harmonicGain(frequency) {
    let gain = 0.16
    for (let k = 0; k < 3; k += 1) {
      const delta = frequency - formants[k]
      gain += weights[k] * Math.exp(-(delta * delta) / (2 * bandwidths[k] * bandwidths[k]))
    }
    return gain
  }

  let cursor = 0
  for (const segment of planned.segments) {
    const frames = Math.round((segment.ms / 1000) * sampleRate)
    if (segment.kind === 'silence') {
      cursor += frames
      continue
    }

    const syllableHash = segment.seed >>> 0
    const random = mulberry32(syllableHash)
    const tone = TONE_CONTOURS[segment.tone]
    const contour = prosody.contour
    const acrossLine = contourAt(contour, segment.progress)
    const pitchBase = voice.pitchHz * Math.pow(2, (prosody.pitchSt + acrossLine) / 12)

    const amplitudes = new Float32Array(maxHarmonic + 1)
    let amplitudeSum = 0
    for (let harmonic = 1; harmonic <= maxHarmonic; harmonic += 1) {
      const frequency = harmonic * pitchBase
      if (frequency > sampleRate * 0.45) break
      const value = (1 / Math.pow(harmonic, 1.32)) * harmonicGain(frequency)
      amplitudes[harmonic] = value
      amplitudeSum += value
    }
    const targetPeak = Math.max(0.06, Math.min(0.92, 0.58 * voice.gain * prosody.gain))
    const scale = amplitudeSum > 0 ? targetPeak / amplitudeSum : 0

    const phases = new Float64Array(maxHarmonic + 1)
    for (let harmonic = 1; harmonic <= maxHarmonic; harmonic += 1) {
      phases[harmonic] = random() * Math.PI * 2
    }

    const attackFrames = Math.max(1, Math.round(sampleRate * 0.012))
    const releaseFrames = Math.max(1, Math.round(sampleRate * 0.03))
    const jitterDepth = prosody.jitter
    const driftPhase = random() * Math.PI * 2
    const wobblePhase = random() * Math.PI * 2
    const noiseFrames = Math.max(1, Math.round(sampleRate * 0.01))

    for (let frame = 0; frame < frames; frame += 1) {
      const target = cursor + frame
      if (target >= totalFrames) break
      const t = frame / sampleRate
      const progress = frames <= 1 ? 0 : frame / (frames - 1)

      const f0 = pitchBase * Math.pow(2, (toneAt(tone, progress) + jitterDepth * Math.sin(2 * Math.PI * 4.7 * t + driftPhase)) / 12)

      let value = 0
      for (let harmonic = 1; harmonic <= maxHarmonic; harmonic += 1) {
        const amplitude = amplitudes[harmonic]
        if (amplitude === 0) continue
        phases[harmonic] += (2 * Math.PI * harmonic * f0) / sampleRate
        value += amplitude * Math.sin(phases[harmonic])
      }
      value *= scale

      let envelope = 1
      if (frame < attackFrames) envelope = frame / attackFrames
      if (frames - frame <= releaseFrames) {
        const release = (frames - frame) / releaseFrames
        envelope = Math.min(envelope, release)
      }
      envelope *= 1 + 0.04 * Math.sin(2 * Math.PI * 5.6 * t + wobblePhase)

      if (frame < noiseFrames) {
        value += (random() * 2 - 1) * 0.06 * (1 - frame / noiseFrames)
      }

      samples[target] = value * envelope
    }
    cursor += frames
  }

  // 极少数多轨叠加的频谱峰值可能超过满刻度：整体缩放而不是削波。
  let peak = 0
  for (let index = 0; index < samples.length; index += 1) {
    const abs = Math.abs(samples[index])
    if (abs > peak) peak = abs
  }
  if (peak > 0.97) {
    const scale = 0.97 / peak
    for (let index = 0; index < samples.length; index += 1) samples[index] *= scale
  }

  return { samples: samples, sampleRate: sampleRate, durationMs: Math.round((totalFrames / sampleRate) * 1000) }
}

export const internals = {
  TONE_CONTOURS: TONE_CONTOURS,
  contourAt: contourAt,
  toneAt: toneAt,
  prosodyOf: prosodyOf,
}
