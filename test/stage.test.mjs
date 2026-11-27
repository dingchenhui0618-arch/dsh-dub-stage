// 编排层：dry-run 绝不落盘、--apply 才写、路径安全、失败不留半截文件。
import { strict as assert } from 'node:assert'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { discoverSources, runStage, renderReportText, safeJoin } from '../src/stage.js'
import { decodeWav } from '../src/wav.js'
import { makeTempDir, writeFiles } from '../test-support/helpers.mjs'

const FIXED_NOW = Date.parse('2026-11-27T05:30:00.000Z')

function scriptTree() {
  const root = makeTempDir()
  writeFiles(root, {
    'S01/E01/第1集-第1场.md': [
      '# 第 1 集 · 第 1 场',
      '【林婉/愤怒】你到底把我的钱放哪儿去了？',
      '【陈默/冷漠】我不知道你在说什么。',
      '林婉（急切）：现在呢？',
    ].join('\n'),
    'S01/E02/第2集-第1场.txt': [
      '【陈默/恐惧】她还在里面吗？',
      '旁白：走廊尽头的灯灭了一盏。',
    ].join('\n'),
  })
  return root
}

test('dry-run 只算不写：输出目录根本不会被创建', async () => {
  const root = scriptTree()
  const output = join(makeTempDir(), 'delivery')
  const report = await runStage({ input: root, output: output, cwd: root, now: FIXED_NOW })

  assert.equal(report.mode, 'dry-run')
  assert.equal(existsSync(output), false)
  assert.deepEqual(report.written, [])
  assert.equal(report.plannedWrites.length, report.tracks.length + report.sheets.length)
  assert.ok(report.plannedWrites.every((path) => path.startsWith(output)))
  assert.equal(report.totals.measuredTracks, report.tracks.length)

  const track = report.tracks[0]
  assert.equal(track.relPath, 'S01/E01/第1集-第1场.md/林婉-愤怒.wav')
  assert.equal(track.absPath, join(output, 'S01', 'E01', '第1集-第1场.md', '林婉-愤怒.wav'))
  assert.equal(track.written, false)
  assert.ok(track.stats.durationMs > 0)
  assert.ok(track.stats.rmsDbfs !== null)
  assert.equal(track.stats.estimated, false)
})

test('dry-run 的摘要把每条绝对路径都打出来', async () => {
  const root = scriptTree()
  const output = join(makeTempDir(), 'delivery')
  const report = await runStage({ input: root, output: output, cwd: root, now: FIXED_NOW })
  const text = renderReportText(report)
  assert.match(text, /dry-run/)
  for (const path of report.plannedWrites.slice(0, 4)) {
    assert.ok(text.includes(path), '摘要里应该有 ' + path)
  }
  assert.match(text, /--apply/)
  assert.match(text, /没有写入任何文件/)
})

test('--apply 写出完整目录树、可解码的 WAV 和交付单', async () => {
  const root = scriptTree()
  const output = join(makeTempDir(), 'delivery')
  const report = await runStage({ input: root, output: output, cwd: root, now: FIXED_NOW, apply: true })

  assert.equal(report.mode, 'applied')
  assert.equal(report.written.length, report.plannedWrites.length)
  for (const track of report.tracks) {
    assert.equal(track.written, true)
    const bytes = readFileSync(track.absPath)
    assert.equal(bytes.length, track.bytes)
    const decoded = decodeWav(bytes)
    assert.equal(decoded.sampleRate, 24000)
    assert.equal(decoded.channels, 1)
    assert.equal(decoded.durationMs, track.stats.durationMs)
  }

  const sheetPath = report.sheets[0].absPath
  assert.equal(existsSync(sheetPath), true)
  const sheet = readFileSync(sheetPath, 'utf8')
  assert.match(sheet, /配音交付单/)
  assert.match(sheet, /占位试听轨/)
  assert.match(sheet, /林婉-愤怒\.wav/)
  assert.match(sheet, /2026-11-27T05:30:00\.000Z/)
  assert.match(sheet, /台词与轨对照/)
})

test('dry-run 一个字节都不碰：输出目录里已有的 .part 不会被清掉', async () => {
  const root = scriptTree()
  const output = join(makeTempDir(), 'delivery')
  const packageDir = join(output, 'S01', 'E01', '第1集-第1场.md')
  mkdirSync(packageDir, { recursive: true })
  const stale = join(packageDir, '林婉-愤怒.wav.part')
  writeFileSync(stale, '上次运行留下的半成品', 'utf8')

  const report = await runStage({ input: root, output: output, cwd: root, now: FIXED_NOW })
  assert.equal(report.mode, 'dry-run')
  assert.equal(existsSync(stale), true, 'dry-run 不能删任何已有文件')
  assert.equal(readFileSync(stale, 'utf8'), '上次运行留下的半成品')
})

test('同样的输入跑两次得到同样的统计（确定性）', async () => {
  const root = scriptTree()
  const output = join(makeTempDir(), 'delivery')
  const first = await runStage({ input: root, output: output, cwd: root, now: FIXED_NOW })
  const second = await runStage({ input: root, output: output, cwd: root, now: FIXED_NOW })
  assert.deepEqual(
    first.tracks.map((track) => [track.relPath, track.stats.durationMs, track.stats.rmsDbfs, track.stats.peakDbfs]),
    second.tracks.map((track) => [track.relPath, track.stats.durationMs, track.stats.rmsDbfs, track.stats.peakDbfs]),
  )
})

test('重复落盘时，包目录里计划外的 wav 会变成 warning 而不是被删掉', async () => {
  const root = scriptTree()
  const output = join(makeTempDir(), 'delivery')
  const first = await runStage({ input: root, output: output, cwd: root, now: FIXED_NOW, apply: true })
  const packageDir = join(output, 'S01', 'E01', '第1集-第1场.md')
  writeFileSync(join(packageDir, '旧轨-残留.wav'), Buffer.alloc(44))
  const second = await runStage({ input: root, output: output, cwd: root, now: FIXED_NOW, apply: true })
  assert.equal(existsSync(join(packageDir, '旧轨-残留.wav')), true, '不能删用户文件')
  assert.ok(second.warnings.some((warning) => /计划之外/.test(warning.message)))
  assert.ok(first.warnings.every((warning) => !/计划之外/.test(warning.message)))
})

test('输入目录里没有台词 -> NO_DIALOGUE', async () => {
  const root = makeTempDir()
  writeFiles(root, { 'a.md': '（只有舞台指示）' })
  await assert.rejects(
    runStage({ input: root, output: join(makeTempDir(), 'out'), cwd: root }),
    (error) => error.code === 'NO_DIALOGUE',
  )
})

test('输出等于输入默认被拒，-in-place + stem 才允许', async () => {
  const root = scriptTree()
  await assert.rejects(
    runStage({ input: root, output: root, cwd: root }),
    (error) => error.code === 'OUTPUT_SAME_AS_INPUT',
  )
  await assert.rejects(
    runStage({ input: root, output: root, cwd: root, inPlace: true }),
    (error) => error.code === 'OUTPUT_INSIDE_INPUT',
  )
  const report = await runStage({
    input: root,
    output: root,
    cwd: root,
    inPlace: true,
    layout: 'stem',
    apply: true,
    now: FIXED_NOW,
  })
  assert.equal(report.mode, 'applied')
  assert.equal(existsSync(join(root, 'S01', 'E01', '第1集-第1场', '林婉-愤怒.wav')), true)
  // 第二次跑不能把上一轮的交付单当台词本。
  const again = await runStage({ input: root, output: root, cwd: root, inPlace: true, layout: 'stem', now: FIXED_NOW })
  assert.equal(again.totals.sources, 2)
})

test('输出在输入目录里默认被拒，-in-place 放行', async () => {
  const root = scriptTree()
  await assert.rejects(
    runStage({ input: root, output: join(root, 'out'), cwd: root }),
    (error) => error.code === 'OUTPUT_INSIDE_INPUT',
  )
  const report = await runStage({ input: root, output: join(root, 'out'), cwd: root, inPlace: true, now: FIXED_NOW })
  assert.equal(report.mode, 'dry-run')
})

test('缺输入 / 缺输出 / 输入不存在各自的错误码', async () => {
  await assert.rejects(runStage({ output: 'x' }), (error) => error.code === 'USAGE')
  await assert.rejects(runStage({ input: 'x' }), (error) => error.code === 'OUTPUT_REQUIRED')
  await assert.rejects(
    runStage({ input: join(makeTempDir(), 'definitely-not-here') , output: 'x' }),
    (error) => error.code === 'INPUT_MISSING',
  )
})

test('--report 写文件，所以 dry-run 里被拒', async () => {
  const root = scriptTree()
  await assert.rejects(
    runStage({ input: root, output: join(makeTempDir(), 'out'), cwd: root, reportPath: 'r.json' }),
    (error) => error.code === 'REPORT_NEEDS_APPLY',
  )
})

test('外部命令引擎 dry-run 不执行、不建目录、统计标成估算', async () => {
  const root = scriptTree()
  const output = join(makeTempDir(), 'delivery')
  const report = await runStage({
    input: root,
    output: output,
    cwd: root,
    engine: 'command',
    engineCommand: '"' + process.execPath + '" "fixtures/fake-tts.mjs" --text "{text}" --out "{out}"',
    now: FIXED_NOW,
  })
  assert.equal(existsSync(output), false)
  assert.equal(report.totals.estimatedTracks, report.tracks.length)
  for (const track of report.tracks) {
    assert.equal(track.stats.estimated, true)
    assert.equal(track.stats.rmsDbfs, null)
    assert.ok(track.stats.durationMs > 0)
  }
  const text = renderReportText(report)
  assert.match(text, /RMS — · 峰值 —/)
  assert.doesNotMatch(text, /RMS 静音/)
})

test('外部命令失败时不留 .part 半成品', async () => {
  const root = makeTempDir()
  writeFiles(root, { 'S01/a.md': '【林婉/愤怒】你来了。' })
  const output = join(makeTempDir(), 'delivery')
  await assert.rejects(
    runStage({
      input: join(root, 'S01'),
      output: output,
      cwd: root,
      apply: true,
      engine: 'command',
      engineCommand: '"' + process.execPath + '" -e "require(\'fs\').writeFileSync(process.argv[1],\'nope\')" "{out}"',
    }),
    (error) => error.code === 'ENGINE_BAD_WAV',
  )
  const packageDir = join(output, 'a.md')
  assert.equal(existsSync(packageDir), true, '目录可以建出来')
  assert.deepEqual(readdirSync(packageDir), [], '不能留 .part 或半截 wav')
})

test('取消信号会终止外部命令，且不留 .part', async () => {
  const root = makeTempDir()
  writeFiles(root, { 'S01/a.md': '【林婉/愤怒】你来了。' })
  const output = join(makeTempDir(), 'delivery')
  const controller = new AbortController()
  const timer = setTimeout(function () { controller.abort() }, 80)
  try {
    await assert.rejects(
      runStage({
        input: join(root, 'S01'),
        output: output,
        cwd: root,
        apply: true,
        engine: 'command',
        engineCommand: '"' + process.execPath + '" -e "setTimeout(function(){}, 5000)" "{out}"',
        signal: controller.signal,
      }),
      (error) => error.code === 'ENGINE_FAILED' && /取消/.test(error.message),
    )
  } finally {
    clearTimeout(timer)
  }
  const packageDir = join(output, 'a.md')
  assert.deepEqual(existsSync(packageDir) ? readdirSync(packageDir) : [], [])
})

test('交付单写不进去时抛 WRITE_FAILED 且不留 .part', async () => {
  const root = makeTempDir()
  writeFiles(root, { 'S01/a.md': '【林婉/愤怒】你来了。' })
  const output = join(makeTempDir(), 'delivery')
  // 把交付单的位置先占成一个目录，rename 会失败。
  mkdirSync(join(output, 'S01', 'a.md', '_index.md'), { recursive: true })
  await assert.rejects(
    runStage({ input: root, output: output, cwd: root, apply: true, now: FIXED_NOW }),
    (error) => error.code === 'WRITE_FAILED' && /_index\.md/.test(error.message),
  )
  assert.equal(existsSync(join(output, 'S01', 'a.md', '_index.md.part')), false)
})

test('voices 文件不存在 / JSON 坏了 -> VOICES_INVALID', async () => {
  const root = scriptTree()
  const outside = makeTempDir()
  await assert.rejects(
    runStage({ input: root, output: join(outside, 'out'), cwd: root, voicesPath: 'missing.json' }),
    (error) => error.code === 'VOICES_INVALID',
  )
  writeFileSync(join(root, 'broken.json'), '{ not json', 'utf8')
  await assert.rejects(
    runStage({ input: root, output: join(outside, 'out'), cwd: root, voicesPath: join(root, 'broken.json') }),
    (error) => error.code === 'VOICES_INVALID',
  )
})

test('safeJoin 拒绝跑出输出根的路径', () => {
  const base = makeTempDir()
  assert.equal(safeJoin(base, 'a/b.wav'), join(base, 'a', 'b.wav'))
  assert.throws(() => safeJoin(base, '../b.wav'), (error) => error.code === 'ESCAPES_OUTPUT')
  assert.throws(() => safeJoin(base, 'a/../../b.wav'), (error) => error.code === 'ESCAPES_OUTPUT')
})

test('扫描跳过隐藏目录、node_modules 和输出目录自己', () => {
  const root = makeTempDir()
  writeFiles(root, {
    'S01/a.md': '【林婉/愤怒】你来了。',
    '.hidden/b.md': '【林婉/愤怒】你来了。',
    'node_modules/c.md': '【林婉/愤怒】你来了。',
    'out/d.md': '【林婉/愤怒】你来了。',
  })
  const found = discoverSources(root, { outputAbs: join(root, 'out') })
  assert.deepEqual(found.map((item) => item.rel), ['S01/a.md'])
})

test('输入是单个文件时交付包放在输出根下', async () => {
  const root = scriptTree()
  const output = join(makeTempDir(), 'delivery')
  const report = await runStage({ input: join(root, 'S01', 'E02', '第2集-第1场.txt'), output: output, cwd: root, now: FIXED_NOW })
  assert.equal(report.sources[0].path, '第2集-第1场.txt')
  assert.equal(report.tracks[0].relPath, '第2集-第1场.txt/陈默-恐惧.wav')
})
