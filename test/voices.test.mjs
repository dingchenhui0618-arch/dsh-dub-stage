// 角色音色：确定性、范围、覆盖项校验。
import { strict as assert } from 'node:assert'
import test from 'node:test'
import { hashString, parseVoices, resolveVoice, voiceFor } from '../src/voices.js'

test('字符串哈希稳定且区分大小写', () => {
  assert.equal(hashString('林婉'), hashString('林婉'))
  assert.notEqual(hashString('林婉'), hashString('陈默'))
  assert.notEqual(hashString('a'), hashString('A'))
  assert.equal(hashString(''), 0x811c9dc5)
})

test('同名角色永远拿到同一个音色', () => {
  const first = voiceFor('陈默')
  const second = voiceFor('陈默')
  assert.equal(first, second)
  assert.equal(first.pitchHz, second.pitchHz)
  assert.deepEqual(first.formants, second.formants)
})

test('音高与语速落在设计范围内，不同角色通常不同', () => {
  const names = ['林婉', '陈默', '旁白', '母亲', '老周', '小美']
  const pitches = new Set()
  for (const name of names) {
    const voice = voiceFor(name)
    assert.ok(voice.pitchHz >= 96 && voice.pitchHz <= 232, name + ' pitch ' + String(voice.pitchHz))
    assert.ok(voice.rate >= 0.88 && voice.rate <= 1.12, name + ' rate ' + String(voice.rate))
    assert.equal(voice.formants.length, 3)
    assert.ok(voice.formants[0] < voice.formants[1] && voice.formants[1] < voice.formants[2])
    pitches.add(voice.pitchHz)
  }
  assert.ok(pitches.size >= 5, '六个角色至少五个不同音高，实际 ' + String(pitches.size))
})

test('voices.json 覆盖项只改点名的字段', () => {
  const base = voiceFor('林婉')
  const voice = resolveVoice('林婉', { pitch: 300, engineVoice: 'zh-CN-XiaoxiaoNeural' })
  assert.equal(voice.pitchHz, 300)
  assert.equal(voice.engineVoice, 'zh-CN-XiaoxiaoNeural')
  assert.equal(voice.rate, base.rate)
  assert.deepEqual(voice.formants, base.formants)
})

test('非法覆盖项被忽略并留下 warning，不会污染其它字段', () => {
  const base = voiceFor('林婉')
  const voice = resolveVoice('林婉', {
    pitch: 5000,
    rate: 99,
    gain: -1,
    formants: [900, 800, 700],
    engineVoice: 42,
  }, 'fixtures/voices.json')
  assert.equal(voice.pitchHz, base.pitchHz)
  assert.equal(voice.rate, base.rate)
  assert.equal(voice.gain, base.gain)
  assert.deepEqual(voice.formants, base.formants)
  assert.equal(voice.engineVoice, '')
  assert.equal(voice.warnings.length, 5)
  for (const warning of voice.warnings) assert.match(warning, /fixtures\/voices\.json/)
})

test('合法的 formants 覆盖会生效', () => {
  const voice = resolveVoice('林婉', { formants: [700, 1200, 2600] })
  assert.deepEqual(voice.formants, [700, 1200, 2600])
})

test('parseVoices 跳过非对象项与空键', () => {
  const parsed = parseVoices({
    '林婉': { pitch: 220 },
    '陈默': 42,
    '  ': { pitch: 100 },
  }, 'voices.json')
  assert.deepEqual(Array.from(parsed.overrides.keys()), ['林婉'])
  assert.equal(parsed.warnings.length, 2)
})

test('parseVoices 拒绝数组 / 非对象根', () => {
  const parsed = parseVoices([1, 2, 3], 'voices.json')
  assert.equal(parsed.overrides.size, 0)
  assert.equal(parsed.warnings.length, 1)
  assert.match(parsed.warnings[0].message, /JSON 对象/)
})

test('没有覆盖项时 resolveVoice 返回内置音色', () => {
  const voice = resolveVoice('旁白', undefined)
  assert.equal(voice.pitchHz, voiceFor('旁白').pitchHz)
  assert.deepEqual(voice.warnings, [])
})
