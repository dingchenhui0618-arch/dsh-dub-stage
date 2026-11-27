// Host half of dsh-dub-stage.
//
// 一个工具 `dub_stage`，一条路由 `/dsh-dub-stage`，面板只是把工具跑出来的报告
// 显示出来。所有落盘都在 stage.js 里，而且只在 apply === true 时发生。
//
// 安全上的三条硬线：
//   1. 工具默认 apply=false。模型第一次调用只会拿到「将写入哪些绝对路径」。
//   2. 路由不提供「无确认落盘」：POST /apply 必须带 confirm:true，面板要点两次。
//   3. 路由只接受本机回环来源，POST 还要求 `x-dsh-dub-stage: 1`，避免本机网页
//      随便一个 fetch 就把一批轨写进磁盘。
//
// 外部命令引擎默认允许（这是这个插件的主要用法），但部署方可以在插件 config 里
// 设 allowEngineCommand:false 把它关掉；关掉之后工具和面板都不能传命令模板。

import { readFileSync } from 'node:fs'
import { renderReportText, runStage } from './stage.js'
import { CODES, StageError } from './errors.js'

export const name = 'dsh-dub-stage'
export const inject = ['webServer', 'tools']

const ROUTE = '/dsh-dub-stage'
const HISTORY_KEEP = 12
const MAX_BODY = 1024 * 1024

function packageInfo() {
  try {
    const parsed = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    return { name: parsed.name || name, version: parsed.version || '0.0.0' }
  } catch (error) {
    return { name: name, version: '0.0.0' }
  }
}

function sendJson(res, status, body) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.setHeader('x-content-type-options', 'nosniff')
  res.end(JSON.stringify(body))
}

function readBody(req) {
  return new Promise(function (resolve) {
    let raw = ''
    let settled = false
    function finish(value) {
      if (settled) return
      settled = true
      resolve(value)
    }
    req.on('data', function (chunk) {
      raw += chunk
      if (raw.length > MAX_BODY) {
        raw = ''
        req.destroy()
      }
    })
    req.on('end', function () {
      try {
        const parsed = raw.length > 0 ? JSON.parse(raw) : {}
        finish(parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {})
      } catch (error) {
        finish({})
      }
    })
    req.on('error', function () { finish({}) })
    req.on('close', function () { finish({}) })
  })
}

function segmentsOf(url) {
  const path = String(url || '').split('?')[0]
  if (path === ROUTE || path === ROUTE + '/') return []
  if (path.indexOf(ROUTE + '/') !== 0) return null
  return path.slice(ROUTE.length + 1).split('/').filter(function (part) { return part.length > 0 })
}

function queryOf(url, key) {
  try {
    return new URL(String(url || '/'), 'http://127.0.0.1').searchParams.get(key) || ''
  } catch (error) {
    return ''
  }
}

function errorMessage(error) {
  return String((error && error.message) || error)
}

function addressIsLoopback(address) {
  const value = String(address || '')
  return value === '::1' || value === '::ffff:127.0.0.1' || value.startsWith('127.') || value.startsWith('::ffff:127.')
}

function hostIsLoopback(host) {
  const value = String(host || '').toLowerCase()
  if (value.length === 0) return true
  const namePart = value.replace(/:\d+$/, '').replace(/^\[|\]$/g, '')
  return namePart === 'localhost' || namePart === '127.0.0.1' || namePart === '::1'
}

function isLoopback(req) {
  if (!addressIsLoopback(req.socket && req.socket.remoteAddress)) return false
  return hostIsLoopback(req.headers && req.headers.host)
}

function sameOrigin(req) {
  const origin = req.headers && req.headers.origin
  if (typeof origin !== 'string' || origin.length === 0) return true
  try {
    const parsed = new URL(origin)
    const host = String((req.headers && req.headers.host) || '').toLowerCase()
    return parsed.host.toLowerCase() === host || hostIsLoopback(parsed.host)
  } catch (error) {
    return false
  }
}

function defaultCwd(ctx) {
  try {
    const service = ctx.get('workingDirectory')
    if (service !== undefined && service !== null && typeof service.defaultDirectory === 'string' && service.defaultDirectory.length > 0) {
      return service.defaultDirectory
    }
  } catch (error) {
    // 可选服务，没有就用进程 cwd。
  }
  return process.cwd()
}

function summaryEntry(report) {
  return {
    at: Date.parse(report.startedAt) || Date.now(),
    mode: report.mode,
    engine: report.engine.kind,
    engineLabel: report.engine.label,
    input: report.root.input,
    output: report.root.output,
    sources: report.totals.sources,
    tracks: report.totals.tracks,
    durationMs: report.totals.durationMs,
    warnings: report.totals.warnings,
    files: report.plannedWrites.length,
    ms: report.ms,
  }
}

export function apply(ctx, config) {
  const settings = config !== null && config !== undefined && typeof config === 'object' ? config : {}
  const info = packageInfo()
  const baseCwd = typeof settings.cwd === 'string' && settings.cwd.length > 0 ? settings.cwd : undefined
  const allowEngineCommand = settings.allowEngineCommand !== false
  const defaults = {
    input: typeof settings.defaultInput === 'string' ? settings.defaultInput : '',
    output: typeof settings.defaultOutput === 'string' ? settings.defaultOutput : '',
    engine: settings.engine === 'command' && allowEngineCommand ? 'command' : 'formant',
    engineCommand: allowEngineCommand && typeof settings.engineCommand === 'string' ? settings.engineCommand : '',
    voicesPath: typeof settings.voicesPath === 'string' ? settings.voicesPath : '',
    layout: settings.layout === 'stem' ? 'stem' : 'mirror',
    gapMs: Number.isInteger(settings.gapMs) && settings.gapMs >= 0 ? settings.gapMs : 300,
    sampleRate: Number.isInteger(settings.sampleRate) && settings.sampleRate > 0 ? settings.sampleRate : 24000,
    include: Array.isArray(settings.include) ? settings.include.map(String) : ['.md', '.txt'],
  }

  const stats = { runs: 0, dryRuns: 0, applied: 0, failed: 0, tracks: 0, lastMs: 0 }
  const history = []
  let latest = null
  let mounted = true
  let panelState = 'unavailable'

  ctx.effect(function () {
    mounted = true
    return function () {
      mounted = false
    }
  })

  function store(report) {
    latest = report
    history.push(summaryEntry(report))
    while (history.length > HISTORY_KEEP) history.shift()
    stats.runs += 1
    stats.tracks += report.totals.tracks
    stats.lastMs = report.ms
    if (report.mode === 'applied') stats.applied += 1
    else stats.dryRuns += 1
  }

  function state() {
    return {
      ok: true,
      name: name,
      version: info.version,
      engine: {
        kind: defaults.engine,
        command: defaults.engineCommand,
        allowCommandEngine: allowEngineCommand,
      },
      defaults: defaults,
      stats: stats,
      latest: latest,
      history: history.slice().reverse(),
      panel: panelState,
      safety: {
        applyRequiresConfirm: true,
        dryRunByDefault: true,
        notes: [
          'dry-run 只渲染到内存并打印将要写入的绝对路径，一个字节都不落盘。',
          '内置引擎产出的是占位试听轨（共振峰合成），不是真实语音。',
          '外部命令引擎会以当前进程权限执行你给的命令模板。',
        ],
      },
    }
  }

  function runCwd() {
    return baseCwd !== undefined ? baseCwd : defaultCwd(ctx)
  }

  function requestFromInput(raw) {
    const source = raw !== null && typeof raw === 'object' ? raw : {}
    if (typeof source.engineCommand === 'string' && source.engineCommand.length > 0 && !allowEngineCommand) {
      throw new StageError(CODES.ENGINE_UNKNOWN, '这个部署关掉了外部命令引擎（allowEngineCommand:false）')
    }
    const input = typeof source.input === 'string' && source.input.trim().length > 0 ? source.input.trim() : defaults.input
    const output = typeof source.output === 'string' && source.output.trim().length > 0 ? source.output.trim() : defaults.output
    if (input.length === 0) throw new StageError(CODES.USAGE, '缺少 input')
    if (output.length === 0) throw new StageError(CODES.OUTPUT_REQUIRED, '缺少 output：dry-run 也要知道将来会写到哪')
    return {
      input: input,
      output: output,
      cwd: runCwd(),
      apply: source.apply === true,
      engine: typeof source.engine === 'string' && source.engine.length > 0 ? source.engine : defaults.engine,
      engineCommand: typeof source.engineCommand === 'string' && source.engineCommand.length > 0 ? source.engineCommand : defaults.engineCommand,
      voicesPath: typeof source.voices === 'string' && source.voices.length > 0 ? source.voices : defaults.voicesPath,
      layout: typeof source.layout === 'string' && source.layout.length > 0 ? source.layout : defaults.layout,
      gapMs: Number.isInteger(source.gapMs) && source.gapMs >= 0 ? source.gapMs : defaults.gapMs,
      sampleRate: Number.isInteger(source.sampleRate) && source.sampleRate > 0 ? source.sampleRate : defaults.sampleRate,
      include: Array.isArray(source.include) && source.include.length > 0 ? source.include : defaults.include,
      strict: source.strict === true,
      inPlace: source.inPlace === true,
      now: Date.now(),
    }
  }

  async function execute(raw, signal) {
    try {
      const report = await runStage(Object.assign({}, requestFromInput(raw), signal === undefined ? {} : { signal: signal }))
      if (mounted) store(report)
      return report
    } catch (error) {
      if (mounted) stats.failed += 1
      throw error
    }
  }

  // 工具就是插件本体：它注册不上，这个插件就没什么可用的了，所以失败可见。
  ctx.effect(function () {
    if (ctx.tools === undefined || ctx.tools === null || typeof ctx.tools.register !== 'function') {
      return function () {}
    }
    return ctx.tools.register({
      name: 'dub_stage',
      description: [
        '短剧配音交付台：把一个台词本文件或一整棵台词本目录，按「角色 × 情绪」拆成多条音轨，并保留原始文件名、扩展名与目录结构。',
        '默认 dry-run：只解析、分轨、渲染到内存，返回每一条轨将要写入的**绝对路径**以及时长 / RMS / 峰值统计，一个字节都不落盘。',
        '确认路径后必须显式传 apply:true 才会写文件（写 `<目标>.part` 再原子改名，失败不留半截文件）。',
        '每个台词本变成一个交付包：包目录名就是原文件名（含扩展名），目录结构与输入逐段相同；包内每条轨是 `<角色>-<情绪>.wav`，外加 `_index.md` 交付单。',
        '内置 formant 引擎是**离线占位试听轨**（共振峰合成，听不出字），用来先把分轨/命名/统计跑通；要真实人声传 engine:"command" 和 engineCommand 命令模板（必须含 {out}）。',
        '不联网、不删文件、不改台词本；只写 output 目录。',
      ].join(''),
      parameters: {
        type: 'object',
        properties: {
          input: { type: 'string', description: '台词本文件或目录（.md/.txt 递归扫描）。相对路径按插件 cwd 解析。' },
          output: { type: 'string', description: '交付目录。不能等于输入；默认也不能在输入目录里面（要原地交付需 inPlace:true 且 layout:"stem"）。' },
          apply: { type: 'boolean', description: '默认 false（dry-run）。只有 true 才真正写文件。' },
          engine: { type: 'string', enum: ['formant', 'command'], description: 'formant=内置占位试听轨（默认）；command=外部 TTS 命令。' },
          engineCommand: { type: 'string', description: '外部命令模板，必须含 {out}；可用 {text} {character} {emotion} {voice} {lines} {chars}。按空格切 argv，不走 shell。' },
          voices: { type: 'string', description: 'voices.json 路径：按角色覆盖 pitch / rate / gain / formants / engineVoice。' },
          layout: { type: 'string', enum: ['mirror', 'stem'], description: 'mirror（默认）包目录名 = 原文件名含扩展名；stem 去掉扩展名。' },
          gapMs: { type: 'integer', description: '两句台词之间的静音毫秒，默认 300。' },
          sampleRate: { type: 'integer', description: '内置引擎采样率，默认 24000。外部引擎的采样率由 TTS 决定。' },
          include: { type: 'array', items: { type: 'string' }, description: '认哪些扩展名当台词本，默认 [".md", ".txt"]。' },
          strict: { type: 'boolean', description: '解析不出角色的行直接报错，而不是跳过。' },
          inPlace: { type: 'boolean', description: '允许输出目录落在输入目录里（需 layout:"stem"）。' },
        },
        required: ['input', 'output'],
        additionalProperties: false,
      },
      output: {
        schema: { type: 'object', description: '交付报告：mode、engine、sources、tracks（每轨绝对路径 + 时长 + RMS + 峰值）、sheets、plannedWrites、written、warnings、totals。' },
        render: function (args, value) {
          try {
            return [{ type: 'text', text: renderReportText(value, { maxList: 12 }) }]
          } catch (error) {
            return [{ type: 'text', text: '[dsh-dub-stage] 报告渲染失败：' + errorMessage(error) }]
          }
        },
      },
      isConcurrencySafe: function () { return false },
      presentCall: function (args) {
        const input = args !== null && typeof args === 'object' ? args.input : undefined
        return {
          card: 'generic',
          title: args !== null && typeof args === 'object' && args.apply === true ? 'dub_stage · 落盘' : 'dub_stage · dry-run',
          kind: 'other',
          rawInput: args,
          locations: typeof input === 'string' ? [{ path: input }] : undefined,
        }
      },
      execute: async function (args, exec) {
        try {
          return await execute(args, exec === undefined || exec === null ? undefined : exec.signal)
        } catch (error) {
          if (error instanceof StageError) {
            const suffix = error.details === undefined ? '' : ' ' + JSON.stringify(error.details)
            throw new Error('[dsh-dub-stage] ' + error.code + '：' + error.message + suffix)
          }
          throw new Error('[dsh-dub-stage] ' + errorMessage(error))
        }
      },
    })
  })

  async function handleState(req, res) {
    sendJson(res, 200, state())
  }

  async function handleRun(req, res, body) {
    const report = await execute(Object.assign({}, body, { apply: false }))
    sendJson(res, 200, {
      ok: true,
      report: report,
      state: state(),
    })
  }

  async function handleApply(req, res, body) {
    if (body.confirm !== true) {
      sendJson(res, 400, {
        ok: false,
        code: CODES.USAGE,
        error: '落盘需要显式确认：请求体里带 confirm:true',
      })
      return
    }
    const report = await execute(Object.assign({}, body, { apply: true }))
    sendJson(res, 200, { ok: true, report: report, state: state() })
  }

  ctx.effect(function () {
    let dispose
    try {
      dispose = ctx.webServer.register({
        kind: 'prefix',
        path: ROUTE,
        handler: async function (req, res) {
          try {
            if (!isLoopback(req)) return sendJson(res, 403, { ok: false, error: '只接受本机回环请求' })
            if (!sameOrigin(req)) return sendJson(res, 403, { ok: false, error: '跨站请求已拒绝' })
            const parts = segmentsOf(req.url)
            if (parts === null) return sendJson(res, 404, { ok: false, error: 'not found' })

            if (req.method === 'GET') {
              if (parts.length === 0 || (parts.length === 1 && parts[0] === 'state')) return await handleState(req, res)
              if (parts.length === 1 && parts[0] === 'health') {
                return sendJson(res, 200, { ok: true, name: name, version: info.version, engine: defaults.engine })
              }
              if (parts.length === 1 && parts[0] === 'latest') {
                if (latest === null) return sendJson(res, 404, { ok: false, error: '还没有跑过' })
                return sendJson(res, 200, latest)
              }
              if (parts.length === 1 && parts[0] === 'query') {
                const input = queryOf(req.url, 'input')
                const output = queryOf(req.url, 'output')
                if (input.length === 0 || output.length === 0) return sendJson(res, 400, { ok: false, error: 'input / output 都要给' })
                return sendJson(res, 200, { ok: true, dryRun: await execute({ input: input, output: output }) })
              }
              return sendJson(res, 404, { ok: false, error: 'unknown method' })
            }

            if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
            if (req.headers['x-dsh-dub-stage'] !== '1') {
              return sendJson(res, 403, { ok: false, error: '缺少 x-dsh-dub-stage: 1 请求标记' })
            }

            const body = await readBody(req)
            if (parts.length === 1 && parts[0] === 'run') return await handleRun(req, res, body)
            if (parts.length === 1 && parts[0] === 'apply') return await handleApply(req, res, body)
            if (parts.length === 1 && parts[0] === 'clear') {
              latest = null
              history.length = 0
              sendJson(res, 200, { ok: true })
              return
            }
            sendJson(res, 404, { ok: false, error: 'unknown method' })
          } catch (error) {
            const status = error instanceof StageError ? 400 : 500
            sendJson(res, status, {
              ok: false,
              code: error instanceof StageError ? error.code : 'INTERNAL',
              error: errorMessage(error),
            })
          }
        },
      })
      panelState = 'ok'
    } catch (error) {
      dispose = undefined
      panelState = 'unavailable'
      if (typeof console !== 'undefined' && console.warn) {
        console.warn('[dsh-dub-stage] 面板路由注册失败，面板不可用；dub_stage 工具仍然可用', error)
      }
    }
    return function () {
      panelState = 'unavailable'
      if (typeof dispose === 'function') dispose()
    }
  })
}

export const internals = {
  ROUTE: ROUTE,
  segmentsOf: segmentsOf,
  summaryEntry: summaryEntry,
  isLoopback: isLoopback,
  sameOrigin: sameOrigin,
  packageInfo: packageInfo,
}
