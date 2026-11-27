// 测试共用的小工具。
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { resolveVoice } from '../src/voices.js'

export function makeTempDir(prefix) {
  return mkdtempSync(join(tmpdir(), prefix || 'dub-stage-test-'))
}

export function writeFiles(root, files) {
  for (const [relPath, content] of Object.entries(files)) {
    const abs = join(root, ...relPath.split('/'))
    mkdirSync(dirname(abs), { recursive: true })
    writeFileSync(abs, content, 'utf8')
  }
  return root
}

/** 造一条 plan 形状的轨（synth / engine 测试用）。 */
export function makeTrack(options) {
  const settings = options !== null && options !== undefined ? options : {}
  const character = settings.character || '林婉'
  const emotion = settings.emotion || '愤怒'
  const texts = Array.isArray(settings.lines) ? settings.lines : ['你到底把我的钱放哪儿去了？']
  const voice = resolveVoice(character)
  const id = settings.id || (character + '::' + emotion + '::' + texts.join('|'))
  return {
    id: id,
    source: settings.source || 'S01/第1场.md',
    scene: '',
    character: character,
    emotion: emotion,
    emotionRaw: [emotion],
    lines: texts.map(function (text, index) {
      return { line: index + 1, text: text, scene: '' }
    }),
    lineCount: texts.length,
    textChars: texts.join('').length,
    voice: {
      id: voice.id,
      pitchHz: voice.pitchHz,
      rate: voice.rate,
      gain: voice.gain,
      formants: voice.formants.slice(),
      engineVoice: voice.engineVoice,
    },
    fileName: character + '-' + emotion + '.wav',
    relPath: (settings.source || 'S01/第1场.md') + '/' + character + '-' + emotion + '.wav',
  }
}
