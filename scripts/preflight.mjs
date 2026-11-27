#!/usr/bin/env node
// 推送前三步检查，一条命令跑完：
//   1. 密钥 / token 扫描（scripts/scan-secrets.mjs 的同一份规则）
//   2. .gitignore 核对：敏感文件与依赖/产物目录确实被忽略，且没有被跟踪
//   3. 无关文件清理：临时文件、调试脚本、预览中间产物、第三方源码副本都没入库
//
//   node scripts/preflight.mjs
//
// 退出码：0 全部通过；1 有命中（先处理再推）；2 检查本身跑不起来。

import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { scan } from './scan-secrets.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

function git(args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
}

function trackedFiles() {
  try {
    return git(['ls-files']).split(/\r?\n/).filter(Boolean)
  } catch (error) {
    return []
  }
}

function untrackedFiles() {
  try {
    return git(['ls-files', '--others', '--exclude-standard']).split(/\r?\n/).filter(Boolean)
  } catch (error) {
    return []
  }
}

function isIgnored(name) {
  const result = spawnSync('git', ['check-ignore', '--no-index', '-q', name], { cwd: root })
  return result.status === 0
}

const SENSITIVE_TRACKED = [
  /(^|\/)\.env($|\.)/,
  /\.pem$/,
  /\.key$/,
  /\.p12$/,
  /\.pfx$/,
  /(^|\/)id_rsa/,
  /(^|\/)\.npmrc$/,
  /(^|\/)\.credentials\.yaml$/,
  /(^|\/)auth\.json$/,
]

const JUNK_TRACKED = [
  /\.log$/,
  /\.tmp$/,
  /\.part$/,
  /\.bak$/,
  /\.orig$/,
  /~$/,
  /(^|\/)\.DS_Store$/,
  /(^|\/)Thumbs\.db$/,
  /^node_modules\//,
  /^out\//,
  /^docs\/panel-preview\.html$/,
]

const MUST_BE_IGNORED = [
  '.env',
  '.env.local',
  '.npmrc',
  'id_rsa',
  'node_modules/foo.js',
  'out/delivery/a.wav',
  'debug.log',
  'scratch.tmp',
  'track.wav.part',
  'docs/panel-preview.html',
]

const problems = []

function report(title, lines) {
  process.stdout.write('\n' + title + '\n')
  for (const line of lines) process.stdout.write('  ' + line + '\n')
}

// ---- 1. 密钥扫描 ----------------------------------------------------------
let secrets = { files: [], hits: [] }
try {
  secrets = scan(root)
} catch (error) {
  process.stderr.write('密钥扫描跑不起来：' + String((error && error.message) || error) + '\n')
  process.exitCode = 2
}
report('1/3 密钥扫描（' + String(secrets.files.length) + ' 个文件）', secrets.hits.length === 0
  ? ['✓ 没有命中高风险模式']
  : secrets.hits.map(function (hit) {
    return '✗ ' + hit.file + ':' + String(hit.line) + '  [' + hit.rule + ']  ' + hit.excerpt
  }))
if (secrets.hits.length > 0) problems.push('密钥扫描命中 ' + String(secrets.hits.length) + ' 条')

// ---- 2. .gitignore 核对 ---------------------------------------------------
const tracked = trackedFiles()
const ignoreLines = existsSync(join(root, '.gitignore')) ? readFileSync(join(root, '.gitignore'), 'utf8') : ''
const gitignoreProblems = []
for (const name of MUST_BE_IGNORED) {
  if (!isIgnored(name)) gitignoreProblems.push('✗ ' + name + ' 没有被 .gitignore 忽略')
}
for (const file of tracked) {
  for (const pattern of SENSITIVE_TRACKED) {
    if (pattern.test(file)) gitignoreProblems.push('✗ 敏感文件被跟踪：' + file)
  }
}
if (!/node_modules\//.test(ignoreLines)) gitignoreProblems.push('✗ .gitignore 里没有 node_modules/')
if (!/\.env/.test(ignoreLines)) gitignoreProblems.push('✗ .gitignore 里没有 .env')
report('2/3 .gitignore 核对（跟踪 ' + String(tracked.length) + ' 个文件）', gitignoreProblems.length === 0
  ? ['✓ 敏感文件、依赖与产物目录均已忽略且未被跟踪']
  : gitignoreProblems)
if (gitignoreProblems.length > 0) problems.push('.gitignore 核对未通过')

// ---- 3. 无关文件清理 -----------------------------------------------------
const junk = []
for (const file of tracked) {
  for (const pattern of JUNK_TRACKED) {
    if (pattern.test(file)) junk.push('✗ 疑似无关文件被跟踪：' + file)
  }
}
const untracked = untrackedFiles()
const junkUntracked = untracked.filter(function (file) {
  return JUNK_TRACKED.some(function (pattern) { return pattern.test(file) })
})
report('3/3 无关文件清理', junk.length === 0 && junkUntracked.length === 0
  ? ['✓ 没有临时文件 / 调试脚本 / 预览中间产物 / 依赖副本入库' + (untracked.length > 0 ? '（' + String(untracked.length) + ' 个未跟踪文件已被 .gitignore 覆盖或尚未 add，不会随推送上去）' : '')]
  : junk.concat(junkUntracked.map(function (file) { return '△ 未跟踪的垃圾文件（不会推送，但建议清掉）：' + file })))
if (junk.length > 0) problems.push('有无关文件被跟踪')

// ---- 结论 ---------------------------------------------------------------
process.stdout.write('\n')
if (problems.length === 0) {
  process.stdout.write('三步检查全部通过。\n')
} else {
  process.stdout.write('三步检查未通过：' + problems.join('；') + ' —— 不要推送。\n')
  process.exitCode = 1
}
