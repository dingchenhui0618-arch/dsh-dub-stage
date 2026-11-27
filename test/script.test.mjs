// 台词本解析：三种角色写法、场次、舞台指示、注释、未知情绪、strict。
import { strict as assert } from 'node:assert'
import test from 'node:test'
import { canonicalEmotion, isKnownEmotion, parseScript } from '../src/script.js'

test('方括号写法认出角色和情绪', () => {
  const parsed = parseScript('【林婉/愤怒】你到底把我的钱放哪儿去了？', { path: 'a.md' })
  assert.equal(parsed.lines.length, 1)
  assert.equal(parsed.lines[0].character, '林婉')
  assert.equal(parsed.lines[0].emotion, '愤怒')
  assert.equal(parsed.lines[0].emotionRaw, '愤怒')
  assert.equal(parsed.lines[0].text, '你到底把我的钱放哪儿去了？')
  assert.equal(parsed.lines[0].via, 'bracket')
})

test('方括号里没有情绪时归到中性', () => {
  const parsed = parseScript('【旁白】收银台的屏幕亮了一下。')
  assert.equal(parsed.lines[0].character, '旁白')
  assert.equal(parsed.lines[0].emotion, '中性')
  assert.equal(parsed.lines[0].emotionRaw, '')
})

test('括号加冒号写法认得情绪', () => {
  const parsed = parseScript('陈默（温柔）：加糖吗？')
  assert.equal(parsed.lines[0].character, '陈默')
  assert.equal(parsed.lines[0].emotion, '温柔')
  assert.equal(parsed.lines[0].via, 'paren')
})

test('括号里是表演提示而不是情绪时，提示单独记下、情绪归中性', () => {
  const parsed = parseScript('林婉（画外音）：三年前你说过会还的。')
  assert.equal(parsed.lines[0].character, '林婉')
  assert.equal(parsed.lines[0].tag, '画外音')
  assert.equal(parsed.lines[0].emotion, '中性')
})

test('纯冒号写法也认，但提示语不算角色', () => {
  const parsed = parseScript(['林婉：一杯热豆浆。', '注意：这一行不是台词', '说明：这一行也不是'].join('\n'))
  assert.equal(parsed.lines.length, 1)
  assert.equal(parsed.lines[0].character, '林婉')
  assert.equal(parsed.lines[0].via, 'colon')
  assert.equal(parsed.stats.unparsedLines, 2)
})

test('长的散文式「句子：」不会被误认成角色', () => {
  const parsed = parseScript('她站在原地想了很久很久，终于还是说出口：走吧。')
  assert.equal(parsed.lines.length, 0)
  assert.equal(parsed.stats.unparsedLines, 1)
})

test('场次标题、舞台指示、注释都跳过但不计入未解析', () => {
  const text = [
    '# 第 1 集 · 第 1 场 · 雨夜天台',
    '// 注释',
    '（雨点砸在铁皮上）',
    '【林婉/愤怒】你来了。',
    '## 第 1 场',
    '【陈默/冷漠】嗯。',
  ].join('\n')
  const parsed = parseScript(text)
  assert.equal(parsed.lines.length, 2)
  assert.equal(parsed.lines[0].scene, '第 1 集 · 第 1 场 · 雨夜天台')
  assert.equal(parsed.lines[1].scene, '第 1 场')
  assert.equal(parsed.stats.sceneLines, 2)
  assert.equal(parsed.stats.stageLines, 1)
  assert.equal(parsed.stats.commentLines, 1)
  assert.equal(parsed.stats.unparsedLines, 0)
  assert.equal(parsed.warnings.length, 0)
})

test('【场景：xxx】也当场景标题', () => {
  const parsed = parseScript('【场景：医院走廊】\n【林婉/嘲讽】你不是说不在乎吗。')
  assert.equal(parsed.lines[0].scene, '医院走廊')
})

test('认不出的情绪原样成轨，只发一条 warning', () => {
  const text = [
    '【林婉/狂热】现在你什么都有了。',
    '【林婉/狂热】你说话啊。',
    '【陈默/冷笑】所以呢。',
  ].join('\n')
  const parsed = parseScript(text)
  assert.deepEqual(parsed.lines.map((line) => line.emotion), ['狂热', '狂热', '嘲讽'])
  assert.equal(parsed.warnings.filter((warning) => /狂热/.test(warning.message)).length, 1)
  assert.equal(parsed.stats.characters.length, 2)
})

test('同义词归并成同一个情绪键', () => {
  assert.equal(canonicalEmotion('生气'), '愤怒')
  assert.equal(canonicalEmotion('平静'), '中性')
  assert.equal(canonicalEmotion('冷笑'), '嘲讽')
  assert.equal(canonicalEmotion('  '), '中性')
  assert.equal(canonicalEmotion('狂热'), '狂热')
  assert.equal(isKnownEmotion('狂热'), false)
  assert.equal(isKnownEmotion('愤怒'), true)
})

test('BOM 与 CRLF 不影响解析', () => {
  const parsed = parseScript('\uFEFF【林婉/愤怒】你来了。\r\n【陈默/冷漠】嗯。\r\n')
  assert.equal(parsed.lines.length, 2)
  assert.equal(parsed.lines[0].text, '你来了。')
  assert.equal(parsed.lines[1].text, '嗯。')
})

test('台词两端的引号会去掉，内部空白压成一个空格', () => {
  const parsed = parseScript('【林婉/愤怒】“你   到底想怎样？”')
  assert.equal(parsed.lines[0].text, '你 到底想怎样？')
})

test('角色名后面没有台词时发 warning 而不是造空轨', () => {
  const parsed = parseScript('【林婉/愤怒】\n【陈默/冷漠】嗯。')
  assert.equal(parsed.lines.length, 1)
  assert.equal(parsed.warnings.length, 1)
  assert.match(parsed.warnings[0].message, /没有台词/)
})

test('无法解析的行按行号聚合成一条 warning', () => {
  const parsed = parseScript(['随便一行', '再来一行', '【林婉/愤怒】你来了。'].join('\n'))
  assert.equal(parsed.lines.length, 1)
  assert.equal(parsed.stats.unparsedLines, 2)
  assert.equal(parsed.warnings.length, 1)
  assert.match(parsed.warnings[0].message, /有 2 行/)
  assert.match(parsed.warnings[0].message, /行 1、2/)
})

test('strict 模式遇到无法解析的行直接抛 STRICT_PARSE', () => {
  assert.throws(
    () => parseScript('随便一行\n【林婉/愤怒】你来了。', { strict: true, path: 'a.md' }),
    (error) => error.code === 'STRICT_PARSE' && /a\.md/.test(error.message) && error.unparsed.length === 1,
  )
})

test('空文件只发一条 warning，不抛异常', () => {
  const parsed = parseScript('')
  assert.equal(parsed.lines.length, 0)
  assert.equal(parsed.warnings.length, 1)
  assert.match(parsed.warnings[0].message, /空/)
})

test('解析结果里带角色和情绪的稳定顺序', () => {
  const parsed = parseScript(['【乙/愤怒】1', '【甲/冷漠】2', '【乙/悲伤】3'].join('\n'))
  assert.deepEqual(parsed.stats.characters, ['乙', '甲'])
  assert.deepEqual(parsed.stats.emotions, ['愤怒', '冷漠', '悲伤'])
})
