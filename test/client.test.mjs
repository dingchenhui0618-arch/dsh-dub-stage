// Client half：契约、conversation.view 注册与拆卸、显示口径、渲染冒烟。
import { strict as assert } from 'node:assert'
import Module, { createRequire } from 'node:module'
import test from 'node:test'
import { analyseSamples, formatDbfs, formatDuration } from '../src/stats.js'

const require = createRequire(import.meta.url)

function loadClient() {
  const original = Module.prototype.require
  Module.prototype.require = function (id) {
    if (id === 'react') {
      return {
        createElement: function (type, props) {
          return { type: type, props: props || {}, children: Array.prototype.slice.call(arguments, 2) }
        },
        useState: function (initial) {
          return [typeof initial === 'function' ? initial() : initial, function () {}]
        },
        useEffect: function () {},
      }
    }
    return original.apply(this, arguments)
  }
  try {
    return require('../src/client.cjs')
  } finally {
    Module.prototype.require = original
  }
}

const client = loadClient()

function textOf(node) {
  if (node === null || node === undefined || node === false || node === true) return ''
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (typeof node.type === 'function') return textOf(node.type(node.props))
  const props = node.props || {}
  return textOf(props.children) + (node.children === undefined ? '' : textOf(node.children))
}

function fakeState() {
  return {
    ok: true,
    name: 'dsh-dub-stage',
    version: '0.1.0',
    engine: { kind: 'formant', command: '', allowCommandEngine: true },
    defaults: {
      input: 'D:\\drama\\台词本',
      output: 'D:\\drama\\交付',
      engine: 'formant',
      engineCommand: '',
      voicesPath: '',
      layout: 'mirror',
      gapMs: 300,
      sampleRate: 24000,
      include: ['.md', '.txt'],
    },
    stats: { runs: 1, dryRuns: 1, applied: 0, failed: 0, tracks: 1, lastMs: 12 },
    latest: {
      ok: true,
      mode: 'dry-run',
      engine: { kind: 'formant', label: '内置占位试听轨（共振峰合成，不是真实语音）', real: false, dryRunSafe: true, command: null },
      layout: 'mirror',
      root: { input: 'D:\\drama\\台词本', output: 'D:\\drama\\交付', cwd: 'D:\\drama' },
      totals: { sources: 1, tracks: 1, lines: 2, characters: 1, durationMs: 2600, bytes: 0, measuredTracks: 1, estimatedTracks: 0, warnings: 1, peakDbfs: -4.6, rmsDbfs: -15.4 },
      tracks: [{
        id: 'a.md::林婉::愤怒',
        source: 'a.md',
        character: '林婉',
        emotion: '愤怒',
        emotionRaw: ['愤怒'],
        lineCount: 2,
        lines: [3, 5],
        textChars: 20,
        voice: { id: 'v1', pitchHz: 238, rate: 1, gain: 1, formants: [700, 1200, 2600], engineVoice: '' },
        file: '林婉-愤怒.wav',
        relPath: 'a.md/林婉-愤怒.wav',
        absPath: 'D:\\drama\\交付\\a.md\\林婉-愤怒.wav',
        written: false,
        bytes: 124000,
        format: { sampleRate: 24000, channels: 1, bits: 16, codec: 'pcm' },
        stats: { durationMs: 2600, peakDbfs: -4.6, rmsDbfs: -15.4, loudnessDbfs: -15.4, crestDb: 10.8, silenceRatio: 0.2, clipped: 0, frames: 62400, estimated: false },
      }],
      sheets: [{ source: 'a.md', relPath: 'a.md/_index.md', absPath: 'D:\\drama\\交付\\a.md\\_index.md', written: false }],
      plannedWrites: ['D:\\drama\\交付\\a.md\\林婉-愤怒.wav', 'D:\\drama\\交付\\a.md\\_index.md'],
      written: [],
      warnings: [{ source: 'a.md', line: 7, message: '情绪「狂热」不在内置语义表里' }],
      ms: 12,
      startedAt: '2026-11-27T05:30:00.000Z',
    },
    history: [{ at: 1, mode: 'dry-run', engine: 'formant', input: 'D:\\drama\\台词本', output: 'D:\\drama\\交付', sources: 1, tracks: 1, durationMs: 2600, warnings: 1, files: 2, ms: 12 }],
    safety: { applyRequiresConfirm: true, dryRunByDefault: true, notes: [] },
  }
}

test('client 导出 harness 读的契约', () => {
  assert.equal(client.name, 'dsh-dub-stage')
  assert.deepEqual(client.inject, ['slots'])
  assert.equal(typeof client.apply, 'function')
  assert.equal(client.__test.VIEW_ID, 'dub-stage')
  assert.equal(client.__test.VIEW_LABEL, '配音台')
})

test('配音台注册在 conversation.view 上，order 35，并能完全拆卸', () => {
  const disposers = []
  const registered = []
  global.document = {
    createElement: function () { return { dataset: {}, remove: function () {} } },
    head: { appendChild: function () {} },
  }
  const ctx = {
    effect: function (fn) {
      const dispose = fn()
      disposers.push(dispose)
      return dispose
    },
    slots: {
      inject: function (name, fn) {
        assert.equal(name, 'conversation.view')
        fn()
      },
      register: function (meta, component) {
        registered.push({ meta: meta, component: component })
        return function () {}
      },
    },
  }
  try {
    client.apply(ctx)
  } finally {
    delete global.document
  }
  assert.equal(registered.length, 1)
  assert.equal(registered[0].meta.name, 'conversation.view')
  assert.equal(registered[0].meta.id, 'dub-stage')
  assert.equal(registered[0].meta.label, '配音台')
  assert.equal(registered[0].meta.order, 35)
  assert.equal(typeof registered[0].component, 'function')
  assert.equal(disposers.length, 2)
  for (const dispose of disposers) assert.equal(typeof dispose, 'function')
  for (const dispose of disposers) dispose()
})

test('slot 注册失败被吞掉，只告警一次', () => {
  const disposers = []
  const warnings = []
  const originalWarn = console.warn
  console.warn = function (message) { warnings.push(String(message)) }
  global.document = {
    createElement: function () { return { dataset: {}, remove: function () {} } },
    head: { appendChild: function () {} },
  }
  const ctx = {
    effect: function (fn) { disposers.push(fn()) },
    slots: {
      inject: function (name, fn) { fn() },
      register: function () { throw new Error('slot contract changed') },
    },
  }
  try {
    client.apply(ctx)
  } finally {
    console.warn = originalWarn
    delete global.document
  }
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /配音台/)
})

test('显示口径与 host 的 stats.js 一致', () => {
  assert.equal(client.__test.formatDbfs(-14.74), formatDbfs(-14.74))
  assert.equal(client.__test.formatDbfs(null), formatDbfs(null))
  assert.equal(client.__test.formatDbfs(0), formatDbfs(0))
  for (const ms of [0, 1234, 59940, 62400]) {
    assert.equal(client.__test.formatDuration(ms), formatDuration(ms))
  }
  const stats = analyseSamples(new Float32Array([0.5, -0.5]), 24000)
  assert.equal(client.__test.formatDbfs(stats.rmsDbfs), formatDbfs(stats.rmsDbfs))
})

test('formFrom 只取 host 给的默认值，非法引擎回落到 formant', () => {
  const form = client.__test.formFrom(fakeState())
  assert.equal(form.output, 'D:\\drama\\交付')
  assert.equal(form.engine, 'formant')
  assert.equal(form.layout, 'mirror')
  assert.equal(form.gapMs, 300)
  assert.equal(client.__test.formFrom({ defaults: { engine: 'wat' } }).engine, 'formant')
  assert.equal(client.__test.formFrom({ defaults: { gapMs: 0 } }).gapMs, 0)
  assert.equal(client.__test.formFrom({ defaults: {} }).gapMs, 300)
  assert.equal(client.__test.formFrom(null).input, '')
})

test('面板能渲染出报告主体且不抛异常', () => {
  const view = client.DubStageView({ initial: fakeState() })
  const text = textOf(view)
  assert.match(text, /配音台/)
  assert.match(text, /内置引擎是占位试听轨/)
  assert.match(text, /试跑（dry-run）/)
  assert.match(text, /落盘（--apply）/)
  assert.match(text, /林婉/)
  assert.match(text, /愤怒/)
  assert.match(text, /2\.6s/)
  assert.match(text, /-15\.4 dBFS/)
  assert.match(text, /a\.md\/林婉-愤怒\.wav/)
  assert.match(text, /情绪「狂热」/)
  assert.match(text, /占位试听轨/)
})

test('估算轨的电平显示成 — 而不是「静音」', () => {
  const state = fakeState()
  state.latest.tracks[0].stats = Object.assign({}, state.latest.tracks[0].stats, {
    estimated: true,
    rmsDbfs: null,
    peakDbfs: null,
    loudnessDbfs: null,
    crestDb: null,
  })
  const text = textOf(client.DubStageView({ initial: state }))
  assert.ok(text.includes('——'), '估算态的 RMS / 峰值两格都显示破折号')
  assert.ok(text.includes('2.6s——'), '时长后面直接跟两个破折号，而不是「静音」')
})

test('没跑过时给出空状态而不是空白面板', () => {
  const text = textOf(client.DubStageView({ initial: Object.assign(fakeState(), { latest: null, history: [] }) }))
  assert.match(text, /还没有跑过/)
  assert.match(text, /dry-run/)
})
