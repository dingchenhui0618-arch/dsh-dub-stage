# 安全模型 / Security model

This document explains what **dsh-dub-stage** reads, writes, executes, and what it deliberately
does not do. It was read from `src/host.js`, `src/stage.js`, `src/engine.js` and `src/wav.js`.
**If this document and the code disagree, the code is right and this document is a bug.**

> 一句话：这是一个**批处理交付工具**，不是沙箱。它读你给的台词本、只往你给的输出目录
> 写 WAV 和交付单、默认不写任何东西；如果你用 `--engine command`，它会以当前进程权限
> 执行你给的那条命令。不联网、不收集遥测、不碰凭据。

## 信任边界

插件跑在 DSH 宿主进程里，对外只有两个面：

| 表面 | 谁在用 | 鉴权 |
| --- | --- | --- |
| `dub_stage` 工具（`ctx.tools.register`） | 模型 / 会话 | 沿用 DSH 的工具审批链路；插件自己不再问 |
| `/dsh-dub-stage` 路由（`ctx.webServer.register`） | 「配音台」面板 / 本机浏览器 | 只接受回环来源 + 同源；POST 还要 `x-dsh-dub-stage: 1` |

它**不开端口**。路由的动作只有：`GET state/health/latest/query`、`POST run`（强制 dry-run）、
`POST apply`（必须 `confirm:true`）、`POST clear`（只清内存记录）。请求体上限 1 MiB。

## 读什么

- `input` 指向的文件或目录树里的 `.md` / `.txt`（可用 `include` 改）。单文件上限 4 MiB，
  单批上限 2000 个文件。跳过隐藏目录、`node_modules`、符号链接和输出目录自己。
- `voices.json`（可选）：按角色覆盖音色。
- 不读 `$DSH_HOME`、不读凭据、不读环境变量里的 token。

## 写什么

- **只有 `apply: true` 才写**。默认 dry-run 一个字节都不写、也不删任何文件；`--report` 因为会写文件，
  在 dry-run 里会被拒绝（`REPORT_NEEDS_APPLY`）。
- 写 WAV 与交付单时，每个目标都经过 `safeJoin` 校验（跑出 `output` 根外直接 `ESCAPES_OUTPUT`）。
  **唯一例外**是 `--report <路径>`：那个路径是你自己显式给的文件，CLI 直接写它，不受 `output` 约束。
- WAV 与交付单：每个文件先写 `<目标>.part` 再 rename 覆盖（Windows 的 MoveFileEx 带 REPLACE_EXISTING，
  不需要先删），所以目标要么是旧内容、要么是新内容，不会出现半截；失败会清掉自己的 `.part`。
  `--report` 那个 JSON 是例外——它直接 `writeFileSync` 覆盖，不是原子替换（报告丢了可以重跑，
  为它多留一个 `.part` 不值得）。
- **不删除任何用户文件**。重复落盘时包目录里计划外的 wav 只在报告里 warning，不会被清理；
  唯一会被删的是本次运行自己产生的 `.part` 中间文件。

## 外部命令（`--engine command`）

这是本插件**唯一会执行代码**的地方，必须说清楚：

- 命令模板按空格切成 argv，**不经过 shell**——没有 `&&`、管道、通配符、变量展开。
- 占位符里的值（台词、角色、情绪、路径）作为**单个参数**传入，不会二次切词。
- 命令以 DSH 宿主进程的权限运行，能做当前用户能做的一切。它是**你**提供的命令；
  模型如果被提示注入，也能在工具参数里提供命令——这和「模型本来就有 pwsh 工具」是同一
  级别的信任，不是本插件额外扩权。
- 部署方可以设 `allowEngineCommand: false` 关掉它；关掉后工具和面板都不能传命令模板。
- dry-run **从不执行**外部命令；只有 `--apply` 才会 spawn。
- 单轨超时默认 120 s（`--timeout-ms`）。退出码非 0、没写出 `{out}`、写出的不是可读 WAV
  都会让整次运行失败并清掉 `.part`。

## 面板的数据面

`GET /state` 与 `POST run/apply` 的响应包含：版本、默认值、本次会话的计数、最近一次报告
（含**输入/输出的绝对路径**、每轨的角色/情绪/时长/响度/相对路径）和最近 12 条运行摘要。
不含台词原文、不含文件内容、不含本机其它路径。`clear` 只清内存，不删磁盘上的任何东西。

## 已知限制（设计取舍，不是待办）

1. **不是沙箱**：`--engine command` 的产物与副作用不受本插件约束。
2. **统计不是专业响度表**：`loudnessDbfs` 取整轨 RMS，没有 BS.1770 K 加权，不等同 LUFS。
3. **内置引擎不是语音合成**：产出的是占位试听轨，听不出字；不要把它当配音成品。
4. **不跟随符号链接**：输入树里的符号链接会被跳过（避免环与越界读取）。
5. **`_index.md` 是保留名**：扫描输入时会跳过同名文件（那是插件自己的交付单），
   用户恰好有同名台词本时会被忽略。
6. **旧轨不清理**：重复落盘只 warning，不删文件；清理是用户的决定。
7. **只写 WAV**：不做 MP3 / AAC 编码，避免在「无损交付」上撒谎。
8. **HTTP 面没有 token**：能访问 DSH web server 的本机页面就能触发 dry-run / 落盘
   （落盘仍需 `confirm:true`）。这是本机工具的常规边界，不是多用户服务。

## 报告漏洞

用 GitHub 的私密渠道：
<https://github.com/dingchenhui0618-arch/dsh-dub-stage/security/advisories/new>

个人项目，**不承诺响应时限**；会读、会修，修完写进 `CHANGELOG.md` 并说明影响范围。

## 支持范围

只维护最新一版（`0.1.x`）。
