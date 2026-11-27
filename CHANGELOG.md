# Changelog

## 0.1.0

首个版本：

- `dub_stage` 工具 + 「配音台」面板：台词本（单个文件或目录树）→ 按「角色 × 情绪」拆轨。
- 三种台词本写法（`【角色/情绪】`、`角色（情绪）：`、`角色：`）、场次、舞台指示、注释；
  情绪同义词归并；认不出的情绪单独成轨并按中性韵律处理，留 warning。
- 输出保留原始文件名、扩展名与目录结构：每个台词本变成一个包目录（目录名 = 原文件名含
  扩展名），目录逐段镜像；包内每轨 `<角色>-<情绪>.wav` + `_index.md` 交付单。
- **默认 dry-run**：打印每一条轨将要写入的绝对路径与时长/RMS/峰值，一个字节都不写；
  必须显式 `--apply`（或工具参数 `apply:true`）才落盘，写 `.part` 再原子改名。
- 每轨统计：时长、峰值 dBFS、RMS dBFS、loudnessDbfs（= RMS，非 LUFS）、crest、静音占比、削波数。
- 两个引擎：内置离线占位试听轨（确定性共振峰合成）与外部命令引擎（接任意 TTS CLI，
  `{out}` 必须有；读回 WAV 量真实统计，不重新编码）。
- `voices.json` 按角色覆盖 pitch / rate / gain / formants / engineVoice。
- CLI（`bin/dub-stage.mjs`）与 DSH 插件共用同一套编排；退出码 0/2/3 分开「跑通 / 参数或
  IO 错 / 没解析出台词」。
- 面板落盘两步确认；路由只接受回环 + 同源 + `x-dsh-dub-stage: 1`。
- 零依赖构建（`scripts/build.mjs`）、`cordis.patch.yml`、host/client 双半区、CI（ubuntu +
  windows × node 22/24，含密钥扫描与 CLI smoke）。
- 测试 144 个：解析、音色、分轨与路径、WAV 编解码、统计口径、合成确定性、dry-run/落盘/
  路径安全、命令模板与失败路径、CLI 退出码、host 工具与路由、client 视图。
