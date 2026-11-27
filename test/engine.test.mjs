// 引擎：命令模板切词与校验、内置渲染、外部命令的读写与失败路径。
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createEngine, substituteTokens, tokenizeCommand, validateTemplate } from '../src/engine.js'
import { decodeWav } from '../src/wav.js'
import { makeTempDir, makeTrack } from '../test-support/helpers.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const fakeTts = join(root, 'fixtures', 'fake-tts.mjs')

function commandEngine(script, extra) {
  const args = [process.execPath, script].concat(extra || [])
  return createEngine({
    kind: 'command',
    command: args.map(function (part) { return '"' + part + '"' }).join(' '),
    cwd: root,
    timeoutMs: 20000,
  })
}

test('命令模板按空白切词，双引号里的空格不切', () => {
  assert.deepEqual(tokenizeCommand('mytts --text 你好 --out a.wav'), ['mytts', '--text', '你好', '--out', 'a.wav'])
  assert.deepEqual(tokenizeCommand('mytts --text "你 好" --out "a b.wav"'), ['mytts', '--text', '你 好', '--out', 'a b.wav'])
  assert.deepEqual(tokenizeCommand("a 'b c' d"), ['a', 'b c', 'd'])
})

test('没闭合的引号报 ENGINE_TEMPLATE', () => {
  assert.throws(() => tokenizeCommand('mytts --text "没闭合'), (error) => error.code === 'ENGINE_TEMPLATE')
})

test('模板必须含 {out}，未知占位符要指出来', () => {
  assert.equal(validateTemplate('tts --text {text} --out {out}').used.includes('out'), true)
  assert.throws(() => validateTemplate('tts --text {text}'), (error) => error.code === 'ENGINE_TEMPLATE' && /{out}/.test(error.message))
  assert.throws(() => validateTemplate('tts --text {txt} --out {out}'), (error) => /不认识的占位符 \{txt\}/.test(error.message))
  assert.throws(() => validateTemplate('   '), (error) => error.code === 'ENGINE_TEMPLATE')
})

test('占位符替换不会把值里的空格再次切开', () => {
  const tokens = tokenizeCommand('tts --text="{text}" --out={out}')
  const argv = substituteTokens(tokens, { text: '你 好', out: 'C:\\a b\\x.wav' })
  assert.deepEqual(argv, ['tts', '--text=你 好', '--out=C:\\a b\\x.wav'])
})

test('内置引擎是 dry-run 安全的，产出 24 kHz 单声道 PCM', () => {
  const engine = createEngine({ kind: 'formant', sampleRate: 24000 })
  assert.equal(engine.kind, 'formant')
  assert.equal(engine.real, false)
  assert.equal(engine.dryRunSafe, true)
  const rendered = engine.render(makeTrack({ lines: ['你来了。'] }))
  assert.equal(rendered.format.sampleRate, 24000)
  assert.equal(rendered.format.channels, 1)
  assert.equal(rendered.format.bits, 16)
  const decoded = decodeWav(rendered.bytes)
  assert.equal(decoded.sampleRate, 24000)
  assert.ok(decoded.samples.length > 0)
})

test('外部命令引擎 dry-run 不安全，必须落盘才有真实数据', () => {
  const engine = commandEngine(fakeTts, ['--text', '{text}', '--voice', '{voice}', '--out', '{out}'])
  assert.equal(engine.kind, 'command')
  assert.equal(engine.real, true)
  assert.equal(engine.dryRunSafe, false)
})

test('外部命令写出 16 kHz 的 WAV，插件照实读回', async () => {
  const engine = commandEngine(fakeTts, ['--text', '{text}', '--voice', '{voice}', '--out', '{out}'])
  const dir = makeTempDir()
  const partPath = join(dir, 'track.wav.part')
  const rendered = await engine.render(makeTrack({ lines: ['一杯热豆浆。'] }), { partPath: partPath })
  assert.equal(rendered.format.sampleRate, 16000)
  assert.equal(rendered.format.channels, 1)
  assert.ok(rendered.bytes.length > 44)
  assert.ok(rendered.samples.length > 0)
})

test('外部命令退出码非 0 -> ENGINE_FAILED，并带上 stderr 尾部', async () => {
  const engine = commandEngine('-e', ['process.stderr.write(\'坏了\\n\');process.exit(3)', '{out}'])
  const dir = makeTempDir()
  await assert.rejects(
    engine.render(makeTrack({}), { partPath: join(dir, 'x.wav.part') }),
    (error) => error.code === 'ENGINE_FAILED' && /退出码 3/.test(error.message) && /坏了/.test(error.message),
  )
})

test('外部命令没写出 {out} -> ENGINE_NO_OUTPUT', async () => {
  const engine = commandEngine('-e', ['process.exit(0)', '{out}'])
  const dir = makeTempDir()
  await assert.rejects(
    engine.render(makeTrack({}), { partPath: join(dir, 'x.wav.part') }),
    (error) => error.code === 'ENGINE_NO_OUTPUT',
  )
})

test('外部命令写出非 WAV -> ENGINE_BAD_WAV', async () => {
  const engine = commandEngine('-e', ['require(\'fs\').writeFileSync(process.argv[1],\'this is not a wav\')', '{out}'])
  const dir = makeTempDir()
  await assert.rejects(
    engine.render(makeTrack({}), { partPath: join(dir, 'x.wav.part') }),
    (error) => error.code === 'ENGINE_BAD_WAV',
  )
})

test('外部命令没有落地路径时拒绝执行', async () => {
  const engine = commandEngine(fakeTts, ['--text', '{text}', '--out', '{out}'])
  await assert.rejects(engine.render(makeTrack({}), {}), (error) => error.code === 'ENGINE_TARGET')
})

test('不认识的引擎名报 ENGINE_UNKNOWN', () => {
  assert.throws(() => createEngine({ kind: 'magic' }), (error) => error.code === 'ENGINE_UNKNOWN')
})

test('模板里的 {character} / {emotion} / {lines} 会传进去', async () => {
  const script = [
    "const fs=require('fs')",
    'const out=process.argv[1]',
    'const meta=process.argv.slice(2).join(\'|\')',
    "fs.writeFileSync(out+'.meta', meta)",
    'fs.writeFileSync(out, Buffer.from(\'not a wav\'))',
  ].join(';')
  const engine = createEngine({
    kind: 'command',
    command: '"' + process.execPath + '" -e "' + script + '" {out} {character} {emotion} {lines}',
    cwd: root,
  })
  const dir = makeTempDir()
  const partPath = join(dir, 'meta.wav.part')
  // 故意写坏 WAV：占位符传没传对由旁边那个 .meta 文件证明。
  await assert.rejects(
    engine.render(makeTrack({ character: '林婉', emotion: '愤怒', lines: ['一', '二'] }), { partPath: partPath }),
    (error) => error.code === 'ENGINE_BAD_WAV',
  )
  assert.equal(readFileSync(partPath + '.meta', 'utf8'), '林婉|愤怒|2')
})
