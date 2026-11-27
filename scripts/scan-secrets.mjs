#!/usr/bin/env node
// 密钥 / token 扫描。CI 也跑这一份。
//
// 只看高风险模式（私钥、GitHub / OpenAI / AWS / Slack / Google 的 token 形状、
// JWT、Bearer），不猜 password= 这类普通词，避免一堆误报把真正的命中淹掉。
//
//   node scripts/scan-secrets.mjs
//
// 退出码：0 干净；1 有命中；2 扫描本身失败。

import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'

const RULES = [
  ['private-key', /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/],
  ['github-token', /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}\b/],
  ['github-pat', /\bgithub_pat_[A-Za-z0-9_]{30,}\b/],
  ['openai-key', /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/],
  ['anthropic-key', /\bsk-ant-[A-Za-z0-9_-]{20,}\b/],
  ['aws-key', /\bAKIA[0-9A-Z]{16}\b/],
  ['slack-token', /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/],
  ['google-key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['jwt', /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/],
  ['bearer', /\bBearer\s+[A-Za-z0-9._-]{20,}\b/],
]

const BINARY_EXT = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp', '.wav', '.mp3', '.mp4',
  '.zip', '.gz', '.pdf', '.woff', '.woff2', '.ttf', '.otf', '.exe', '.dll', '.node',
])
const SKIP_DIRS = new Set(['node_modules', '.git', 'out'])
const MAX_FILE_BYTES = 2 * 1024 * 1024

export function listFiles(root) {
  try {
    const output = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
      cwd: root,
      maxBuffer: 64 * 1024 * 1024,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    return Array.from(new Set(output.split('\0').filter(Boolean))).sort()
  } catch (error) {
    // 不是 git 仓库（或者没有 git）时退化成目录遍历。
    const found = []
    function walk(dir) {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith('.') && entry.name !== '.gitignore' && entry.name !== '.gitattributes') continue
        if (entry.isDirectory() && SKIP_DIRS.has(entry.name)) continue
        if (entry.isSymbolicLink()) continue
        const abs = join(dir, entry.name)
        if (entry.isDirectory()) walk(abs)
        else if (entry.isFile()) found.push(relative(root, abs).split('\\').join('/'))
      }
    }
    walk(root)
    return found.sort()
  }
}

function looksBinary(buffer) {
  const limit = Math.min(buffer.length, 2048)
  for (let index = 0; index < limit; index += 1) if (buffer[index] === 0) return true
  return false
}

function mask(text) {
  return String(text).trim().slice(0, 160).replace(/([A-Za-z0-9_-]{4})[A-Za-z0-9._-]{8,}/g, '$1***')
}

export function scanFile(abs, display) {
  const hits = []
  let info
  try {
    info = statSync(abs)
  } catch (error) {
    return hits
  }
  if (!info.isFile() || info.size === 0 || info.size > MAX_FILE_BYTES) return hits
  const lower = display.toLowerCase()
  for (const ext of BINARY_EXT) if (lower.endsWith(ext)) return hits

  let buffer
  try {
    buffer = readFileSync(abs)
  } catch (error) {
    return hits
  }
  if (looksBinary(buffer)) return hits
  const lines = buffer.toString('utf8').split(/\r?\n/)
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    for (const [rule, pattern] of RULES) {
      if (pattern.test(line)) {
        hits.push({ file: display, line: index + 1, rule: rule, excerpt: mask(line) })
        break
      }
    }
  }
  return hits
}

export function scan(root) {
  const files = listFiles(root)
  const hits = []
  for (const file of files) hits.push(...scanFile(join(root, ...file.split('/')), file))
  return { files: files, hits: hits }
}

export function main(root) {
  const result = scan(root)
  process.stdout.write('dsh-dub-stage 密钥扫描：' + String(result.files.length) + ' 个文件\n')
  if (result.hits.length === 0) {
    process.stdout.write('未命中高风险模式。\n')
    return 0
  }
  for (const hit of result.hits) {
    process.stdout.write('  ' + hit.file + ':' + String(hit.line) + '  [' + hit.rule + ']  ' + hit.excerpt + '\n')
  }
  process.stdout.write('命中 ' + String(result.hits.length) + ' 条：先处理再推送。\n')
  return 1
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.argv[2] !== undefined ? process.argv[2] : process.cwd()
  try {
    process.exitCode = main(root)
  } catch (error) {
    process.stderr.write('扫描失败：' + String((error && error.message) || error) + '\n')
    process.exitCode = 2
  }
}
