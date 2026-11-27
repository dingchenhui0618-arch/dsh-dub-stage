// 一个错误类型，带稳定的 code，方便 CLI 映射退出码、面板显示原因。
// 所有 code 都是大写短横线形式，测试直接钉 code 而不是钉文案。

export class StageError extends Error {
  constructor(code, message, details) {
    super(message)
    this.name = 'StageError'
    this.code = code
    if (details !== undefined) this.details = details
  }
}

export const CODES = {
  USAGE: 'USAGE',
  INPUT_MISSING: 'INPUT_MISSING',
  INPUT_EMPTY: 'INPUT_EMPTY',
  OUTPUT_REQUIRED: 'OUTPUT_REQUIRED',
  OUTPUT_INSIDE_INPUT: 'OUTPUT_INSIDE_INPUT',
  OUTPUT_SAME_AS_INPUT: 'OUTPUT_SAME_AS_INPUT',
  NO_DIALOGUE: 'NO_DIALOGUE',
  STRICT_PARSE: 'STRICT_PARSE',
  VOICES_INVALID: 'VOICES_INVALID',
  ENGINE_UNKNOWN: 'ENGINE_UNKNOWN',
  ENGINE_TEMPLATE: 'ENGINE_TEMPLATE',
  ENGINE_TARGET: 'ENGINE_TARGET',
  ENGINE_SPAWN: 'ENGINE_SPAWN',
  ENGINE_FAILED: 'ENGINE_FAILED',
  ENGINE_NO_OUTPUT: 'ENGINE_NO_OUTPUT',
  ENGINE_BAD_WAV: 'ENGINE_BAD_WAV',
  WRITE_FAILED: 'WRITE_FAILED',
  ESCAPES_OUTPUT: 'ESCAPES_OUTPUT',
  REPORT_NEEDS_APPLY: 'REPORT_NEEDS_APPLY',
}
