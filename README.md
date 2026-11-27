# dsh-dub-stage

[![CI](https://github.com/dingchenhui0618-arch/dsh-dub-stage/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/dingchenhui0618-arch/dsh-dub-stage/actions/workflows/ci.yml)
[![license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

给 DeepSeek Harness 的**短剧配音交付台**：把一个台词本文件或一整棵台词本目录，按「角色 × 情绪」拆成多条音轨，保留原始文件名、扩展名与目录结构，默认只 dry-run 并打印将要写入的绝对路径，**必须显式 `--apply` 才落盘**，同时给出每一轨的时长与响度统计。

> 生态里的语音插件都在「和 agent 实时说话」那一侧；这一步（台词本 → 分角色音轨的批量交付）现在只能靠外部工具手工做。这个插件补的就是那一格。

## 为什么要有它

短剧后期真正耗时的不是「生成一段语音」，而是**把一集几十句台词按角色和情绪拆好、命名对、目录别乱、每轨的电平能看**。现在要么在 TTS 网页上一段段点，要么写一次性脚本，交付时文件名和目录全丢了。

dsh-dub-stage 把这一步做成可复核的批处理：

- 一次扫一整棵树（`S01/E01/...`），输出逐段镜像，**任何一条轨都能反查到它来自哪个台词本**；
- 默认 dry-run：先看「将来会写到哪些绝对路径、每轨多长、电平多少」，确认后才 `--apply`；
- 落盘是原子的（先写 `.part` 再改名），失败不留半截文件；
- 不联网、不删文件、不动台词本。

## 工作流

```
台词本 ──解析──> 角色/情绪台词行 ──分组──> 每角色×情绪一条轨 ──渲染──> 统计 + （dry-run 路径 | apply 落盘）
```

## 安装

```sh
dsh plugin --profile <你的 profile> add github:dingchenhui0618-arch/dsh-dub-stage
```

装好后重启 DSH，对话视图里多一个「配音台」Tab，模型也会多一个 `dub_stage` 工具。

不想装插件也能单独跑 CLI：

```sh
node bin/dub-stage.mjs --in D:\drama\台词本 --out D:\drama\交付 --apply
```

（插件是零依赖构建的；`lib/` 已入库，装的时候不需要任何构建脚本。）

## 台词本格式

一个文件就是一场或一集，三种角色写法都认：

```markdown
# 第 1 集 · 第 1 场 · 雨夜天台

// 注释行会被跳过

【林婉/愤怒】陈默，你到底把我的钱放哪儿去了？
【陈默/冷漠】我不知道你在说什么。
（雨点砸在铁皮上）                      ← 纯舞台指示，跳过
林婉（画外音）：三年前你说过会还的。      ← 括号里是表演提示，不是情绪
陈默：那时候我什么都没有。                ← 冒号写法，情绪按「中性」
```

- **情绪先归并同义词**：`生气 / 愤怒 / 怒` 合成一轨「愤怒」，`平静 / 中性 / neutral` 合成「中性」，共 10 个内置情绪键（见 `src/script.js`）。
- **认不出的情绪不猜**：`【林婉/狂热】` 会单独成一条「狂热」轨，合成时按中性韵律处理，并留一条 warning。它不会被悄悄并进别的情绪，也不会被当成已知情绪。
- 场次用 Markdown 标题或 `【场景：医院走廊】`；`//`、`<!--`、`;;` 开头是注释；整行被括号包住的算舞台指示。
- 认不出的行不会静静消失：按行号聚合成一条 warning；加 `--strict` 则直接报错。

## 输出布局（这就是「保留原始文件名、扩展名与目录结构」）

每个台词本变成一个**交付包**，包目录名就是原文件名（含扩展名），目录逐段镜像：

```
in/S01/E01/第1集-第1场.md
in/S01/E01/第1集-第2场.txt

out/S01/E01/第1集-第1场.md/            ← 目录名 = 原文件名（含扩展名）
out/S01/E01/第1集-第1场.md/林婉-愤怒.wav
out/S01/E01/第1集-第1场.md/陈默-冷漠.wav
out/S01/E01/第1集-第1场.md/_index.md   ← 交付单：角色/情绪/时长/响度/台词行号/源文件
out/S01/E01/第1集-第2场.txt/...
```

- 相对目录逐段镜像，多集不会压平到同一个目录。
- 原始文件名的每一段（含扩展名）逐字保留在包目录名里；`--layout stem` 去掉扩展名（更好看，但信息量少一截）。
- 轨文件是 `<角色>-<情绪>.wav`，非法字符替换为 `_`，重名自动加 `-2` 后缀并留 warning。
- 两个台词本清洗后落到同一个包目录名时（例如 stem 布局下的 `A.md` / `A.txt`），第二个包目录自动加 `-2` 后缀并留 warning，不会静默互相覆盖。
- 输出目录**不能等于输入**；默认也不能在输入目录里面。确实要原地交付就加 `--in-place --layout stem`（`mirror` 会创建与源文件同名的目录，同一目录下不能同时有同名文件与目录，所以不允许）。
- 重复落盘不会删你目录里的旧文件；计划外的 wav 会变成 warning 列出来。

## dry-run 与 `--apply`

**默认就是 dry-run**：解析、分轨、渲染到内存，打印每一条轨的**绝对路径**、时长、RMS、峰值，一个字节都不写。

- 只有 `apply: true` / `--apply` 才落盘；写 `<目标>.part` 校验通过后 rename 覆盖，失败会删掉 `.part`。dry-run 不写、也不删任何文件（包括上一次留下的 `.part`）。
- `--report <文件>` 会写文件，所以**必须同时给 `--apply`**，否则报错。
- 内置引擎在 dry-run 里也会真的合成（纯 CPU、无副作用），所以统计是**量出来的**，不是估的。
- 外部命令引擎在 dry-run 里**不执行**（执行即副作用），那一轮统计会标 `estimated: true`，落盘后才有真实数字。

## 统计口径

每轨都带：

| 字段 | 含义 |
| --- | --- |
| `durationMs` | 帧数 / 采样率 |
| `peakDbfs` | 整轨绝对值峰值（0 dBFS = 数字满刻度） |
| `rmsDbfs` | 整轨均方根电平 |
| `loudnessDbfs` | **取 `rmsDbfs`**，没有做 BS.1770 K 加权，**不等同 LUFS** |
| `crestDb` | 峰值与 RMS 之差（看动态） |
| `silenceRatio` | 50 ms 窗口里低于 −50 dBFS 的比例 |
| `clipped` | 达到满刻度的采样数 |

全静音轨的峰值/RMS 是 `null`，不是 `-Infinity`——报告要能原样写进 JSON。要拿去对平台 −14 LUFS 的，请用真正的响度表再量一遍。

## 两个引擎

### `formant`（默认，离线）

内置的**占位试听轨**：把每个字变成带声调轮廓的浊音音节，用角色音高 + 三个共振峰 + 情绪语速/力度/音高曲线拼出来。它**不是语音合成，听不出字**，但能听出「谁在什么情绪下说了多长一句」。用途：先把分轨、命名、目录结构和统计跑通，以及真实 TTS 不可用时交付一版可对位的占位轨。确定性：同一轨跑两次逐字节相同。

### `command`（接你自己的 TTS）

```sh
--engine command \
--engine-command "mytts --text {text} --voice {voice} --emotion {emotion} --out {out}"
```

- 模板按空格切成 argv，**不经过 shell**（没有管道、通配符、`&&`）；带空格的台词作为单个参数传入。
- 占位符：`{text} {character} {emotion} {voice} {out} {lines} {chars}`。**`{out}` 必须出现**——插件从那里读回 WAV 量真实时长与响度。
- 读回支持 PCM 8/16/24/32-bit、float 32/64-bit、多声道下混；产物**不重新编码**，44.1 kHz 立体声就保持原样，报告里照实写采样率/声道/位深。
- 部署方可以在插件 config 里设 `allowEngineCommand: false` 关掉这条路（届时工具和面板都不能传命令模板）。

## 面板

对话视图 →「配音台」：填输入/输出、选引擎、先点「试跑」看路径与统计，再点两次「确认落盘」。

![配音台：一次真实 dry-run 的报告（16 轨，3 个台词本）](docs/panel.png)

面板只是把工具跑出来的报告显示出来；落盘按钮是两步的，`POST /apply` 必须带 `confirm:true`，路由只接受本机回环请求。

## 工具参数（`dub_stage`）

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| `input` | 必填 | 台词本文件或目录（`.md` / `.txt` 递归） |
| `output` | 必填 | 交付目录，不能等于输入 |
| `apply` | `false` | 只有 `true` 才写文件 |
| `engine` | `formant` | `formant` / `command` |
| `engineCommand` | — | 外部命令模板，必须含 `{out}` |
| `voices` | — | `voices.json`：按角色覆盖 `pitch / rate / gain / formants / engineVoice` |
| `layout` | `mirror` | `mirror` / `stem` |
| `gapMs` | `300` | 台词之间的静音 |
| `sampleRate` | `24000` | 内置引擎采样率（外部引擎由 TTS 决定） |
| `include` | `[".md",".txt"]` | 认哪些扩展名 |
| `strict` | `false` | 解析不出的行直接报错 |
| `inPlace` | `false` | 允许输出落在输入里（需 `layout:"stem"`） |

`voices.json` 示例：

```json
{
  "林婉": { "pitch": 238, "rate": 1.03, "formants": [780, 1320, 2760], "engineVoice": "zh-CN-XiaoxiaoNeural" }
}
```

没被点名的字段仍由角色名哈希决定，所以音色可复现、可 diff。

## 它不做什么（重要）

- **不内置真实 TTS**。默认引擎是占位试听轨；真实人声要你接自己的 TTS。塞一个离线模型进来只会变成「看起来能出声、实际不能用」的假承诺。
- **不做语音转写 / 字幕对齐 / 视频剪辑**。它只负责「台词本 → 分角色音轨 + 统计」这一段。
- **不认 MP3 / AAC 作为输入**，也不把产物转成它们（那需要编码器，宁可不支持也不在无损交付上撒谎）。
- **不自动删除旧轨**。重复落盘时旧文件保留，只在报告里提示。
- **不是专业响度表**。`loudnessDbfs` 是 RMS，不是 LUFS。
- **不判断演得好不好**。它保证的是拆分、命名、目录、电平可复核，不是配音质量。

## 开发

```sh
node scripts/build.mjs   # 零依赖构建，产出 lib/（src/ 改完必须重新 build）
node --test              # 146 个测试
node scripts/preview-panel.mjs          # 用真实 dry-run 的报告渲染面板预览
node scripts/screenshot.mjs docs/panel-preview.html docs/panel.png 1048
node scripts/preflight.mjs              # 推送前三步检查：密钥扫描 / .gitignore / 无关文件（CI 也跑密钥扫描）
```

测试覆盖：`script` 解析、`voices` 音色、`plan` 分轨与路径、`wav` 编解码、`stats` 统计口径、`synth` 合成确定性、`stage` dry-run/落盘/路径安全、`engine` 命令模板与失败路径、`cli` 退出码、`host` 工具与路由安全门、`client` 视图契约、`build` 产物冒烟。`lib/` 是构建产物，CI 会检查它与 `src/` 一致。

验证到什么程度：CLI 与 `runStage` 是在真实文件系统上跑的（本机 Windows + CI 的 ubuntu/windows）；`host` 的工具与路由用假 `ctx` 验证（鉴权门、`confirm` 门、`stats.failed`），**没有**在本机 DSH 宿主里装成插件端到端点一遍；`docs/panel.png` 是真实 client 源码 + 真实 dry-run 报告渲染出来的整页面板，不是设计稿。

## 参考与不同

- 插件骨架（零依赖构建、`cordis.patch.yml`、host/client 双半区、README、测试结构）照抄本机自己的 `dsh-warden`，没有搬运第三方代码。
- 面板静态预览与 CDP 截图的做法，参考了本机自己的 `dsh-split-proof`（同样是「加载真实 client 源码 + React shim + 无头 Chrome 整页截图」）。
- 日报里给的证据是一条**实时语音通话**方向的插件（`crease123/voice-call`）。本仓库没有核实它的实现，也没有基于它改；本插件面向**离线批处理交付**，工作流不同。这条证据只说明「语音插件都在实时对话那一侧」这个空缺。

## License

MIT
