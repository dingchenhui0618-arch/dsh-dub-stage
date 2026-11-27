// 命令行：同一套编排，不经过 DSH 也能批量跑。
//
//   node bin/dub-stage.mjs --in fixtures/script-tree --out D:\deliver\s01
//   node bin/dub-stage.mjs --in fixtures/script-tree --out D:\deliver\s01 --apply
//   node bin/dub-stage.mjs --in ... --out ... --engine command \
//     --engine-command "mytts --text {text} --voice {voice} --emotion {emotion} --out {out}" --apply
//
// 退出码是接口的一部分：
//   0  跑通了（dry-run 也算跑通）
//   2  用法 / IO / 引擎错误，什么都没交付
//   3  跑完了但一个台词本都没解析出可用的台词

import { writeFileSync } from 'node:fs'
import { isAbsolute, resolve as resolvePath } from 'node:path'
import { CODES, StageError } from './errors.js'
import { renderReportText, runStage } from './stage.js'

const VALUE_FLAGS = new Set([
  '--in', '--out', '--engine', '--engine-command', '--voices', '--layout',
  '--include', '--gap-ms', '--sample-rate', '--timeout-ms', '--report',
])
const BOOLEAN_FLAGS = new Set(['--apply', '--strict', '--in-place', '--json', '--quiet', '--help'])

export const USAGE = [
  '用法：dub-stage --in <台词本或目录> --out <交付目录> [选项]',
  '',
  '默认是 dry-run：只解析、分轨、渲染到内存并打印将要写入的绝对路径，一个字节都不落盘。',
  '',
  '选项：',
  '  --apply                     真正落盘（不写这个就是 dry-run）',
  '  --engine formant|command    默认 formant：内置离线占位试听轨（不是真实语音）',
  '  --engine-command <模板>     外部 TTS 命令，必须含 {out}；另有 {text} {character} {emotion} {voice} {lines} {chars}',
  '  --voices <voices.json>      角色音色覆盖（pitch / rate / gain / formants / engineVoice）',
  '  --layout mirror|stem        mirror（默认）包目录名保留原文件名含扩展名；stem 去掉扩展名',
  '  --include .md,.txt          认哪些扩展名当台词本',
  '  --gap-ms 300                两句之间的静音毫秒',
  '  --sample-rate 24000         内置引擎采样率（外部引擎的采样率由你的 TTS 决定，报告里照实写）',
  '  --timeout-ms 120000         外部命令单轨超时',
  '  --strict                    解析不出角色的行直接报错，而不是跳过',
  '  --in-place                  允许输出目录落在输入目录里（需 --layout stem）',
  '  --report <报告.json>        另存 JSON 报告（写文件，所以需要 --apply）',
  '  --json                      把 JSON 报告打到 stdout',
  '  --quiet                     只打一行结论',
  '  --help                      显示这段帮助',
].join('\n')

export function parseArgs(argv) {
  const values = new Map()
  const flags = new Set()
  const list = Array.isArray(argv) ? argv : []
  for (let index = 0; index < list.length; index += 1) {
    const token = String(list[index])
    if (VALUE_FLAGS.has(token)) {
      const next = list[index + 1]
      if (next === undefined || (typeof next === 'string' && next.startsWith('--'))) {
        throw new StageError(CODES.USAGE, token + ' 后面缺少值')
      }
      values.set(token, String(next))
      index += 1
      continue
    }
    if (BOOLEAN_FLAGS.has(token)) {
      flags.add(token)
      continue
    }
    throw new StageError(CODES.USAGE, '不认识的参数：' + token)
  }
  return { values: values, flags: flags }
}

function intFlag(values, name, fallback, min) {
  const raw = values.get(name)
  if (raw === undefined) return fallback
  const value = Number(raw)
  if (!Number.isInteger(value) || value < min) throw new StageError(CODES.USAGE, name + ' 需要一个 ≥' + String(min) + ' 的整数')
  return value
}

function oneLine(report) {
  return [
    report.mode === 'applied' ? '已落盘' : 'dry-run',
    String(report.totals.sources) + ' 个台词本',
    String(report.totals.tracks) + ' 轨',
    '总时长 ' + (report.totals.durationMs / 1000).toFixed(1) + 's',
    String(report.plannedWrites.length) + ' 个文件',
    report.warnings.length > 0 ? String(report.warnings.length) + ' 条警告' : '无警告',
  ].join(' | ')
}

export async function main(argv, io) {
  const out = io !== null && io !== undefined && typeof io.out === 'function' ? io.out : function (text) { process.stdout.write(text + '\n') }
  const err = io !== null && io !== undefined && typeof io.err === 'function' ? io.err : function (text) { process.stderr.write(text + '\n') }
  const cwd = io !== null && io !== undefined && typeof io.cwd === 'string' ? io.cwd : process.cwd()

  let args
  try {
    args = parseArgs(argv)
  } catch (error) {
    err('错误：' + String((error && error.message) || error))
    err(USAGE)
    return 2
  }
  if (args.flags.has('--help')) {
    out(USAGE)
    return 0
  }

  const input = args.values.get('--in')
  const output = args.values.get('--out')
  if (input === undefined) {
    err('错误：--in 是必填的')
    err(USAGE)
    return 2
  }
  if (output === undefined) {
    err('错误：--out 是必填的（dry-run 也要知道将来会写到哪）')
    err(USAGE)
    return 2
  }

  let report
  try {
    report = await runStage({
      input: input,
      output: output,
      apply: args.flags.has('--apply'),
      engine: args.values.get('--engine'),
      engineCommand: args.values.get('--engine-command'),
      voicesPath: args.values.get('--voices'),
      layout: args.values.get('--layout'),
      include: args.values.get('--include'),
      gapMs: intFlag(args.values, '--gap-ms', undefined, 0),
      sampleRate: intFlag(args.values, '--sample-rate', undefined, 1000),
      timeoutMs: intFlag(args.values, '--timeout-ms', undefined, 1),
      strict: args.flags.has('--strict'),
      inPlace: args.flags.has('--in-place'),
      reportPath: args.values.get('--report'),
      cwd: cwd,
    })
  } catch (error) {
    if (error instanceof StageError) {
      // 错误码一起打出来：人看消息，脚本认括号里的码（和工具路径的返回格式对齐）。
      err('错误：' + error.message + '（' + error.code + '）')
      return error.code === CODES.NO_DIALOGUE ? 3 : 2
    }
    err('错误：' + String((error && error.message) || error))
    return 2
  }

  const reportPath = args.values.get('--report')
  if (reportPath !== undefined) {
    const target = isAbsolute(reportPath) ? reportPath : resolvePath(cwd, reportPath)
    try {
      writeFileSync(target, JSON.stringify(report, null, 2) + '\n', 'utf8')
    } catch (error) {
      err('报告写入失败：' + String((error && error.message) || error))
      return 2
    }
  }

  if (args.flags.has('--json')) {
    out(JSON.stringify(report, null, 2))
  } else if (args.flags.has('--quiet')) {
    out(oneLine(report))
  } else {
    out(renderReportText(report))
  }
  if (reportPath !== undefined && !args.flags.has('--json') && !args.flags.has('--quiet')) {
    out('JSON 报告：' + (isAbsolute(reportPath) ? reportPath : resolvePath(cwd, reportPath)))
  }
  return 0
}

export const internals = {
  VALUE_FLAGS: VALUE_FLAGS,
  BOOLEAN_FLAGS: BOOLEAN_FLAGS,
  oneLine: oneLine,
}
