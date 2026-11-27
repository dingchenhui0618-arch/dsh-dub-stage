// 最小 WAV 编解码。
//
// 写：16-bit PCM 单声道，固定采样率 —— 交付给剪辑软件的通用格式。
// 读：外部 TTS 命令产出的 WAV 要读回来量时长和响度，所以要能认 8/16/24/32-bit
// 整数、32/64-bit 浮点，以及 WAVE_FORMAT_EXTENSIBLE 的封装。多声道按等权下混
// 成单声道再统计。
//
// 不做 MP3 / AAC：要写那些格式就得塞编码器，而这个插件宁可不支持，也不在
// 「无损交付」这件事上撒谎。

export class WavError extends Error {
  constructor(message, code) {
    super(message)
    this.name = 'WavError'
    this.code = code || 'WAV_INVALID'
  }
}

const DEFAULT_SAMPLE_RATE = 24000
const MAX_SAMPLE_RATE = 384000
const MAX_SECONDS = 60 * 60

function clampSample(value) {
  if (value > 1) return 1
  if (value < -1) return -1
  return value
}

/**
 * 把 [-1, 1] 的 Float32 采样编码成 16-bit PCM 单声道 WAV。
 * @param {Float32Array|number[]} samples
 * @param {{sampleRate?: number}} [options]
 * @returns {Buffer}
 */
export function encodeWav(samples, options) {
  const settings = options !== null && options !== undefined && typeof options === 'object' ? options : {}
  const sampleRate = settings.sampleRate === undefined ? DEFAULT_SAMPLE_RATE : settings.sampleRate
  if (!Number.isInteger(sampleRate) || sampleRate <= 0 || sampleRate > MAX_SAMPLE_RATE) {
    throw new WavError('采样率不合法：' + String(sampleRate), 'WAV_RATE')
  }
  const list = samples === undefined || samples === null ? [] : samples
  const count = list.length
  if (!Number.isFinite(count) || count > sampleRate * MAX_SECONDS) {
    throw new WavError('音频长度超出上限', 'WAV_LENGTH')
  }

  const dataSize = count * 2
  const buffer = Buffer.alloc(44 + dataSize)
  buffer.write('RIFF', 0, 'ascii')
  buffer.writeUInt32LE(36 + dataSize, 4)
  buffer.write('WAVE', 8, 'ascii')
  buffer.write('fmt ', 12, 'ascii')
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20) // PCM
  buffer.writeUInt16LE(1, 22) // mono
  buffer.writeUInt32LE(sampleRate, 24)
  buffer.writeUInt32LE(sampleRate * 2, 28) // byte rate
  buffer.writeUInt16LE(2, 32) // block align
  buffer.writeUInt16LE(16, 34) // bits per sample
  buffer.write('data', 36, 'ascii')
  buffer.writeUInt32LE(dataSize, 40)

  for (let index = 0; index < count; index += 1) {
    const value = clampSample(Number(list[index]) || 0)
    const int = value < 0 ? Math.round(value * 32768) : Math.round(value * 32767)
    buffer.writeInt16LE(int < -32768 ? -32768 : int > 32767 ? 32767 : int, 44 + index * 2)
  }
  return buffer
}

function readAscii(buffer, offset, length) {
  return buffer.toString('ascii', offset, offset + length)
}

function decodeIntSample(buffer, offset, bits, format) {
  if (format === 1) {
    if (bits === 8) return (buffer.readUInt8(offset) - 128) / 128
    if (bits === 16) return buffer.readInt16LE(offset) / 32768
    if (bits === 24) {
      const raw = buffer.readUInt8(offset) | (buffer.readUInt8(offset + 1) << 8) | (buffer.readInt8(offset + 2) << 16)
      return raw / 8388608
    }
    if (bits === 32) return buffer.readInt32LE(offset) / 2147483648
    throw new WavError('不支持的 PCM 位深：' + String(bits), 'WAV_BITS')
  }
  if (bits === 32) return buffer.readFloatLE(offset)
  if (bits === 64) return buffer.readDoubleLE(offset)
  throw new WavError('不支持的浮点位深：' + String(bits), 'WAV_BITS')
}

/**
 * 解码 WAV（只读头 + data），返回单声道 Float32 采样。
 * @param {Buffer|Uint8Array} input
 * @returns {{sampleRate: number, channels: number, bits: number, format: number,
 *            durationMs: number, samples: Float32Array}}
 */
export function decodeWav(input) {
  const buffer = Buffer.isBuffer(input) ? input : Buffer.from(input)
  if (buffer.length < 44) throw new WavError('文件太短，不是 WAV', 'WAV_LENGTH')
  if (readAscii(buffer, 0, 4) !== 'RIFF' || readAscii(buffer, 8, 4) !== 'WAVE') {
    throw new WavError('不是 RIFF/WAVE 文件', 'WAV_MAGIC')
  }

  let offset = 12
  let fmt = null
  let dataOffset = -1
  let dataBytes = 0

  while (offset + 8 <= buffer.length) {
    const id = readAscii(buffer, offset, 4)
    const size = buffer.readUInt32LE(offset + 4)
    const body = offset + 8
    if (id === 'fmt ') {
      if (size < 16 || body + size > buffer.length) throw new WavError('fmt 块损坏', 'WAV_FMT')
      let format = buffer.readUInt16LE(body)
      const channels = buffer.readUInt16LE(body + 2)
      const sampleRate = buffer.readUInt32LE(body + 4)
      const bits = buffer.readUInt16LE(body + 14)
      if (format === 0xfffe) {
        // WAVE_FORMAT_EXTENSIBLE：真正的格式在 SubFormat GUID 的头两个字节。
        if (size < 40) throw new WavError('extensible fmt 块太短', 'WAV_FMT')
        format = buffer.readUInt16LE(body + 24)
      }
      fmt = { format: format, channels: channels, sampleRate: sampleRate, bits: bits }
    } else if (id === 'data') {
      dataOffset = body
      dataBytes = Math.min(size, buffer.length - body)
    }
    offset = body + size + (size % 2)
  }

  if (fmt === null) throw new WavError('没有 fmt 块', 'WAV_FMT')
  if (dataOffset < 0) throw new WavError('没有 data 块', 'WAV_DATA')
  if (fmt.channels < 1 || fmt.channels > 32) throw new WavError('声道数不合法：' + String(fmt.channels), 'WAV_CHANNELS')
  if (!Number.isInteger(fmt.sampleRate) || fmt.sampleRate <= 0 || fmt.sampleRate > MAX_SAMPLE_RATE) {
    throw new WavError('采样率不合法：' + String(fmt.sampleRate), 'WAV_RATE')
  }
  if (fmt.format !== 1 && fmt.format !== 3) {
    throw new WavError('只支持 PCM / IEEE float，拿到 format=' + String(fmt.format), 'WAV_FORMAT')
  }
  if (![8, 16, 24, 32, 64].includes(fmt.bits)) throw new WavError('不支持的位深：' + String(fmt.bits), 'WAV_BITS')
  if (fmt.format === 1 && fmt.bits === 64) throw new WavError('PCM 没有 64-bit', 'WAV_BITS')

  const bytesPerSample = fmt.bits / 8
  const frameBytes = bytesPerSample * fmt.channels
  const frames = Math.floor(dataBytes / frameBytes)
  if (frames === 0 && dataBytes > 0) throw new WavError('data 块里没有完整采样帧', 'WAV_DATA')

  const samples = new Float32Array(frames)
  for (let frame = 0; frame < frames; frame += 1) {
    let sum = 0
    for (let channel = 0; channel < fmt.channels; channel += 1) {
      sum += decodeIntSample(buffer, dataOffset + frame * frameBytes + channel * bytesPerSample, fmt.bits, fmt.format)
    }
    samples[frame] = sum / fmt.channels
  }

  return {
    sampleRate: fmt.sampleRate,
    channels: fmt.channels,
    bits: fmt.bits,
    format: fmt.format,
    durationMs: Math.round((frames / fmt.sampleRate) * 1000),
    samples: samples,
  }
}

/** 只看头、不下混：给 CLI 校验外部 TTS 产物用。 */
export function wavInfo(input) {
  const decoded = decodeWav(input)
  return {
    sampleRate: decoded.sampleRate,
    channels: decoded.channels,
    bits: decoded.bits,
    format: decoded.format,
    durationMs: decoded.durationMs,
    frames: decoded.samples.length,
  }
}

export const internals = {
  DEFAULT_SAMPLE_RATE: DEFAULT_SAMPLE_RATE,
  MAX_SAMPLE_RATE: MAX_SAMPLE_RATE,
}
