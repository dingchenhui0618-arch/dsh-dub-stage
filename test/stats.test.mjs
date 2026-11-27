// 时长与响度统计的口径。
import { strict as assert } from 'node:assert'
import test from 'node:test'
import { analyseSamples, estimatedStats, formatDbfs, formatDuration, formatTrackLine } from '../src/stats.js'

function constant(frames, value) {
  return new Float32Array(frames).fill(value)
}

test('全静音：时长为 0 电平用 null 表示，不写 -Infinity', () => {
  const stats = analyseSamples(new Float32Array(4800), 24000)
  assert.equal(stats.durationMs, 200)
  assert.equal(stats.frames, 4800)
  assert.equal(stats.peakDbfs, null)
  assert.equal(stats.rmsDbfs, null)
  assert.equal(stats.loudnessDbfs, null)
  assert.equal(stats.crestDb, null)
  assert.equal(stats.silenceRatio, 1)
  assert.equal(stats.clipped, 0)
})

test('满刻度方波：峰值 0 dBFS', () => {
  const stats = analyseSamples(constant(2400, 1), 24000)
  assert.equal(stats.peakDbfs, 0)
  assert.equal(stats.rmsDbfs, 0)
  assert.equal(stats.crestDb, 0)
  assert.equal(stats.clipped, 2400)
})

test('0.5 常数：峰值与 RMS 都是 -6.0 dBFS', () => {
  const stats = analyseSamples(constant(2400, 0.5), 24000)
  assert.equal(stats.peakDbfs, -6)
  assert.equal(stats.rmsDbfs, -6)
  assert.equal(stats.crestDb, 0)
  assert.equal(stats.clipped, 0)
})

test('正弦波的峰值与 RMS 差约 3 dB', () => {
  const samples = new Float32Array(2400)
  for (let index = 0; index < samples.length; index += 1) samples[index] = Math.sin((2 * Math.PI * index) / 100)
  const stats = analyseSamples(samples, 24000)
  assert.ok(Math.abs(stats.peakDbfs) < 0.1)
  assert.ok(Math.abs(stats.crestDb - 3) < 0.2, 'crest ' + String(stats.crestDb))
})

test('静音占比按 50ms 窗口算', () => {
  const samples = new Float32Array(24000)
  for (let index = 12000; index < 18000; index += 1) samples[index] = 0.5
  const stats = analyseSamples(samples, 24000)
  assert.equal(stats.durationMs, 1000)
  assert.ok(stats.silenceRatio >= 0.7 && stats.silenceRatio <= 0.8, 'silence ' + String(stats.silenceRatio))
})

test('估算值明确标成 estimated，且不带假电平', () => {
  const stats = estimatedStats(42, { lines: 2, gapMs: 300 })
  assert.equal(stats.estimated, true)
  assert.equal(stats.frames, 0)
  assert.equal(stats.peakDbfs, null)
  assert.equal(stats.rmsDbfs, null)
  assert.ok(stats.durationMs > 0)
})

test('时长格式化在 60s 前后两种写法', () => {
  assert.equal(formatDuration(0), '0.0s')
  assert.equal(formatDuration(1234), '1.2s')
  assert.equal(formatDuration(59940), '59.9s')
  assert.equal(formatDuration(62400), '1:02.4')
  assert.equal(formatDuration(-5), '0.0s')
})

test('dBFS 格式化：空值写成「静音」', () => {
  assert.equal(formatDbfs(null), '静音')
  assert.equal(formatDbfs(undefined), '静音')
  assert.equal(formatDbfs(-14.74), '-14.7 dBFS')
  assert.equal(formatDbfs(0), '0.0 dBFS')
})

test('单轨一行摘要标出估算', () => {
  const measured = formatTrackLine({
    stats: { durationMs: 2100, rmsDbfs: -17.8, peakDbfs: -7.4, estimated: false },
  })
  assert.match(measured, /2\.1s/)
  assert.match(measured, /RMS -17\.8 dBFS/)
  assert.doesNotMatch(measured, /估算/)
  const estimated = formatTrackLine({
    stats: { durationMs: 1000, rmsDbfs: null, peakDbfs: null, estimated: true },
  })
  assert.match(estimated, /估算/)
  // 估算不等于静音：没测过的电平写 —，不能写成「静音」那样像结论的值。
  assert.match(estimated, /RMS —/)
  assert.doesNotMatch(estimated, /静音/)
})
