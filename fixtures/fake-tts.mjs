#!/usr/bin/env node
// 示例外部 TTS：不做任何合成，只按台词长度写一段正弦音。
//
// 它的用处是演示 `--engine command` 的契约：
//   命令行里必须有 {out}，插件从那里读回 WAV 来量真实时长与响度；
//   这里故意用 16 kHz 单声道，好让报告里「采样率照实写」这件事可验证。
//
//   node fixtures/fake-tts.mjs --text "你好" --voice demo --out out.wav

import { writeFileSync } from 'node:fs'
import { encodeWav } from '../src/wav.js'

function arg(name, fallback) {
  const index = process.argv.indexOf(name)
  if (index >= 0 && process.argv[index + 1] !== undefined) return process.argv[index + 1]
  return fallback
}

const out = arg('--out', '')
if (out === '') {
  process.stderr.write('缺少 --out\n')
  process.exit(2)
}
const text = arg('--text', '')
const sampleRate = 16000
const seconds = Math.max(0.25, Math.min(20, text.length * 0.18))
const frames = Math.round(seconds * sampleRate)
const samples = new Float32Array(frames)
for (let index = 0; index < frames; index += 1) {
  const t = index / sampleRate
  const attack = Math.min(1, t / 0.02)
  const release = Math.min(1, (seconds - t) / 0.05)
  samples[index] = 0.35 * Math.max(0, Math.min(attack, release)) * Math.sin(2 * Math.PI * 180 * t)
}
writeFileSync(out, encodeWav(samples, { sampleRate: sampleRate }))
process.stdout.write(String(frames) + ' frames @ ' + String(sampleRate) + ' Hz\n')
