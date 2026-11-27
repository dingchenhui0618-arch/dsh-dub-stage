#!/usr/bin/env node
// 把真实面板组件渲染成静态 HTML，供 docs/panel.png 截图用。
//
// 这不是第二套实现：它加载 src/client.cjs 本身，给它一个最小的 React 兼容层，
// 再把 host 会返回的 state（来自一次真实的 dry-run）喂进去。CSS 用的也是插件
// 真正注入宿主的那一份。产物不进 lib/，也不参与 npm 包。

import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runStage } from '../src/stage.js'
import { internals as hostInternals } from '../src/host.js'

const require = createRequire(import.meta.url)
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
mkdirSync(join(root, 'docs'), { recursive: true })

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const css = require('../src/client-css.cjs')

function createElement(type, props) {
  const merged = Object.assign({}, props === undefined || props === null ? {} : props)
  const children = Array.prototype.slice.call(arguments, 2)
  if (children.length === 1) merged.children = children[0]
  else if (children.length > 1) merged.children = children
  return { type: type, props: merged }
}

const React = {
  createElement: createElement,
  useState: function (initial) {
    return [typeof initial === 'function' ? initial() : initial, function () {}]
  },
  useEffect: function () {},
  useMemo: function (fn) { return fn() },
  useRef: function (value) { return { current: value } },
  Fragment: 'Fragment',
}

function loadClient() {
  const source = readFileSync(join(root, 'src', 'client.cjs'), 'utf8')
  const loaded = { exports: {} }
  const localRequire = function (id) {
    if (id === 'react') return React
    if (id === './client-css.cjs') return css
    throw new Error('preview: unexpected require(' + id + ')')
  }
  const factory = new Function('require', 'module', 'exports', source + '\n//# sourceURL=client.cjs')
  factory(localRequire, loaded, loaded.exports)
  return loaded.exports
}

function escapeHtml(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function render(value) {
  if (value === null || value === undefined || value === false || value === true) return ''
  if (Array.isArray(value)) return value.map(render).join('')
  if (typeof value === 'string' || typeof value === 'number') return escapeHtml(value)
  if (typeof value.type === 'function') return render(value.type(value.props))
  const props = value.props || {}
  const attrs = []
  for (const key of Object.keys(props)) {
    if (key === 'children' || key === 'key') continue
    const item = props[key]
    if (item === undefined || item === null || item === false || typeof item === 'function' || typeof item === 'object') continue
    if (key === 'className') attrs.push('class="' + escapeHtml(item) + '"')
    else if (key === 'htmlFor') attrs.push('for="' + escapeHtml(item) + '"')
    else attrs.push(key + '="' + escapeHtml(String(item)) + '"')
  }
  const open = '<' + value.type + (attrs.length > 0 ? ' ' + attrs.join(' ') : '') + '>'
  return open + render(props.children) + '</' + value.type + '>'
}

const input = join(root, 'fixtures', 'script-tree')
const output = join(root, 'out', 'preview-delivery')

// 会话计数只有真的跑过才敢显示：面板头部那句「试跑 N」在这里等于脚本实际调用的次数，
// 不是手填的装饰值。所以每次 runStage 都过一遍这个包装。
const counters = { runs: 0, dryRuns: 0, applied: 0 }
async function stage(options) {
  const result = await runStage(options)
  counters.runs += 1
  if (result.mode === 'applied') counters.applied += 1
  else counters.dryRuns += 1
  return result
}

const report = await stage({
  input: input,
  output: output,
  apply: false,
  voicesPath: join(root, 'fixtures', 'voices.json'),
  cwd: root,
  now: Date.parse('2026-11-27T05:30:00.000Z'),
})

// 历史里放一条真实的落盘记录，面板上的「已落盘」徽标才是真数据而不是画上去的。
// 写完立刻删掉，产物落在 gitignored 的 out/ 里。
const appliedOutput = join(root, 'out', 'preview-applied')
const applied = await stage({
  input: join(input, 'S01', 'E01', '第1集-第2场.txt'),
  output: appliedOutput,
  apply: true,
  voicesPath: join(root, 'fixtures', 'voices.json'),
  cwd: root,
  now: Date.parse('2026-11-27T05:20:00.000Z'),
})
rmSync(appliedOutput, { recursive: true, force: true })

const state = {
  ok: true,
  name: pkg.name,
  version: pkg.version,
  engine: { kind: 'formant', command: '', allowCommandEngine: true },
  defaults: {
    input: input,
    output: output,
    engine: 'formant',
    engineCommand: '',
    voicesPath: join(root, 'fixtures', 'voices.json'),
    layout: 'mirror',
    gapMs: 300,
    sampleRate: 24000,
    include: ['.md', '.txt'],
  },
  stats: {
    runs: counters.runs,
    dryRuns: counters.dryRuns,
    applied: counters.applied,
    failed: 0,
    tracks: report.totals.tracks + applied.totals.tracks,
    lastMs: report.ms,
  },
  latest: report,
  history: [hostInternals.summaryEntry(report), hostInternals.summaryEntry(applied)],
  safety: { applyRequiresConfirm: true, dryRunByDefault: true, notes: [] },
}

const client = loadClient()
const panel = render(React.createElement(client.DubStageView, { initial: state }))

// 宿主面板继承主题；这里复刻当前 GUI 的深色主题，截图才有代表性。
const html = [
  '<!doctype html>',
  '<html lang="zh-CN">',
  '<head>',
  '<meta charset="utf-8">',
  '<title>dsh-dub-stage 配音台面板预览</title>',
  '<style>',
  'html,body{margin:0;padding:0;background:#1b1b1d;color:#e9e7e4;',
  'font-family:"Segoe UI Variable Text","Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;}',
  '.host{width:auto;max-width:1048px;margin:0 auto;padding:24px 24px 40px;box-sizing:border-box}',
  '.ds-root{height:auto;overflow:visible}',
  '</style>',
  '<style>' + css + '</style>',
  '</head>',
  '<body><div class="host">' + panel + '</div></body>',
  '</html>',
].join('\n')

writeFileSync(join(root, 'docs', 'panel-preview.html'), html, 'utf8')
console.log('Wrote docs/panel-preview.html')
console.log('Panel markup: ' + String(panel.length) + ' chars; tracks: ' + String(report.tracks.length) + '; planned writes: ' + String(report.plannedWrites.length))
