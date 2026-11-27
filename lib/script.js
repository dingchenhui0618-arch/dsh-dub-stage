// 台词本解析器。
//
// 短剧台词本没有统一格式，现场真正在用的至少有三种写法，这里都认：
//
//   【林婉/愤怒】你到底把我的钱放哪儿去了？      方括号：角色/情绪
//   林婉（愤怒）：你到底把我的钱放哪儿去了？      括号：角色（情绪）：
//   林婉：你到底把我的钱放哪儿去了？              冒号：角色：
//
// 另外认 Markdown 标题做场次（`## 第 3 场`）、`【场景：xxx】`、纯舞台指示行
// （整行被括号包住）、以及 `//` / `<!--` 注释。认不出来的行不会静静地丢掉：
// 会按行号聚合成一条 warning。
//
// 情绪先做同义词归并（"生气" 和 "愤怒" 合成一轨），再做「认不认识」的判定。
// 认不出的情绪不会被猜成某一种，而是原样成为它自己的轨，并在合成时按中性语调
// 处理、留一条 warning —— 这一层刻意不装作懂。

export const DEFAULT_EMOTION = '中性'

/** 情绪归并表：canonical -> 同义写法（写的时候按实际台词本的用词补）。 */
const ALIASES = {
  '中性': ['平静', '中性', '平淡', '正常', 'neutral', 'normal', 'calm'],
  '愤怒': ['愤怒', '生气', '恼怒', '怒', '暴怒', '发怒', '愤怒地', 'angry', 'rage'],
  '悲伤': ['悲伤', '难过', '伤心', '哭', '哭泣', '哭腔', '悲痛', 'sad', 'sorrow', 'crying'],
  '高兴': ['高兴', '开心', '喜悦', '愉快', '兴奋', '快乐', 'happy', 'joy', 'excited'],
  '恐惧': ['恐惧', '害怕', '惊恐', '慌张', '恐惧地', 'fear', 'afraid', 'scared'],
  '惊讶': ['惊讶', '震惊', '吃惊', '惊', 'surprise', 'surprised', 'shocked'],
  '嘲讽': ['嘲讽', '讥讽', '冷笑', '讽刺', '揶揄', 'sarcasm', 'sarcastic'],
  '温柔': ['温柔', '柔和', '轻声', '柔声', '低语', 'tender', 'soft', 'gentle'],
  '急切': ['急切', '焦急', '着急', '急促', '慌忙', 'urgent', 'anxious'],
  '冷漠': ['冷漠', '冷淡', '冰冷', '漠然', 'cold', 'indifferent'],
}

/** 归一化后的情绪键，顺序稳定（面板与报告按这个顺序展示）。 */
export const EMOTIONS = Object.keys(ALIASES)

const ALIAS_LOOKUP = new Map()
for (const [canonical, words] of Object.entries(ALIASES)) {
  for (const word of words) ALIAS_LOOKUP.set(normaliseKey(word), canonical)
}

function normaliseKey(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/[\s\u3000]/g, '')
    .toLowerCase()
}

/**
 * 把一个情绪写法归并成稳定的轨名。
 * 认不出来时原样返回（去空白），这样「狂热」「醉意」也各自成轨，不会被并进中性。
 */
export function canonicalEmotion(raw) {
  const key = normaliseKey(raw)
  if (key === '') return DEFAULT_EMOTION
  const known = ALIAS_LOOKUP.get(key)
  if (known !== undefined) return known
  return String(raw).trim()
}

/** 这个情绪是否在归并表里（决定要不要发「按中性语调处理」的 warning）。 */
export function isKnownEmotion(emotion) {
  return EMOTIONS.includes(emotion)
}

/** 括号里这些词是表演提示，不是情绪：`林婉（画外音）：……`。 */
const PERFORMANCE_TAGS = new Set(['画外音', '画外', '内心', '内心独白', '旁白', 'os', 'vo', 'v.o.', 'v.o'])

const SCENE_HEADING = /^#{1,6}\s+(.*)$/
const SCENE_BRACKET = /^【\s*场景\s*[：:]\s*([^】]+?)\s*】$/
const COMMENT_LINE = /^(\/\/|<!--|;;)/
const STAGE_ONLY = /^[（(\[][^（）()\[\]]*[）)\]]$/
const BRACKET_LINE = /^【\s*([^】]+?)\s*】\s*(.*)$/
const PAREN_LINE = /^([^：:（）()\[\]【】]{1,24}?)\s*[（(]\s*([^）)]*?)\s*[）)]\s*[：:]\s*(.*)$/
const COLON_LINE = /^([^：:（）()\[\]【】]{1,24}?)\s*[：:]\s*(.*)$/

// 「注意：……」「说明：……」这类不是台词，别把提示语当成角色。
const NOT_A_SPEAKER = new Set([
  '注意', '备注', '说明', '提示', '注', '例', '音效', '字幕', '标题', '时间', '地点',
  '人物', '场景', '道具', '服装', '镜头', '转场', '主题', '集数', '片名',
])

function looksLikeSpeaker(name) {
  const text = name.trim()
  if (text.length === 0 || text.length > 12) return false
  if (/[\s\u3000]/.test(text)) return false
  if (NOT_A_SPEAKER.has(text)) return false
  if (/[，。！？、；：""''《》…—]$/.test(text)) return false
  return true
}

function cleanText(text) {
  return String(text === undefined || text === null ? '' : text)
    .replace(/^[\s\u3000]+|[\s\u3000]+$/g, '')
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, '')
    .replace(/[\s\u3000]+/g, ' ')
}

function splitBracketHeader(header) {
  const parts = String(header).split(/[\/|｜]/)
  return { character: parts[0].trim(), emotion: (parts[1] || '').trim() }
}

/**
 * 解析一整份台词本。
 * @param {string} text 文件内容
 * @param {{path?: string, strict?: boolean}} [options]
 * @returns {{path: string, lines: object[], warnings: object[], stats: object}}
 */
export function parseScript(text, options) {
  const settings = options !== null && options !== undefined && typeof options === 'object' ? options : {}
  const sourcePath = typeof settings.path === 'string' ? settings.path : ''
  const strict = settings.strict === true

  const raw = String(text === undefined || text === null ? '' : text)
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')

  const lines = []
  const warnings = []
  const unparsed = []
  const unknownEmotions = new Map()
  let scene = ''
  let commentLines = 0
  let stageLines = 0
  let sceneLines = 0
  let blankLines = 0

  function warn(lineNumber, message) {
    warnings.push({ source: sourcePath, line: lineNumber, message: message })
  }

  function pushLine(lineNumber, character, emotionRaw, body, via, tag) {
    const name = String(character || '').trim()
    if (name.length === 0) {
      unparsed.push(lineNumber)
      return
    }
    const dialogue = cleanText(body)
    if (dialogue.length === 0) {
      warn(lineNumber, '角色「' + name + '」后面没有台词，已跳过')
      return
    }
    const emotion = canonicalEmotion(emotionRaw)
    if (!isKnownEmotion(emotion) && !unknownEmotions.has(emotion)) {
      unknownEmotions.set(emotion, lineNumber)
    }
    lines.push({
      line: lineNumber,
      scene: scene,
      character: name,
      emotion: emotion,
      emotionRaw: String(emotionRaw === undefined || emotionRaw === null ? '' : emotionRaw).trim(),
      text: dialogue,
      tag: tag || '',
      via: via,
    })
  }

  const rows = raw.split('\n')
  for (let index = 0; index < rows.length; index += 1) {
    const lineNumber = index + 1
    const trimmed = rows[index].trim()

    if (trimmed.length === 0) {
      blankLines += 1
      continue
    }
    if (COMMENT_LINE.test(trimmed)) {
      commentLines += 1
      continue
    }
    const heading = SCENE_HEADING.exec(trimmed)
    if (heading !== null) {
      scene = cleanText(heading[1])
      sceneLines += 1
      continue
    }
    const sceneBracket = SCENE_BRACKET.exec(trimmed)
    if (sceneBracket !== null) {
      scene = cleanText(sceneBracket[1])
      sceneLines += 1
      continue
    }
    if (STAGE_ONLY.test(trimmed)) {
      stageLines += 1
      continue
    }

    const bracket = BRACKET_LINE.exec(trimmed)
    if (bracket !== null) {
      const header = splitBracketHeader(bracket[1])
      pushLine(lineNumber, header.character, header.emotion, bracket[2], 'bracket', '')
      continue
    }

    const paren = PAREN_LINE.exec(trimmed)
    if (paren !== null && looksLikeSpeaker(paren[1])) {
      const inner = normaliseKey(paren[2])
      if (PERFORMANCE_TAGS.has(inner)) {
        pushLine(lineNumber, paren[1], '', paren[3], 'paren', String(paren[2]).trim())
      } else {
        pushLine(lineNumber, paren[1], paren[2], paren[3], 'paren', '')
      }
      continue
    }

    const colon = COLON_LINE.exec(trimmed)
    if (colon !== null && looksLikeSpeaker(colon[1])) {
      pushLine(lineNumber, colon[1], '', colon[2], 'colon', '')
      continue
    }

    unparsed.push(lineNumber)
  }

  for (const [emotion, lineNumber] of unknownEmotions) {
    warn(lineNumber, '情绪「' + emotion + '」不在内置语义表里：仍按它单独成轨，合成时按中性语调处理')
  }
  if (unparsed.length > 0) {
    const shown = unparsed.slice(0, 8).join('、')
    const suffix = unparsed.length > 8 ? ' 等' : ''
    warn(unparsed[0], '有 ' + unparsed.length + ' 行没有识别出角色，已跳过（行 ' + shown + suffix + '）')
  }
  if (strict && unparsed.length > 0) {
    const error = new Error('strict 模式：' + sourcePath + ' 有 ' + unparsed.length + ' 行无法解析')
    error.code = 'STRICT_PARSE'
    error.unparsed = unparsed
    throw error
  }
  if (raw.trim().length === 0) {
    warn(0, '文件是空的')
  }

  const characters = []
  const emotions = []
  for (const line of lines) {
    if (!characters.includes(line.character)) characters.push(line.character)
    if (!emotions.includes(line.emotion)) emotions.push(line.emotion)
  }

  return {
    path: sourcePath,
    scene: scene,
    lines: lines,
    warnings: warnings,
    stats: {
      totalLines: rows.length,
      dialogueLines: lines.length,
      blankLines: blankLines,
      commentLines: commentLines,
      sceneLines: sceneLines,
      stageLines: stageLines,
      unparsedLines: unparsed.length,
      characters: characters,
      emotions: emotions,
    },
  }
}

export const internals = {
  PAREN_LINE: PAREN_LINE,
  COLON_LINE: COLON_LINE,
  BRACKET_LINE: BRACKET_LINE,
  looksLikeSpeaker: looksLikeSpeaker,
  normaliseKey: normaliseKey,
}
