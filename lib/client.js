/* dsh-dub-stage client bundle — generated from src/client.cjs */
window.__ModuleLoader__.load({
  id: "dsh-dub-stage",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
// Client half of dsh-dub-stage: the 配音台 panel in the conversation view.
//
// Must stay CommonJS — the build wraps this in window.__ModuleLoader__.load() and
// React is supplied by the harness. The host is the only source of truth: this
// side renders `/dsh-dub-stage/state` and never touches a file.
//
// 落盘按钮是两步的：第一次点只把按钮变成「再点一次确认落盘」，第二次才发
// POST /apply（带 confirm:true）。dry-run 按钮永远发 POST /run。

const React = require('react')
const h = React.createElement
const CSS = ".ds-root{display:flex;flex-direction:column;gap:16px;padding:24px;height:100%;overflow:auto;color:inherit;font:inherit;font-size:13px;line-height:1.55}.ds-head{display:flex;align-items:center;gap:12px;flex-wrap:wrap}.ds-title{font-size:16px;font-weight:600;letter-spacing:.01em}.ds-sub{font-size:12px;opacity:.65;margin-top:2px}.ds-spacer{flex:1}.ds-banner{border:1px solid color-mix(in srgb,#b45309 38%,transparent);background:color-mix(in srgb,#b45309 7%,transparent);border-radius:8px;padding:10px 12px;font-size:12.5px;line-height:1.65}.ds-banner b{color:color-mix(in srgb,#b45309 55%,currentColor);font-weight:600}.ds-form{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px 16px}.ds-wide{grid-column:1/-1}.ds-field{display:flex;flex-direction:column;gap:6px;min-width:0}.ds-label{font-size:12px;opacity:.62;letter-spacing:.02em}.ds-input{font:inherit;font-size:13px;color:inherit;background:color-mix(in srgb,currentColor 4%,transparent);border:1px solid color-mix(in srgb,currentColor 18%,transparent);border-radius:6px;padding:7px 10px;min-width:0;outline:none}.ds-input:focus{border-color:color-mix(in srgb,#0f766e 60%,transparent);box-shadow:0 0 0 2px color-mix(in srgb,#0f766e 16%,transparent)}.ds-mono{font-family:ui-monospace,\"Cascadia Code\",Consolas,monospace;font-size:12px}.ds-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.ds-btn{font:inherit;font-size:12.5px;color:inherit;background:transparent;border:1px solid color-mix(in srgb,currentColor 24%,transparent);border-radius:6px;padding:6px 12px;cursor:pointer;white-space:nowrap}.ds-btn:hover:not(:disabled){background:color-mix(in srgb,currentColor 8%,transparent)}.ds-btn:disabled{opacity:.45;cursor:default}.ds-primary{background:color-mix(in srgb,#0f766e 14%,transparent);border-color:color-mix(in srgb,#0f766e 48%,transparent);color:color-mix(in srgb,#0f766e 55%,currentColor)}.ds-apply{background:color-mix(in srgb,#b45309 12%,transparent);border-color:color-mix(in srgb,#b45309 46%,transparent);color:color-mix(in srgb,#b45309 55%,currentColor)}.ds-danger{background:color-mix(in srgb,#b91c1c 14%,transparent);border-color:color-mix(in srgb,#b91c1c 55%,transparent);color:color-mix(in srgb,#b91c1c 55%,currentColor)}.ds-ghost{opacity:.78}.ds-hint{font-size:12px;opacity:.62}.ds-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(84px,1fr));gap:8px}.ds-stat{border:1px solid color-mix(in srgb,currentColor 14%,transparent);border-radius:8px;padding:10px 12px}.ds-stat b{display:block;font-size:20px;font-weight:500;font-variant-numeric:tabular-nums;line-height:1.25}.ds-stat span{font-size:12px;opacity:.62}.ds-stat.ds-warn-tone b{color:color-mix(in srgb,#b45309 55%,currentColor)}.ds-card{border:1px solid color-mix(in srgb,currentColor 14%,transparent);border-radius:8px;padding:12px 14px;display:flex;flex-direction:column;gap:10px}.ds-card-head{display:flex;align-items:center;gap:12px;flex-wrap:wrap}.ds-card h4{margin:0;font-size:12.5px;font-weight:600;opacity:.82;letter-spacing:.02em}.ds-meta{font-size:12px;opacity:.62}.ds-roots{display:flex;flex-direction:column;gap:4px;font-size:12px}.ds-roots span{opacity:.65;margin-right:6px}.ds-roots code{font-family:ui-monospace,\"Cascadia Code\",Consolas,monospace;font-size:12px;word-break:break-all;opacity:.88}.ds-scroll{overflow-x:auto;border-top:1px solid color-mix(in srgb,currentColor 10%,transparent)}.ds-table{width:100%;min-width:680px;border-collapse:collapse;font-size:12px}.ds-table th{font-weight:500;font-size:12px;letter-spacing:.02em;opacity:.7;text-align:left;padding:6px 8px;white-space:nowrap;border-bottom:1px solid color-mix(in srgb,currentColor 12%,transparent)}.ds-table td{padding:6px 8px;border-top:1px solid color-mix(in srgb,currentColor 8%,transparent);vertical-align:middle}.ds-table td:nth-child(1),.ds-table td:nth-child(2){white-space:nowrap}.ds-num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}.ds-who{font-weight:500}.ds-table tr.ds-estimated td{opacity:.65}.ds-path{font-family:ui-monospace,\"Cascadia Code\",Consolas,monospace;font-size:12px;opacity:.82;display:inline-block;max-width:340px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;vertical-align:bottom}.ds-more{font-size:12px;opacity:.62}.ds-paths{display:flex;flex-direction:column;gap:3px;max-height:220px;overflow:auto}.ds-paths code{font-family:ui-monospace,\"Cascadia Code\",Consolas,monospace;font-size:12px;opacity:.78;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ds-warnings{border-top:1px solid color-mix(in srgb,currentColor 10%,transparent);padding-top:10px;display:flex;flex-direction:column;gap:6px}.ds-warning{display:grid;grid-template-columns:auto minmax(0,1fr);gap:8px;font-size:12.5px;line-height:1.5}.ds-warning code{font-family:ui-monospace,\"Cascadia Code\",Consolas,monospace;font-size:12px;opacity:.7;white-space:nowrap}.ds-warning span{opacity:.9}.ds-empty{border:1px dashed color-mix(in srgb,currentColor 22%,transparent);border-radius:8px;padding:16px;font-size:12.5px;opacity:.8;line-height:1.65}.ds-empty b{display:block;opacity:1;margin-bottom:4px;font-weight:600}.ds-error{border:1px solid color-mix(in srgb,#b91c1c 50%,transparent);background:color-mix(in srgb,#b91c1c 7%,transparent);border-radius:8px;padding:8px 12px;font-size:12.5px;line-height:1.55}.ds-confirm{border:1px solid color-mix(in srgb,#b45309 45%,transparent);background:color-mix(in srgb,#b45309 7%,transparent);border-radius:8px;padding:8px 12px;font-size:12.5px;line-height:1.55}.ds-badge{font-size:12px;padding:2px 8px;border-radius:999px;white-space:nowrap;border:1px solid transparent}.ds-badge.ds-ok{background:color-mix(in srgb,#15803d 16%,transparent);border-color:color-mix(in srgb,#15803d 38%,transparent);color:color-mix(in srgb,#15803d 55%,currentColor)}.ds-badge.ds-idle{background:color-mix(in srgb,currentColor 7%,transparent);border-color:color-mix(in srgb,currentColor 20%,transparent);opacity:.85}.ds-history{gap:8px}.ds-history-row{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:10px;align-items:center;font-size:12px}.ds-history-row code{font-family:ui-monospace,\"Cascadia Code\",Consolas,monospace;font-size:12px;opacity:.75;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ds-history-row .ds-meta{white-space:nowrap}@media (max-width:720px){.ds-form{grid-template-columns:minmax(0,1fr)}.ds-root{padding:16px}.ds-history-row{grid-template-columns:auto minmax(0,1fr)}.ds-history-row .ds-meta{grid-column:2;white-space:normal}}"

const API = '/dsh-dub-stage'
const POLL_MS = 2000
const VIEW_ID = 'dub-stage'
const VIEW_LABEL = '配音台'

let snap = { data: null, error: '', at: 0 }
const listeners = new Set()
let timer = null

function emit() {
  Array.from(listeners).forEach(function (fn) {
    try {
      fn(snap)
    } catch (error) {
      if (typeof console !== 'undefined' && console.warn) console.warn('[dsh-dub-stage] listener failed', error)
    }
  })
}

function load() {
  return fetch(API + '/state', { headers: { accept: 'application/json' } })
    .then(function (res) { return res.json() })
    .then(function (data) {
      snap = { data: data, error: '', at: Date.now() }
      emit()
      return data
    })
    .catch(function (error) {
      snap = { data: snap.data, error: String((error && error.message) || error), at: Date.now() }
      emit()
      return undefined
    })
}

function send(method, body) {
  return fetch(API + '/' + method, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-dsh-dub-stage': '1' },
    body: JSON.stringify(body || {}),
  }).then(function (res) {
    return res.json().then(function (data) {
      return { status: res.status, body: data }
    })
  })
}

function subscribe(fn) {
  listeners.add(fn)
  if (timer === null) {
    load()
    timer = setInterval(load, POLL_MS)
  }
  fn(snap)
  return function () {
    listeners.delete(fn)
    if (listeners.size === 0 && timer !== null) {
      clearInterval(timer)
      timer = null
    }
  }
}

// 与 host 的 stats.js 保持同样的显示口径（小数位、静音写法），但不 import 它：
// client 只能 require react 和 CSS。
function formatDbfs(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '静音'
  return Number(value).toFixed(1) + ' dBFS'
}

function formatDuration(ms) {
  const value = Math.max(0, Number(ms) || 0)
  if (value < 60000) return (value / 1000).toFixed(1) + 's'
  const total = value / 1000
  const minutes = Math.floor(total / 60)
  const seconds = total - minutes * 60
  return String(minutes) + ':' + (seconds < 10 ? '0' : '') + seconds.toFixed(1)
}

function formatBytes(bytes) {
  const value = Number(bytes) || 0
  if (value <= 0) return '—'
  if (value < 1024) return String(value) + ' B'
  if (value < 1024 * 1024) return (value / 1024).toFixed(1) + ' KiB'
  return (value / (1024 * 1024)).toFixed(1) + ' MiB'
}

function engineLabel(report) {
  if (report === null || report === undefined) return '—'
  return report.engine.real === true ? '外部命令' : '内置占位试听轨'
}

function formFrom(state) {
  const defaults = (state && state.defaults) || {}
  const gap = Number(defaults.gapMs)
  return {
    input: defaults.input || '',
    output: defaults.output || '',
    engine: defaults.engine === 'command' ? 'command' : 'formant',
    engineCommand: defaults.engineCommand || '',
    layout: defaults.layout === 'stem' ? 'stem' : 'mirror',
    gapMs: Number.isFinite(gap) && gap >= 0 ? gap : 300,
  }
}

function Stat(props) {
  return h('div', { className: 'ds-stat' + (props.tone ? ' ' + props.tone : '') },
    h('b', null, String(props.value)),
    h('span', null, props.label),
  )
}

function Field(props) {
  return h('label', { className: 'ds-field' + (props.wide ? ' ds-wide' : '') },
    h('span', { className: 'ds-label' }, props.label),
    props.children,
  )
}

function TrackRow(props) {
  const track = props.track
  const estimated = track.stats && track.stats.estimated === true
  const levelNote = estimated ? '外部引擎在 dry-run 里不执行，落盘后才有真实电平' : undefined
  return h('tr', { className: estimated ? 'ds-estimated' : null },
    h('td', null, h('span', { className: 'ds-who' }, track.character)),
    h('td', null, track.emotion),
    h('td', { className: 'ds-num' }, String(track.lineCount)),
    h('td', { className: 'ds-num' }, formatDuration(track.stats && track.stats.durationMs)),
    h('td', { className: 'ds-num', title: levelNote }, estimated ? '—' : formatDbfs(track.stats && track.stats.rmsDbfs)),
    h('td', { className: 'ds-num', title: levelNote }, estimated ? '—' : formatDbfs(track.stats && track.stats.peakDbfs)),
    h('td', null, h('span', { className: 'ds-path', title: track.absPath }, track.relPath)),
  )
}

function DubStageView(props) {
  const initial = props !== null && props !== undefined && props.initial !== undefined
    ? props.initial
    : snap.data
  const [state, setState] = React.useState({ data: initial || null, error: '', at: 0 })
  const [form, setForm] = React.useState(function () { return formFrom(initial) })
  const [busy, setBusy] = React.useState('')
  const [actionError, setActionError] = React.useState('')
  const [confirming, setConfirming] = React.useState(false)
  const [showPaths, setShowPaths] = React.useState(false)

  React.useEffect(function () { return subscribe(setState) }, [])

  const data = state.data || initial || null
  const report = data ? data.latest : null
  const defaults = (data && data.defaults) || {}
  const stats = (data && data.stats) || { runs: 0, dryRuns: 0, applied: 0, failed: 0, tracks: 0, lastMs: 0 }
  const engineDisabled = data !== null && data !== undefined && data.engine !== undefined && data.engine.allowCommandEngine === false

  function update(field, value) {
    setForm(function (previous) {
      const next = Object.assign({}, previous)
      next[field] = value
      return next
    })
    setConfirming(false)
  }

  function run(method) {
    if (busy !== '') return
    if (form.input.trim().length === 0 || form.output.trim().length === 0) {
      setActionError('输入和输出都要填：dry-run 也要知道将来会写到哪。')
      return
    }
    setBusy(method)
    setActionError('')
    const rawGap = String(form.gapMs).trim()
    const gapMs = rawGap === '' ? 300 : Number(rawGap)
    const payload = {
      input: form.input.trim(),
      output: form.output.trim(),
      engine: form.engine,
      layout: form.layout,
      gapMs: Number.isFinite(gapMs) && gapMs >= 0 ? gapMs : 300,
    }
    if (form.engine === 'command' && form.engineCommand.trim().length > 0) payload.engineCommand = form.engineCommand.trim()
    if (method === 'apply') payload.confirm = true
    send(method, payload)
      .then(function (result) {
        if (result.body && result.body.state) {
          setState({ data: result.body.state, error: '', at: Date.now() })
        }
        if (result.status !== 200 || result.body.ok !== true) {
          setActionError((result.body && result.body.error) || ('请求失败（HTTP ' + String(result.status) + '）'))
        }
        setConfirming(false)
      })
      .catch(function (error) {
        setActionError(String((error && error.message) || error))
      })
      .then(function () { setBusy('') })
  }

  function onApplyClick() {
    if (confirming) {
      run('apply')
      return
    }
    setConfirming(true)
    setActionError('')
  }

  function clear() {
    send('clear', {}).catch(function () {})
  }

  const tracks = report ? report.tracks : []
  const visibleTracks = tracks.slice(0, 12)
  const planned = report ? report.plannedWrites : []
  const warnings = report ? report.warnings : []

  return h('div', { className: 'ds-root' },
    h('div', { className: 'ds-head' },
      h('div', null,
        h('div', { className: 'ds-title' }, VIEW_LABEL),
        h('div', { className: 'ds-sub' }, '台词本 → 分角色分情绪音轨 · 默认只试跑，确认后才落盘'),
      ),
      h('div', { className: 'ds-spacer' }),
      report ? h('span', { className: 'ds-badge ' + (report.mode === 'applied' ? 'ds-ok' : 'ds-idle') },
        report.mode === 'applied' ? '已落盘' : 'dry-run') : null,
      h('button', { className: 'ds-btn ds-ghost', type: 'button', onClick: clear }, '清空记录'),
    ),

    h('div', { className: 'ds-banner' },
      h('b', null, '内置引擎是占位试听轨，不是真实语音。'),
      'formant 引擎按角色音高 + 情绪韵律合成，听不出字。',
      h('br'),
      '用途：先把分轨、命名、目录结构和统计跑通；要真人声请选「外部命令」接你自己的 TTS。',
    ),

    h('div', { className: 'ds-form' },
      h(Field, { label: '输入（台词本文件或目录）', wide: true },
        h('input', {
          className: 'ds-input',
          type: 'text',
          value: form.input,
          placeholder: 'D:\\Projects\\my-drama\\台词本',
          spellCheck: false,
          onChange: function (event) { update('input', event.target.value) },
        }),
      ),
      h(Field, { label: '输出（交付目录，不能等于输入）', wide: true },
        h('input', {
          className: 'ds-input',
          type: 'text',
          value: form.output,
          placeholder: 'D:\\Projects\\my-drama\\交付',
          spellCheck: false,
          onChange: function (event) { update('output', event.target.value) },
        }),
      ),
      h(Field, { label: '引擎' },
        h('select', {
          className: 'ds-input',
          value: form.engine,
          onChange: function (event) { update('engine', event.target.value) },
        },
          h('option', { value: 'formant' }, '内置占位试听轨（离线）'),
          h('option', { value: 'command', disabled: engineDisabled }, engineDisabled ? '外部命令（已被部署关闭）' : '外部命令（接你的 TTS）'),
        ),
      ),
      h(Field, { label: '包目录命名' },
        h('select', {
          className: 'ds-input',
          value: form.layout,
          onChange: function (event) { update('layout', event.target.value) },
        },
          h('option', { value: 'mirror' }, 'mirror · 原文件名含扩展名'),
          h('option', { value: 'stem' }, 'stem · 去掉扩展名'),
        ),
      ),
      h(Field, { label: '台词间静音（毫秒）' },
        h('input', {
          className: 'ds-input',
          type: 'number',
          min: 0,
          step: 50,
          value: form.gapMs,
          onChange: function (event) { update('gapMs', event.target.value) },
        }),
      ),
      form.engine === 'command'
        ? h(Field, { label: '外部命令模板（必须含 {out}）', wide: true },
          h('input', {
            className: 'ds-input ds-mono',
            type: 'text',
            value: form.engineCommand,
            placeholder: 'mytts --text {text} --voice {voice} --emotion {emotion} --out {out}',
            spellCheck: false,
            onChange: function (event) { update('engineCommand', event.target.value) },
          }),
        )
        : null,
    ),

    h('div', { className: 'ds-actions' },
      h('button', {
        className: 'ds-btn ds-primary',
        type: 'button',
        disabled: busy !== '',
        onClick: function () { run('run') },
      }, busy === 'run' ? '试跑中…' : '试跑（dry-run）'),
      h('button', {
        className: 'ds-btn ' + (confirming ? 'ds-danger' : 'ds-apply'),
        type: 'button',
        disabled: busy !== '',
        onClick: onApplyClick,
      }, busy === 'apply' ? '落盘中…' : (confirming ? '再点一次确认落盘' : '落盘（--apply）')),
      confirming ? h('button', {
        className: 'ds-btn ds-ghost',
        type: 'button',
        onClick: function () { setConfirming(false) },
      }, '取消') : null,
      h('div', { className: 'ds-spacer' }),
      data ? h('span', { className: 'ds-hint' }, '本次会话：试跑 ' + String(stats.dryRuns) + ' · 落盘 ' + String(stats.applied) + ' · 失败 ' + String(stats.failed)) : null,
    ),

    actionError ? h('div', { className: 'ds-error' }, actionError) : null,
    state.error ? h('div', { className: 'ds-error' }, '与 host 通信失败：' + state.error) : null,
    confirming ? h('div', { className: 'ds-confirm' }, '下一次点击会真正写入磁盘。先确认上面的输出目录：' + form.output) : null,

    report
      ? h('div', { className: 'ds-stats' },
        h(Stat, { label: '台词本', value: report.totals.sources }),
        h(Stat, { label: '轨', value: report.totals.tracks }),
        h(Stat, { label: '总时长', value: formatDuration(report.totals.durationMs) }),
        h(Stat, { label: '文件', value: report.plannedWrites.length }),
        h(Stat, { label: '警告', value: report.totals.warnings, tone: report.totals.warnings > 0 ? 'ds-warn-tone' : '' }),
      )
      : h('div', { className: 'ds-empty' },
        h('b', null, '还没有跑过。'),
        h('div', null, '填好输入 / 输出，点「试跑」：它会解析台词本、按角色和情绪拆轨、渲染到内存，然后列出每一条轨将来会写到的绝对路径与时长 / 响度。落盘要点两次。'),
      ),

    report
      ? h('div', { className: 'ds-card' },
        h('div', { className: 'ds-card-head' },
          h('h4', null, '交付报告'),
          h('span', { className: 'ds-meta' },
            engineLabel(report) + ' · ' + report.layout + ' · ' + String(report.tracks.length) + ' 轨 · ' + String(report.ms) + 'ms'),
          h('div', { className: 'ds-spacer' }),
          h('button', {
            className: 'ds-btn ds-ghost',
            type: 'button',
            onClick: function () { setShowPaths(!showPaths) },
          }, showPaths ? '收起路径' : '看路径（' + String(planned.length) + '）'),
        ),
        h('div', { className: 'ds-roots' },
          h('div', null, h('span', null, '输入 '), h('code', null, report.root.input)),
          h('div', null, h('span', null, '输出 '), h('code', null, report.root.output)),
          report.totals.rmsDbfs !== null
            ? h('div', { className: 'ds-meta' }, '总 RMS ' + formatDbfs(report.totals.rmsDbfs) + ' · 峰值 ' + formatDbfs(report.totals.peakDbfs))
            : null,
          report.totals.estimatedTracks > 0
            ? h('div', { className: 'ds-meta' }, '有 ' + String(report.totals.estimatedTracks) + ' 轨是估算值：外部引擎在 dry-run 里不执行，落盘后才有真实统计。')
            : h('div', { className: 'ds-meta' }, '统计口径：RMS / 峰值 dBFS；loudnessDbfs 取整轨 RMS，未做 K 加权，不等同 LUFS。'),
        ),
        tracks.length === 0
          ? h('div', { className: 'ds-empty' }, '这次没有产出任何轨。')
          : h('div', { className: 'ds-scroll' },
            h('table', { className: 'ds-table' },
              h('thead', null, h('tr', null,
                h('th', null, '角色'),
                h('th', null, '情绪'),
                h('th', { className: 'ds-num' }, '行'),
                h('th', { className: 'ds-num' }, '时长'),
                h('th', { className: 'ds-num' }, 'RMS'),
                h('th', { className: 'ds-num' }, '峰值'),
                h('th', null, '轨文件（相对交付目录）'),
              )),
              h('tbody', null, visibleTracks.map(function (track, index) {
                return h(TrackRow, { key: track.id + '-' + String(index), track: track })
              })),
            ),
          ),
        tracks.length > 0
          ? h('div', { className: 'ds-more' }, tracks.length > visibleTracks.length
            ? '共 ' + String(tracks.length) + ' 轨，这里显示前 ' + String(visibleTracks.length) + ' 轨；完整列表在工具返回的报告里。'
            : '共 ' + String(tracks.length) + ' 轨。')
          : null,
        showPaths
          ? h('div', { className: 'ds-paths' }, planned.slice(0, 60).map(function (path, index) {
            return h('code', { key: String(index), title: path }, path)
          }))
          : null,
        warnings.length > 0
          ? h('div', { className: 'ds-warnings' },
            h('h4', null, '警告 ' + String(warnings.length) + ' 条'),
            warnings.slice(0, 12).map(function (warning, index) {
              return h('div', { className: 'ds-warning', key: String(index) },
                warning.source ? h('code', null, warning.source + (warning.line > 0 ? ' L' + String(warning.line) : '')) : null,
                h('span', null, warning.message),
              )
            }),
          )
          : null,
      )
      : null,

    (data && data.history && data.history.length > 0)
      ? h('div', { className: 'ds-card ds-history' },
        h('h4', null, '最近运行'),
        data.history.slice(0, 5).map(function (item, index) {
          return h('div', { className: 'ds-history-row', key: String(index) },
            h('span', { className: 'ds-badge ' + (item.mode === 'applied' ? 'ds-ok' : 'ds-idle') }, item.mode === 'applied' ? '落盘' : '试跑'),
            h('code', { title: item.output }, item.input),
            h('span', { className: 'ds-meta' }, String(item.sources) + ' 本 / ' + String(item.tracks) + ' 轨 / ' + formatDuration(item.durationMs) + ' / ' + String(item.files) + ' 文件'),
          )
        }),
      )
      : null,
  )
}

function apply(ctx) {
  // 运行时卸载：轮询活在模块作用域，所以要有独立的拆除路径。
  ctx.effect(function () {
    return function () {
      if (timer !== null) {
        clearInterval(timer)
        timer = null
      }
      listeners.clear()
      snap = { data: null, error: '', at: 0 }
    }
  })

  ctx.effect(function () {
    const style = document.createElement('style')
    style.dataset.plugin = 'dsh-dub-stage'
    style.textContent = CSS
    document.head.appendChild(style)
    return function () { style.remove() }
  })

  ctx.slots.inject('conversation.view', function () {
    let disposeView
    try {
      disposeView = ctx.slots.register(
        { name: 'conversation.view', id: VIEW_ID, order: 35, label: VIEW_LABEL },
        DubStageView,
      )
    } catch (error) {
      disposeView = undefined
      if (typeof console !== 'undefined' && console.warn) {
        console.warn('[dsh-dub-stage] 无法注册配音台视图；host 侧的 dub_stage 工具仍然可用', error)
      }
    }
    return typeof disposeView === 'function' ? disposeView : function () {}
  })
}

module.exports = {
  name: 'dsh-dub-stage',
  inject: ['slots'],
  apply: apply,
  DubStageView: DubStageView,
  __test: {
    VIEW_ID: VIEW_ID,
    VIEW_LABEL: VIEW_LABEL,
    formatDbfs: formatDbfs,
    formatDuration: formatDuration,
    formatBytes: formatBytes,
    engineLabel: engineLabel,
    formFrom: formFrom,
  },
}
    return module.exports;
  },
});
