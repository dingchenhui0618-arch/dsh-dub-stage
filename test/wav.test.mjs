// WAV 编解码：头字段、往返、各种位深 / 声道、错误输入。
import { strict as assert } from 'node:assert'
import test from 'node:test'
import { decodeWav, encodeWav, WavError } from '../src/wav.js'

function tone(frames, amplitude) {
  const samples = new Float32Array(frames)
  for (let index = 0; index < frames; index += 1) {
    samples[index] = Math.sin((2 * Math.PI * index) / 48) * (amplitude === undefined ? 0.5 : amplitude)
  }
  return samples
}

test('编码出的 WAV 头字段正确', () => {
  const buffer = encodeWav(tone(240), { sampleRate: 24000 })
  assert.equal(buffer.toString('ascii', 0, 4), 'RIFF')
  assert.equal(buffer.toString('ascii', 8, 12), 'WAVE')
  assert.equal(buffer.toString('ascii', 12, 16), 'fmt ')
  assert.equal(buffer.readUInt16LE(20), 1)
  assert.equal(buffer.readUInt16LE(22), 1)
  assert.equal(buffer.readUInt32LE(24), 24000)
  assert.equal(buffer.readUInt32LE(28), 48000)
  assert.equal(buffer.readUInt16LE(34), 16)
  assert.equal(buffer.toString('ascii', 36, 40), 'data')
  assert.equal(buffer.readUInt32LE(40), 480)
  assert.equal(buffer.length, 44 + 480)
})

test('编码 -> 解码往返（近似）', () => {
  const samples = tone(1000, 0.75)
  const decoded = decodeWav(encodeWav(samples, { sampleRate: 24000 }))
  assert.equal(decoded.sampleRate, 24000)
  assert.equal(decoded.channels, 1)
  assert.equal(decoded.bits, 16)
  assert.equal(decoded.samples.length, 1000)
  assert.equal(decoded.durationMs, 42)
  for (let index = 0; index < samples.length; index += 1) {
    assert.ok(Math.abs(decoded.samples[index] - samples[index]) < 0.0002)
  }
})

test('空音频也能编码/解码', () => {
  const buffer = encodeWav(new Float32Array(0))
  const decoded = decodeWav(buffer)
  assert.equal(decoded.samples.length, 0)
  assert.equal(decoded.durationMs, 0)
})

test('超出 [-1,1] 的采样被夹紧而不是回绕', () => {
  const decoded = decodeWav(encodeWav([2, -2], { sampleRate: 8000 }))
  assert.ok(decoded.samples[0] > 0.99)
  assert.ok(decoded.samples[1] < -0.99)
})

function makeWav(options) {
  const format = options.format === undefined ? 1 : options.format
  const channels = options.channels || 1
  const bits = options.bits || 16
  const sampleRate = options.sampleRate || 8000
  const frames = (options.samples || []).length / channels
  const bytesPerSample = bits / 8
  const dataSize = frames * channels * bytesPerSample
  const buffer = Buffer.alloc(44 + dataSize)
  buffer.write('RIFF', 0)
  buffer.writeUInt32LE(36 + dataSize, 4)
  buffer.write('WAVE', 8)
  buffer.write('fmt ', 12)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(format, 20)
  buffer.writeUInt16LE(channels, 22)
  buffer.writeUInt32LE(sampleRate, 24)
  buffer.writeUInt32LE(sampleRate * channels * bytesPerSample, 28)
  buffer.writeUInt16LE(channels * bytesPerSample, 32)
  buffer.writeUInt16LE(bits, 34)
  buffer.write('data', 36)
  buffer.writeUInt32LE(dataSize, 40)
  const values = options.samples || []
  for (let index = 0; index < values.length; index += 1) {
    const offset = 44 + index * bytesPerSample
    const value = values[index]
    if (format === 3) {
      if (bits === 32) buffer.writeFloatLE(value, offset)
      else buffer.writeDoubleLE(value, offset)
    } else if (bits === 8) {
      buffer.writeUInt8(Math.round(value * 127 + 128), offset)
    } else if (bits === 16) {
      buffer.writeInt16LE(Math.round(value * 32767), offset)
    } else if (bits === 24) {
      const raw = Math.round(value * 8388607)
      buffer.writeUInt8(raw & 0xff, offset)
      buffer.writeUInt8((raw >> 8) & 0xff, offset + 1)
      buffer.writeUInt8((raw >> 16) & 0xff, offset + 2)
    } else if (bits === 32) {
      buffer.writeInt32LE(Math.round(value * 2147483647), offset)
    }
  }
  return buffer
}

test('8-bit PCM 解码', () => {
  const decoded = decodeWav(makeWav({ bits: 8, samples: [0, 0.5, -0.5] }))
  assert.equal(decoded.bits, 8)
  assert.ok(Math.abs(decoded.samples[1] - 0.5) < 0.01)
  assert.ok(Math.abs(decoded.samples[2] + 0.5) < 0.01)
})

test('24-bit PCM 解码', () => {
  const decoded = decodeWav(makeWav({ bits: 24, samples: [0.25, -0.25] }))
  assert.equal(decoded.bits, 24)
  assert.ok(Math.abs(decoded.samples[0] - 0.25) < 0.0001)
  assert.ok(Math.abs(decoded.samples[1] + 0.25) < 0.0001)
})

test('32-bit 浮点解码', () => {
  const decoded = decodeWav(makeWav({ format: 3, bits: 32, samples: [0.1, -0.9] }))
  assert.equal(decoded.format, 3)
  assert.ok(Math.abs(decoded.samples[1] + 0.9) < 0.000001)
})

test('64-bit 浮点解码', () => {
  const decoded = decodeWav(makeWav({ format: 3, bits: 64, samples: [0.3, -0.2] }))
  assert.ok(Math.abs(decoded.samples[0] - 0.3) < 0.000001)
})

test('多声道按等权下混成单声道', () => {
  const decoded = decodeWav(makeWav({ channels: 2, bits: 16, samples: [1, -1, 0.5, 0.5] }))
  assert.equal(decoded.channels, 2)
  assert.equal(decoded.samples.length, 2)
  assert.ok(Math.abs(decoded.samples[0]) < 0.001)
  assert.ok(Math.abs(decoded.samples[1] - 0.5) < 0.001)
})

test('WAVE_FORMAT_EXTENSIBLE 的 PCM 也能解', () => {
  // fmt 块 40 字节：16 字节基础 + cbSize(2) + 有效位(2) + channel mask(4) + SubFormat GUID(16)。
  const buffer = Buffer.alloc(72)
  buffer.write('RIFF', 0)
  buffer.writeUInt32LE(64, 4)
  buffer.write('WAVE', 8)
  buffer.write('fmt ', 12)
  buffer.writeUInt32LE(40, 16)
  buffer.writeUInt16LE(0xfffe, 20)
  buffer.writeUInt16LE(1, 22)
  buffer.writeUInt32LE(8000, 24)
  buffer.writeUInt32LE(16000, 28)
  buffer.writeUInt16LE(2, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.writeUInt16LE(22, 36)
  buffer.writeUInt16LE(16, 38)
  buffer.writeUInt32LE(4, 40)
  buffer.writeUInt16LE(1, 44)
  buffer.write('data', 60)
  buffer.writeUInt32LE(4, 64)
  buffer.writeInt16LE(16384, 68)
  buffer.writeInt16LE(-16384, 70)
  const decoded = decodeWav(buffer)
  assert.equal(decoded.format, 1)
  assert.ok(Math.abs(decoded.samples[0] - 0.5) < 0.001)
  assert.ok(Math.abs(decoded.samples[1] + 0.5) < 0.001)
})

test('非法输入抛 WavError 且带 code', () => {
  assert.throws(() => decodeWav(Buffer.alloc(10)), (error) => error instanceof WavError && error.code === 'WAV_LENGTH')
  assert.throws(() => decodeWav(Buffer.concat([Buffer.from('XXXX'), Buffer.alloc(60)])), (error) => error.code === 'WAV_MAGIC')
})

test('缺 fmt 或 data 块都报错', () => {
  const noFmt = Buffer.alloc(44)
  noFmt.write('RIFF', 0)
  noFmt.write('WAVE', 8)
  noFmt.write('data', 12)
  noFmt.writeUInt32LE(0, 16)
  assert.throws(() => decodeWav(noFmt), (error) => error.code === 'WAV_FMT')

  const noData = Buffer.alloc(44)
  noData.write('RIFF', 0)
  noData.write('WAVE', 8)
  noData.write('fmt ', 12)
  noData.writeUInt32LE(16, 16)
  noData.writeUInt16LE(1, 20)
  noData.writeUInt16LE(1, 22)
  noData.writeUInt32LE(8000, 24)
  noData.writeUInt32LE(16000, 28)
  noData.writeUInt16LE(2, 32)
  noData.writeUInt16LE(16, 34)
  assert.throws(() => decodeWav(noData), (error) => error.code === 'WAV_DATA')
})
