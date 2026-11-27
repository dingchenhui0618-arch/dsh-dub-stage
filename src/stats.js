// 每轨的时长与响度统计。
//
// 口径写清楚，免得被当成专业响度表：
//   peakDbfs   整轨绝对值峰值，0 dBFS 是数字满刻度
//   rmsDbfs    整轨均方根电平
//   loudnessDbfs  取 rmsDbfs，**没有做 BS.1770 K 加权**，所以它不是 LUFS。
//                 要拿去对平台 -14 LUFS 的，请用真响度表再量一遍。
//   crestDb    峰值与 RMS 的差，剪辑时看动态有用
//   silenceRatio  50 ms 窗口里低于 -50 dBFS 的比例
//
// 全静音的轨道峰值/RMS 都是 null，而不是 -Infinity：报告要能原样写进 JSON。

const SILENCE_FLOOR_DBFS = -50
const WINDOW_MS = 50
const CLIP_THRESHOLD = 0.9999

function round(value, digits) {
  const factor = Math.pow(10, digits)
  return Math.round(value * factor) / factor
}

function toDbfs(linear) {
  if (!(linear > 0)) return null
  return round(20 * Math.log10(linear), 1)
}

function windowRms(samples, start, end) {
  let sum = 0
  for (let index = start; index < end; index += 1) {
    const value = samples[index]
    sum += value * value
  }
  const count = end - start
  return count > 0 ? Math.sqrt(sum / count) : 0
}

/**
 * @param {Float32Array|number[]} samples
 * @param {number} sampleRate
 * @returns {{durationMs: number, frames: number, peakDbfs: number|null, rmsDbfs: number|null,
 *            loudnessDbfs: number|null, crestDb: number|null, silenceRatio: number,
 *            clipped: number, meanAbs: number}}
 */
export function analyseSamples(samples, sampleRate) {
  const list = samples === undefined || samples === null ? [] : samples
  const frames = list.length
  const rate = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 24000
  const durationMs = Math.round((frames / rate) * 1000)

  let peak = 0
  let sumSquares = 0
  let sumAbs = 0
  let clipped = 0
  for (let index = 0; index < frames; index += 1) {
    const value = Number(list[index]) || 0
    const abs = Math.abs(value)
    if (abs > peak) peak = abs
    if (abs >= CLIP_THRESHOLD) clipped += 1
    sumSquares += value * value
    sumAbs += abs
  }

  const rms = frames > 0 ? Math.sqrt(sumSquares / frames) : 0
  const windowFrames = Math.max(1, Math.round((rate * WINDOW_MS) / 1000))
  let windows = 0
  let silentWindows = 0
  for (let start = 0; start + windowFrames <= frames; start += windowFrames) {
    windows += 1
    if (windowRms(list, start, start + windowFrames) < Math.pow(10, SILENCE_FLOOR_DBFS / 20)) silentWindows += 1
  }
  // 尾巴不足一个窗口的部分也要算进去，否则短轨会被算成「不静音」。
  const tailStart = windows * windowFrames
  if (tailStart < frames) {
    windows += 1
    if (windowRms(list, tailStart, frames) < Math.pow(10, SILENCE_FLOOR_DBFS / 20)) silentWindows += 1
  }

  const peakDbfs = toDbfs(peak)
  const rmsDbfs = toDbfs(rms)
  return {
    durationMs: durationMs,
    frames: frames,
    peakDbfs: peakDbfs,
    rmsDbfs: rmsDbfs,
    loudnessDbfs: rmsDbfs,
    crestDb: peakDbfs === null || rmsDbfs === null ? null : round(peakDbfs - rmsDbfs, 1),
    silenceRatio: windows === 0 ? 1 : round(silentWindows / windows, 2),
    clipped: clipped,
    meanAbs: round(frames === 0 ? 0 : sumAbs / frames, 4),
  }
}

/** 全静音轨的统计（外部引擎 dry-run 时用，不假装量过）。 */
export function estimatedStats(textChars, options) {
  const settings = options !== null && options !== undefined && typeof options === 'object' ? options : {}
  const perCharMs = Number.isFinite(settings.perCharMs) ? settings.perCharMs : 210
  const gapMs = Number.isFinite(settings.gapMs) ? settings.gapMs : 300
  const lines = Number.isInteger(settings.lines) && settings.lines > 0 ? settings.lines : 1
  const durationMs = Math.max(1, Math.round(textChars * perCharMs + Math.max(0, lines - 1) * gapMs))
  return {
    durationMs: durationMs,
    frames: 0,
    peakDbfs: null,
    rmsDbfs: null,
    loudnessDbfs: null,
    crestDb: null,
    silenceRatio: null,
    clipped: null,
    meanAbs: null,
    estimated: true,
  }
}

/** `-14.7 dBFS` / `静音`。 */
export function formatDbfs(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return '静音'
  return value.toFixed(1) + ' dBFS'
}

/** `0.4s` / `3.2s` / `1:02.4`。 */
export function formatDuration(durationMs) {
  const ms = Math.max(0, Number(durationMs) || 0)
  if (ms < 60000) return (ms / 1000).toFixed(1) + 's'
  const totalSeconds = ms / 1000
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds - minutes * 60
  return String(minutes) + ':' + (seconds < 10 ? '0' : '') + seconds.toFixed(1)
}

/**
 * 控制台 / 交付单里的一行。
 *
 * 估算轨没有真实电平，这里写 `—` 而不是 `静音`：静音是测出来的结论（RMS 真的在地板
 * 以下），估算轨是「还没测」。两者混用会让人误以为已经量过。`formatDbfs` 保持
 * 空值 ->「静音」的语义，因为调用它的地方都只传真实测量值。
 */
export function formatTrackLine(track) {
  const stats = track.stats || {}
  const marks = stats.estimated === true ? '（估算）' : ''
  const level = function (value) {
    return value === null || value === undefined || !Number.isFinite(value) ? '—' : formatDbfs(value)
  }
  return [
    formatDuration(stats.durationMs),
    'RMS ' + level(stats.rmsDbfs),
    '峰值 ' + level(stats.peakDbfs),
  ].join(' · ') + marks
}

export const internals = {
  SILENCE_FLOOR_DBFS: SILENCE_FLOOR_DBFS,
  WINDOW_MS: WINDOW_MS,
  CLIP_THRESHOLD: CLIP_THRESHOLD,
}
