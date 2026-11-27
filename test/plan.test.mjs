// 分轨计划：分组、目录镜像、命名清洗、冲突后缀、音色覆盖。
import { strict as assert } from 'node:assert'
import test from 'node:test'
import { buildPlan, packageDirName, sanitizeComponent } from '../src/plan.js'
import { parseScript } from '../src/script.js'

function planOf(files, options) {
  const sources = Object.entries(files).map(function ([path, text]) {
    return { path: path, parsed: parseScript(text, { path: path }) }
  })
  return buildPlan(sources, options)
}

test('按角色 + 情绪分组，顺序是首次出现顺序', () => {
  const plan = planOf({
    'S01/E01/a.md': [
      '【林婉/愤怒】一',
      '【陈默/冷漠】二',
      '【林婉/愤怒】三',
      '【林婉/中性】四',
    ].join('\n'),
  })
  assert.equal(plan.tracks.length, 3)
  assert.deepEqual(plan.tracks.map((track) => track.character + '/' + track.emotion), ['林婉/愤怒', '陈默/冷漠', '林婉/中性'])
  assert.equal(plan.tracks[0].lineCount, 2)
  assert.deepEqual(plan.tracks[0].lines.map((line) => line.text), ['一', '三'])
})

test('输出路径逐段镜像，包目录名 = 原文件名含扩展名', () => {
  const plan = planOf({
    'S01/E01/第1集-第1场.md': '【林婉/愤怒】你来了。',
    'S02/第3集.txt': '【陈默/冷漠】嗯。',
  })
  assert.equal(plan.tracks[0].relPath, 'S01/E01/第1集-第1场.md/林婉-愤怒.wav')
  assert.equal(plan.packages[0].sheetRelPath, 'S01/E01/第1集-第1场.md/_index.md')
  assert.equal(plan.tracks[1].relPath, 'S02/第3集.txt/陈默-冷漠.wav')
  assert.equal(plan.layout, 'mirror')
})

test('layout=stem 去掉包目录名里的扩展名', () => {
  const plan = planOf({ 'S01/a.md': '【林婉/愤怒】你来了。' }, { layout: 'stem' })
  assert.equal(plan.tracks[0].relPath, 'S01/a/林婉-愤怒.wav')
  assert.equal(plan.layout, 'stem')
})

test('顶层文件的包目录不在前面多一个斜杠', () => {
  const plan = planOf({ 'a.md': '【林婉/愤怒】你来了。' })
  assert.equal(plan.tracks[0].relPath, 'a.md/林婉-愤怒.wav')
})

test('文件名清洗：非法字符换下划线，保留点号', () => {
  assert.equal(sanitizeComponent('a:b*c?.md'), 'a_b_c_.md')
  assert.equal(sanitizeComponent('  第1集  '), '第1集')
  assert.equal(sanitizeComponent('...'), '未命名')
  assert.equal(sanitizeComponent(''), '未命名')
  assert.equal(packageDirName('S01/E01/第1集.md', 'mirror'), '第1集.md')
  assert.equal(packageDirName('S01/E01/第1集.md', 'stem'), '第1集')
})

test('清洗后同名的两条轨自动加后缀，并留 warning', () => {
  const source = {
    path: 'a.md',
    parsed: {
      lines: [
        { line: 1, scene: '', character: 'A:B', emotion: '愤怒', emotionRaw: '愤怒', text: '一', tag: '', via: 'bracket' },
        { line: 2, scene: '', character: 'A?B', emotion: '愤怒', emotionRaw: '愤怒', text: '二', tag: '', via: 'bracket' },
      ],
      warnings: [],
      stats: { dialogueLines: 2 },
    },
  }
  const plan = buildPlan([source], {})
  assert.deepEqual(plan.tracks.map((track) => track.fileName), ['A_B-愤怒.wav', 'A_B-愤怒-2.wav'])
  assert.equal(plan.warnings.length, 1)
  assert.match(plan.warnings[0].message, /同名/)
})

test('原文件名含非法字符时包目录名被替换并留 warning', () => {
  const plan = planOf({ 'S01/a:b.md': '【林婉/愤怒】你来了。' })
  assert.equal(plan.packages[0].packageName, 'a_b.md')
  assert.equal(plan.warnings.length, 1)
  assert.match(plan.warnings[0].message, /包目录名已替换/)
  assert.match(plan.warnings[0].message, /文件系统不允许的字符/)
})

test('只是连续空白被折叠时，warning 不诬陷成非法字符', () => {
  const plan = planOf({ 'S01/a  b.md': '【林婉/愤怒】你来了。' })
  assert.equal(plan.packages[0].packageName, 'a b.md')
  assert.equal(plan.warnings.length, 1)
  assert.match(plan.warnings[0].message, /连续空白/)
  assert.doesNotMatch(plan.warnings[0].message, /不允许的字符/)
})

test('voices 覆盖生效，非法覆盖的 warning 收到计划里', () => {
  const plan = planOf(
    { 'a.md': '【林婉/愤怒】你来了。' },
    { voices: new Map([['林婉', { pitch: 300, rate: 99 }]]), voicesPath: 'voices.json' },
  )
  assert.equal(plan.tracks[0].voice.pitchHz, 300)
  assert.ok(plan.warnings.some((warning) => /rate 不在/.test(warning.message)))
})

test('一条台词都没有时计划为空，但保留台词本计数', () => {
  const plan = planOf({ 'a.md': '（只是舞台指示）' })
  assert.equal(plan.tracks.length, 0)
  assert.equal(plan.packages.length, 1)
  assert.equal(plan.totals.sources, 1)
  assert.equal(plan.totals.tracks, 0)
})

test('两个台词本映射到同一个包目录名时加后缀，不互相覆盖', () => {
  const plan = planOf({
    'S01/第1集  第1场.md': '【林婉/愤怒】一',
    'S01/第1集 第1场.md': '【陈默/冷漠】二',
  })
  assert.equal(plan.packages.length, 2)
  assert.notEqual(plan.packages[0].packageRel, plan.packages[1].packageRel)
  assert.equal(plan.packages[1].packageName, '第1集 第1场-2.md')
  assert.ok(plan.warnings.some((warning) => /包目录名/.test(warning.message)))
  assert.equal(new Set(plan.tracks.map((track) => track.relPath)).size, plan.tracks.length)
})

test('stem 布局下 A.md 与 A.txt 也加后缀', () => {
  const plan = planOf({ 'A.md': '【林婉/愤怒】一', 'A.txt': '【陈默/冷漠】二' }, { layout: 'stem' })
  assert.deepEqual(plan.packages.map((pack) => pack.packageName), ['A', 'A-2'])
  assert.deepEqual(plan.tracks.map((track) => track.relPath), ['A/林婉-愤怒.wav', 'A-2/陈默-冷漠.wav'])
  assert.ok(plan.warnings.some((warning) => /以免互相覆盖/.test(warning.message)))
})

test('轨 id 在同一份报告里唯一', () => {
  const plan = planOf({
    'a.md': '【林婉/愤怒】一\n【陈默/冷漠】二',
    'b.md': '【林婉/愤怒】三',
  })
  const ids = plan.tracks.map((track) => track.id)
  assert.equal(new Set(ids).size, ids.length)
  assert.ok(ids[0].startsWith('a.md::'))
  assert.ok(ids[2].startsWith('b.md::'))
})

test('总计里含音频轨的台词数与角色数', () => {
  const plan = planOf({
    'a.md': '【林婉/愤怒】一\n【林婉/悲伤】二\n【陈默/冷漠】三',
  })
  assert.equal(plan.totals.tracks, 3)
  assert.equal(plan.totals.lines, 3)
  assert.equal(plan.totals.characters, 2)
})
