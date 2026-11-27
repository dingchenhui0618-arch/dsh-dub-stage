// 构建产物冒烟：用户装的是 lib/，所以 lib/ 本身也要能被加载。
// （CI 另外会检查 lib/ 与 src/ 是否一致；这里只证明产物可加载、契约没丢。）
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))

test('lib/index.js 导出合法的 host 插件', async () => {
  const host = await import(new URL('../lib/index.js', import.meta.url).href)
  assert.equal(host.name, 'dsh-dub-stage')
  assert.deepEqual(host.inject, ['webServer', 'tools'])
  assert.equal(typeof host.apply, 'function')
})

test('lib/client.js 能被 window.__ModuleLoader__ 加载', () => {
  const bundle = readFileSync(join(root, 'lib', 'client.js'), 'utf8')
  let captured
  global.window = {
    __ModuleLoader__: {
      load: function (options) { captured = options },
    },
  }
  try {
    new Function(bundle)()
  } finally {
    delete global.window
  }
  assert.equal(captured.id, 'dsh-dub-stage')
  assert.equal(typeof captured.factory, 'function')

  const React = {
    createElement: function (type, props) {
      return { type: type, props: props || {}, children: Array.prototype.slice.call(arguments, 2) }
    },
    useState: function (initial) { return [typeof initial === 'function' ? initial() : initial, function () {}] },
    useEffect: function () {},
  }
  const client = captured.factory(function (id) {
    if (id === 'react') return React
    throw new Error('client bundle required an unexpected module: ' + id)
  })
  assert.equal(client.name, 'dsh-dub-stage')
  assert.deepEqual(client.inject, ['slots'])
  assert.equal(client.__test.VIEW_ID, 'dub-stage')
  assert.equal(client.__test.VIEW_LABEL, '配音台')
})
