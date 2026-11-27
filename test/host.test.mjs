// Host half：工具注册、路由安全门、落盘确认、卸载。
import { strict as assert } from 'node:assert'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { apply } from '../src/host.js'
import { makeTempDir, writeFiles } from '../test-support/helpers.mjs'

function setup(options) {
  const settings = options || {}
  const config = settings.config || {}
  const routes = []
  const tools = []
  const disposers = []

  const ctx = {
    tools: {
      register(definition) {
        if (settings.toolsThrow === true) throw new Error('tools service unavailable')
        tools.push(definition)
        return function () {
          const index = tools.indexOf(definition)
          if (index >= 0) tools.splice(index, 1)
        }
      },
    },
    webServer: {
      register(route) {
        if (settings.routeThrows === true) throw new Error('webServer unavailable')
        routes.push(route)
        return function () {
          const index = routes.indexOf(route)
          if (index >= 0) routes.splice(index, 1)
        }
      },
    },
    effect(fn) {
      const disposer = fn()
      disposers.push(typeof disposer === 'function' ? disposer : function () {})
      return disposer
    },
    get() { return undefined },
  }

  apply(ctx, config)
  return {
    routes: routes,
    tools: tools,
    tool() {
      return tools.find(function (item) { return item.name === 'dub_stage' })
    },
    dispose() {
      const pending = disposers.splice(0)
      for (const dispose of pending) dispose()
    },
  }
}

function project() {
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

function request(host, spec) {
  const route = host.routes[0]
  assert.ok(route, 'route is registered')
  const handlers = {}
  let payload = ''
  const res = {
    statusCode: 200,
    headers: {},
    setHeader(name, value) { this.headers[name] = value },
    end(text) { payload = String(text) },
  }
  const req = {
    method: spec.method,
    url: spec.url,
    headers: spec.headers || {},
    socket: { remoteAddress: spec.remoteAddress || '127.0.0.1' },
    on(event, fn) { handlers[event] = fn },
    destroy() {},
  }
  const pending = Promise.resolve(route.handler(req, res))
  if (handlers.data !== undefined) handlers.data(spec.body === undefined ? '{}' : JSON.stringify(spec.body))
  if (handlers.end !== undefined) handlers.end()
  if (handlers.close !== undefined) handlers.close()
  return pending.then(function () {
    let json
    try {
      json = payload === '' ? undefined : JSON.parse(payload)
    } catch (error) {
      json = undefined
    }
    return { status: res.statusCode, json: json, text: payload }
  })
}

test('注册 dub_stage 工具，参数必填 input/output，输出带 render', () => {
  const host = setup()
  const tool = host.tool()
  assert.ok(tool)
  assert.equal(tool.parameters.required.includes('input'), true)
  assert.equal(tool.parameters.required.includes('output'), true)
  assert.equal(tool.parameters.properties.apply.type, 'boolean')
  assert.equal(tool.parameters.properties.engine.enum.includes('formant'), true)
  assert.equal(tool.output.schema.type, 'object')
  assert.equal(typeof tool.output.render, 'function')
  assert.equal(typeof tool.execute, 'function')
  assert.equal(tool.isConcurrencySafe(), false)
})

test('工具默认 dry-run：只返回路径，不写文件', async () => {
  const proj = project()
  const host = setup()
  const report = await host.tool().execute({ input: proj.input, output: proj.output }, {})
  assert.equal(report.mode, 'dry-run')
  assert.equal(existsSync(proj.output), false)
  assert.equal(report.written.length, 0)
  assert.ok(report.plannedWrites.some((path) => path.endsWith('林婉-愤怒.wav')))
  const text = host.tool().output.render({}, report)[0].text
  assert.match(text, /dry-run/)
  assert.match(text, /林婉-愤怒\.wav/)
})

test('工具 apply:true 才写，写出来的目录与原始文件名一致', async () => {
  const proj = project()
  const host = setup()
  const report = await host.tool().execute({ input: proj.input, output: proj.output, apply: true }, {})
  assert.equal(report.mode, 'applied')
  assert.equal(existsSync(join(proj.output, 'S01', 'E01', '第1集.md', '林婉-愤怒.wav')), true)
  assert.equal(report.written.length, 3)
})

test('工具错误加上 [dsh-dub-stage] 前缀与错误码', async () => {
  const host = setup()
  await assert.rejects(
    host.tool().execute({ input: join(makeTempDir(), 'nope'), output: join(makeTempDir(), 'out') }, {}),
    (error) => /\[dsh-dub-stage\] INPUT_MISSING/.test(error.message),
  )
})

test('allowEngineCommand:false 时工具拒绝外部命令引擎', async () => {
  const proj = project()
  const host = setup({ config: { allowEngineCommand: false } })
  await assert.rejects(
    host.tool().execute({
      input: proj.input,
      output: proj.output,
      engine: 'command',
      engineCommand: '"' + process.execPath + '" -e "0" "{out}"',
    }, {}),
    (error) => /allowEngineCommand:false/.test(error.message),
  )
})

test('GET /state 返回版本、默认值与空历史', async () => {
  const host = setup()
  const response = await request(host, { method: 'GET', url: '/dsh-dub-stage/state' })
  assert.equal(response.status, 200)
  assert.equal(response.json.ok, true)
  assert.equal(response.json.name, 'dsh-dub-stage')
  assert.equal(response.json.defaults.engine, 'formant')
  assert.equal(response.json.latest, null)
  assert.deepEqual(response.json.history, [])
  assert.equal(response.json.safety.dryRunByDefault, true)
  assert.equal(response.json.panel, 'ok')
})

test('GET /health 是给脚本探活用的小接口', async () => {
  const host = setup()
  const response = await request(host, { method: 'GET', url: '/dsh-dub-stage/health' })
  assert.equal(response.status, 200)
  assert.equal(response.json.ok, true)
  assert.equal(response.json.name, 'dsh-dub-stage')
})

test('POST 缺请求标记 -> 403', async () => {
  const host = setup()
  const response = await request(host, {
    method: 'POST',
    url: '/dsh-dub-stage/run',
    body: { input: 'a', output: 'b' },
  })
  assert.equal(response.status, 403)
  assert.match(response.json.error, /x-dsh-dub-stage/)
})

test('POST /run 是 dry-run，返回报告并记进 state', async () => {
  const proj = project()
  const host = setup()
  const response = await request(host, {
    method: 'POST',
    url: '/dsh-dub-stage/run',
    headers: { 'x-dsh-dub-stage': '1' },
    body: { input: proj.input, output: proj.output },
  })
  assert.equal(response.status, 200)
  assert.equal(response.json.report.mode, 'dry-run')
  assert.equal(response.json.state.latest.mode, 'dry-run')
  assert.equal(response.json.state.stats.dryRuns, 1)
  assert.equal(response.json.state.history.length, 1)
  assert.equal(existsSync(proj.output), false)
})

test('POST /apply 没有 confirm 不落盘', async () => {
  const proj = project()
  const host = setup()
  const response = await request(host, {
    method: 'POST',
    url: '/dsh-dub-stage/apply',
    headers: { 'x-dsh-dub-stage': '1' },
    body: { input: proj.input, output: proj.output },
  })
  assert.equal(response.status, 400)
  assert.match(response.json.error, /confirm/)
  assert.equal(existsSync(proj.output), false)
})

test('POST /apply 带 confirm 才写，并记进 state', async () => {
  const proj = project()
  const host = setup()
  const response = await request(host, {
    method: 'POST',
    url: '/dsh-dub-stage/apply',
    headers: { 'x-dsh-dub-stage': '1' },
    body: { input: proj.input, output: proj.output, confirm: true },
  })
  assert.equal(response.status, 200)
  assert.equal(response.json.report.mode, 'applied')
  assert.equal(response.json.state.stats.applied, 1)
  assert.equal(existsSync(join(proj.output, 'S01', 'E01', '第1集.md', '陈默-冷漠.wav')), true)
})

test('报错以 400 + code 返回，而不是 500', async () => {
  const host = setup()
  const response = await request(host, {
    method: 'POST',
    url: '/dsh-dub-stage/run',
    headers: { 'x-dsh-dub-stage': '1' },
    body: { input: join(makeTempDir(), 'nope'), output: join(makeTempDir(), 'o') },
  })
  assert.equal(response.status, 400)
  assert.equal(response.json.code, 'INPUT_MISSING')
})

test('非本机回环来源 -> 403', async () => {
  const host = setup()
  const response = await request(host, {
    method: 'GET',
    url: '/dsh-dub-stage/state',
    remoteAddress: '10.1.2.3',
  })
  assert.equal(response.status, 403)
  assert.match(response.json.error, /本机回环/)
})

test('跨站 Origin -> 403', async () => {
  const host = setup()
  const response = await request(host, {
    method: 'GET',
    url: '/dsh-dub-stage/state',
    headers: { origin: 'https://evil.example' },
  })
  assert.equal(response.status, 403)
  assert.match(response.json.error, /跨站/)
})

test('clear 只清内存记录', async () => {
  const proj = project()
  const host = setup()
  await request(host, {
    method: 'POST',
    url: '/dsh-dub-stage/run',
    headers: { 'x-dsh-dub-stage': '1' },
    body: { input: proj.input, output: proj.output },
  })
  const cleared = await request(host, {
    method: 'POST',
    url: '/dsh-dub-stage/clear',
    headers: { 'x-dsh-dub-stage': '1' },
    body: {},
  })
  assert.equal(cleared.status, 200)
  const state = await request(host, { method: 'GET', url: '/dsh-dub-stage/state' })
  assert.equal(state.json.latest, null)
  assert.equal(state.json.history.length, 0)
  assert.equal(state.json.stats.runs, 1, '计数不归零')
})

test('卸载后工具与路由都消失', () => {
  const host = setup()
  assert.equal(host.tools.length, 1)
  assert.equal(host.routes.length, 1)
  host.dispose()
  assert.equal(host.tools.length, 0)
  assert.equal(host.routes.length, 0)
})

test('webServer 注册失败不影响工具', async () => {
  const proj = project()
  const host = setup({ routeThrows: true })
  assert.equal(host.routes.length, 0)
  const report = await host.tool().execute({ input: proj.input, output: proj.output }, {})
  assert.equal(report.mode, 'dry-run')
})

test('tools 注册失败是可见的（核心能力不能静默消失）', () => {
  assert.throws(() => setup({ toolsThrow: true }), /tools service unavailable/)
})

test('失败的运行计入 state.stats.failed', async () => {
  const host = setup()
  await assert.rejects(
    host.tool().execute({ input: join(makeTempDir(), 'nope'), output: join(makeTempDir(), 'o') }, {}),
    (error) => /INPUT_MISSING/.test(error.message),
  )
  const state = await request(host, { method: 'GET', url: '/dsh-dub-stage/state' })
  assert.equal(state.json.stats.failed, 1)
  assert.equal(state.json.stats.runs, 0)
})

test('GET /latest 在没跑过时返回 404', async () => {
  const host = setup()
  const response = await request(host, { method: 'GET', url: '/dsh-dub-stage/latest' })
  assert.equal(response.status, 404)
})
