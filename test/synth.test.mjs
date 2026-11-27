// 内置占位引擎：切词、时长规划、确定性、不削波。
import { strict as assert } from 'node:assert'
import test from 'node:test'
import { encodeWav } from '../src/wav.js'
import { estimateDurationMs, planSegments, renderTrackAudio, tokenizeLine } from '../src/synth.js'
import { makeTrack } from '../test-support/helpers.mjs'

test('切词：汉字一字一节，英文按 3 字母分块，标点变停顿', () => {
  const units = tokenizeLine('你好，world 3.5')
  const kinds = units.map((unit) => unit.kind)
  assert.deepEqual(kinds, ['syllable', 'syllable', 'silence', 'syllable', 'syllable', 'silence', 'syllable', 'syllable'])
  assert.deepEqual(units.filter((unit) => unit.kind === 'syllable').map((unit) => unit.text), ['你', '好', 'wor', 'ld', '3', '5'])
  assert.equal(units[2].ms, 110)
})

test('数字中间的句点不算停顿', () => {
  const units = tokenizeLine('3.5')
  assert.equal(units.filter((unit) => unit.kind === 'silence').length, 0)
})

test('时长规划确定且首尾有静音', () => {
  const track = makeTrack({ lines: ['你来了。'] })
  const first = planSegments(track, { gapMs: 300 })
  const second = planSegments(track, { gapMs: 300 })
  assert.equal(first.durationMs, second.durationMs)
  assert.equal(first.segments[0].kind, 'silence')
  assert.equal(first.segments[0].reason, 'lead')
  assert.equal(first.segments[first.segments.length - 1].reason, 'tail')
  assert.ok(first.durationMs > 200)
})

test('两句之间有 gap 静音', () => {
  const one = makeTrack({ id: 'one', lines: ['你来了。'] })
  const two = makeTrack({ id: 'two', lines: ['你来了。', '我走了。'] })
  const delta = estimateDurationMs(two, { gapMs: 500 }) - estimateDurationMs(one, { gapMs: 500 })
  assert.ok(delta >= 500, 'delta ' + String(delta))
})

test('同一条轨两次渲染逐字节相同', () => {
  const track = makeTrack({ lines: ['你到底把我的钱放哪儿去了？'] })
  const first = encodeWav(renderTrackAudio(track, { sampleRate: 12000 }).samples, { sampleRate: 12000 })
  const second = encodeWav(renderTrackAudio(track, { sampleRate: 12000 }).samples, { sampleRate: 12000 })
  assert.equal(first.length, second.length)
  assert.ok(first.equals(second))
})

test('不同角色、不同情绪出来的波形不一样', () => {
  const base = renderTrackAudio(makeTrack({ character: '林婉', emotion: '中性', lines: ['你来了。'] }), { sampleRate: 12000 })
  const other = renderTrackAudio(makeTrack({ character: '陈默', emotion: '中性', lines: ['你来了。'] }), { sampleRate: 12000 })
  const angry = renderTrackAudio(makeTrack({ character: '林婉', emotion: '愤怒', lines: ['你来了。'] }), { sampleRate: 12000 })
  assert.notEqual(Buffer.from(base.samples.buffer).toString('base64'), Buffer.from(other.samples.buffer).toString('base64'))
  assert.notEqual(Buffer.from(base.samples.buffer).toString('base64'), Buffer.from(angry.samples.buffer).toString('base64'))
  assert.ok(angry.samples.length > 0)
})

test('渲染结果长度与规划时长一致（±1 帧）', () => {
  const track = makeTrack({ lines: ['第一句。', '第二句，长一点。'] })
  const planned = planSegments(track, { sampleRate: 16000 })
  const audio = renderTrackAudio(track, { sampleRate: 16000 })
  const expected = Math.round((planned.durationMs / 1000) * 16000)
  assert.ok(Math.abs(audio.samples.length - expected) <= 1, 'got ' + String(audio.samples.length) + ' expected ' + String(expected))
  assert.equal(audio.sampleRate, 16000)
})

test('不会把采样推到削波（峰值 ≤ 0.98）', () => {
  const track = makeTrack({ emotion: '愤怒', lines: ['你给我站住！你到底想干什么？'] })
  const audio = renderTrackAudio(track, { sampleRate: 24000 })
  let peak = 0
  for (const value of audio.samples) peak = Math.max(peak, Math.abs(value))
  assert.ok(peak > 0.1, 'peak ' + String(peak))
  assert.ok(peak <= 0.98, 'peak ' + String(peak))
})

test('认不出的情绪按中性韵律合成，不抛异常', () => {
  const track = makeTrack({ emotion: '狂热', lines: ['现在你什么都有了。'] })
  const audio = renderTrackAudio(track, { sampleRate: 8000 })
  assert.ok(audio.samples.length > 0)
})

test('没有台词的轨只有首尾静音', () => {
  const track = makeTrack({ lines: [] })
  const planned = planSegments(track)
  assert.equal(planned.durationMs, 80 + 150)
  const audio = renderTrackAudio(track, { sampleRate: 8000 })
  assert.equal(audio.samples.length, Math.round((230 / 1000) * 8000))
})
