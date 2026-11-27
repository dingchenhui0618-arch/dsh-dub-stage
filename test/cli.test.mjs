// CLI：退出码、dry-run 默认、--apply 才落盘、--json / --report。
import { strict as assert } from 'node:assert'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { main, parseArgs } from '../src/cli.js'
import { makeTempDir, writeFiles } from '../test-support/helpers.mjs'

function makeProject() {
  const root = makeTempDir()
  const input = join(root, 'scripts')
  writeFiles(input, {
    'S01/E01/第1集.md': [
      '【林婉/愤怒】你到底把我的钱放哪儿去了？',
      '【陈默/冷漠】我不知道你在说什么。',
    ].join('\n'),
  })
  return { root: root, input: input, output: join(makeTempDir(), 'delivery') }
}

async function run(argv, cwd) {
  const out = []
  const err = []
  const code = await main(argv, {
    cwd: cwd,
    out: function (text) { out.push(text) },
    err: function (text) { err.push(text) },
  })
  return { code: code, out: out.join('\n'), err: err.join('\n') }
}

test('--help 返回 0 并打印用法', async () => {
  const result = await run(['--help'])
  assert.equal(result.code, 0)
  assert.match(result.out, /用法：dub-stage/)
  assert.match(result.out, /--apply/)
})

test('缺 --in / --out 都返回 2', async () => {
  const noIn = await run(['--out', 'x'])
  assert.equal(noIn.code, 2)
  assert.match(noIn.err, /--in 是必填的/)
  const noOut = await run(['--in', 'x'])
  assert.equal(noOut.code, 2)
  assert.match(noOut.err, /--out 是必填的/)
})

test('不认识的参数返回 2', async () => {
  const result = await run(['--in', 'a', '--out', 'b', '--turbo'])
  assert.equal(result.code, 2)
  assert.match(result.err, /不认识的参数/)
})

test('parseArgs 拒绝缺失的值', () => {
  assert.throws(() => parseArgs(['--in']), (error) => error.code === 'USAGE')
  assert.throws(() => parseArgs(['--in', '--out', 'x']), (error) => error.code === 'USAGE')
})

test('默认 dry-run：打印绝对路径但一个文件都不写', async () => {
  const project = makeProject()
  const result = await run(['--in', project.input, '--out', project.output], project.root)
  assert.equal(result.code, 0)
  assert.match(result.out, /dry-run/)
  assert.match(result.out, /没有写入任何文件/)
  assert.ok(result.out.includes(join(project.output, 'S01', 'E01', '第1集.md', '林婉-愤怒.wav')))
  assert.equal(existsSync(project.output), false)
})

test('--apply 才落盘，并打印「已落盘」', async () => {
  const project = makeProject()
  const result = await run(['--in', project.input, '--out', project.output, '--apply'], project.root)
  assert.equal(result.code, 0)
  assert.match(result.out, /已落盘/)
  assert.equal(existsSync(join(project.output, 'S01', 'E01', '第1集.md', '林婉-愤怒.wav')), true)
  assert.equal(existsSync(join(project.output, 'S01', 'E01', '第1集.md', '_index.md')), true)
})

test('--json 打出的报告可解析且字段齐全', async () => {
  const project = makeProject()
  const result = await run(['--in', project.input, '--out', project.output, '--json'], project.root)
  assert.equal(result.code, 0)
  const report = JSON.parse(result.out)
  assert.equal(report.mode, 'dry-run')
  assert.equal(report.totals.sources, 1)
  assert.equal(report.totals.tracks, 2)
  assert.equal(report.engine.kind, 'formant')
  assert.equal(report.engine.real, false)
  assert.ok(Array.isArray(report.plannedWrites))
  assert.ok(report.tracks.every((track) => track.written === false))
})

test('--report 写文件必须搭配 --apply', async () => {
  const project = makeProject()
  const dry = await run(['--in', project.input, '--out', project.output, '--report', join(project.root, 'r.json')], project.root)
  assert.equal(dry.code, 2)
  assert.match(dry.err, /--apply/)

  const applied = await run([
    '--in', project.input,
    '--out', project.output,
    '--apply',
    '--report', join(project.root, 'r.json'),
  ], project.root)
  assert.equal(applied.code, 0)
  const saved = JSON.parse(readFileSync(join(project.root, 'r.json'), 'utf8'))
  assert.equal(saved.mode, 'applied')
  assert.ok(saved.written.length > 0)
})

test('没解析出任何台词时返回 3', async () => {
  const root = makeTempDir()
  writeFiles(root, { 'in/a.md': '（只有舞台指示）' })
  const result = await run(['--in', join(root, 'in'), '--out', join(makeTempDir(), 'o')], root)
  assert.equal(result.code, 3)
  assert.match(result.err, /没有解析出任何台词/)
})

test('--quiet 只打一行结论', async () => {
  const project = makeProject()
  const result = await run(['--in', project.input, '--out', project.output, '--quiet'], project.root)
  assert.equal(result.code, 0)
  assert.equal(result.out.trim().split('\n').length, 1)
  assert.match(result.out, /dry-run \| 1 个台词本 \| 2 轨/)
})

test('失败时 stderr 里带错误码，脚本能认', async () => {
  const project = makeProject()
  // 把交付单的位置先占成目录：写盘一定失败，走到 WRITE_FAILED 分支。
  mkdirSync(join(project.output, 'S01', 'E01', '第1集.md', '_index.md'), { recursive: true })
  const result = await run(['--in', project.input, '--out', project.output, '--apply'], project.root)
  assert.equal(result.code, 2)
  assert.match(result.err, /WRITE_FAILED/)
  assert.match(result.err, /_index\.md/)

  // 解析类错误同样带码，退出码仍是 3。
  const empty = makeTempDir()
  writeFiles(empty, { 'in/a.md': '（只有舞台指示）' })
  const noDialogue = await run(['--in', join(empty, 'in'), '--out', join(makeTempDir(), 'o')], empty)
  assert.equal(noDialogue.code, 3)
  assert.match(noDialogue.err, /NO_DIALOGUE/)
})

test('数值参数不合法时返回 2', async () => {
  const project = makeProject()
  const result = await run(['--in', project.input, '--out', project.output, '--gap-ms', 'abc'], project.root)
  assert.equal(result.code, 2)
  assert.match(result.err, /--gap-ms/)
})

test('外部命令引擎 dry-run 的 JSON 把统计标成估算', async () => {
  const project = makeProject()
  const result = await run([
    '--in', project.input,
    '--out', project.output,
    '--engine', 'command',
    '--engine-command', '"' + process.execPath + '" -e "process.exit(0)" "{out}"',
    '--json',
  ], project.root)
  assert.equal(result.code, 0)
  const report = JSON.parse(result.out)
  assert.equal(report.totals.estimatedTracks, report.tracks.length)
  assert.equal(existsSync(project.output), false)
})
