# PLAN-SKILL-BASE.md — 技能底座说明

> 本文件描述启镜（TakeOne）技能底座的**现状**：架构、内置化、定位链、协议与关键裁定。
> 历史路线图（P0–P4 过程记录）已完成使命并移除；要看工程事实清单去 [AGENT.md](./AGENT.md)。

## 1. 架构：壳与引擎分离

启镜自建的画面管线（Remotion 合成层、doc/solver/shot-registry 契约层）已整层删除。
画面表达整体交给外部技能，本仓只保留四件事：

| 层                 | 内容                                                                       | 位置 |
| ------------------ | -------------------------------------------------------------------------- | ---- |
| 出片引擎           | `motion-showreel` 技能：`scaffold.sh` 建骨架、`build.sh` 出片、`inspect.mjs qa` 验收、`build-long.mjs`/`audio.mjs` 长片 | **完全内置** `resources/motion-showreel/` |
| 风格知识库         | `lemo-opuscar` 风格卡文本：100 份 `STYLE.md` + `style.json` + 衍生 `FLASH.md` 执行清单 + `CORE.json` 精选 28 张 | **完全内置** `resources/lemo-styles/` |
| 编排层             | 定位（locate）、进程白名单（runner）、工程索引（StudioService）、HTTP 面     | `src/main/skills/` |
| 索引               | `project.json` 只记 `studio.dir` 与 `deliverable`，**不解析技能目录**       | `src/shared/project-schema.ts` |

为什么：自建渲染后端已被实测否证（`capturePage` 回旧帧、CDP 截图隔次挂死）；十种镜型 + 四色的
枚举体系是「千片一面」的根因。技能侧「一条片子 = 一份新写的画面代码」，表达空间不受枚举封顶。

## 2. 内置化（2026-11-06 定稿）

两个技能**完全随包分发**，打包成安装包时完整附带，用户机器零安装、零配置：

### motion-showreel（出片引擎，可执行）

- 位置：`resources/motion-showreel/`；来源 [garden-skills](https://github.com/ConardLi/garden-skills)（MIT，Copyright (c) ConardLi），当前 v0.2.0。
- 打包：electron-builder `asarUnpack: resources/**`——安装后是真文件路径，CLI 可执行。
- 运行时依赖：`scripts/` 需要 playwright；`npm run skill:deps` 装进 `resources/motion-showreel/scripts/node_modules`（已 gitignore，打包前跑一次）。
- CLI 执行：主进程经 `ELECTRON_RUN_AS_NODE=1` 把 Electron 自身当 node 用（打包态没有系统 node）。
- 更新方式：CLI 协议（`skills/locate.ts` 的白名单文件名与输出契约 `shared/skill-protocol.ts`）不变时，
  直接同步新版技能目录即可，框架零改动；协议变了才改适配层（locate / runner / skill-protocol）。

### lemo-opuscar（风格知识库，纯文本）

- 位置：`resources/lemo-styles/`；来源 [lemo-opuscar](https://github.com/lemomo-ai/lemo-opuscar)（MIT，Copyright (c) 2026 LemoLab）。
- **只随包分发文本**（style.json + STYLE.md + 本项目衍生的 FLASH.md），附 `LICENSE` / `ATTRIBUTION.md` / `BUILTIN.json` / `INDEX.md` / `FLASH-SPEC.md`。
- 海报（poster.webp，960×540，CC BY 4.0）已随包内置 99 张并署名（2026-11-07 核实上游「Licence」节允许分发与商用，此前「上游红线」是误记）；本机若有完整 lemo 库，优先读它的海报（`resolvePosterRoot()`），个别缺图才 404 降级纯文字卡，绝不摆占位图。demo 影片与配音音轨不随包。
- 更新方式：目录现读、零硬编码——同步新版文本进 `resources/lemo-styles/` 即自动生效；
  数据结构变了才改 `shared/skill-catalog.ts` 与测试断言。

## 3. 定位链（`main/skills/locate.ts`）

技能根解析优先级：**显式 override（服务/测试注入）→ `TAKEONE_SHOWREEL_DIR` 环境变量（开发调试逃生口）→ 包内资源**。
main/index.ts 启动时按打包形态注入：打包态指 `app.asar.unpacked/resources/motion-showreel`，开发态指仓库 `resources/`。

- 设置页没有技能根目录配置项（历史三级链「设置 → env → ~/.workbuddy」已废）。
- 缺件不静默：`showreelStatus()` 回 `ready:false`、点名缺哪几个 CLI、给可照抄的补救说明。
- 长片链另需 `build-long.mjs` / `audio.mjs`，缺了只关长片，不连坐主链。
- 风格库定位与技能根**刻意不共用**：`builtinStylesRoot()` 直接读包内根，海报根另有解析链。

## 4. 进程协议（`main/skills/runner.ts`）

- 唯一进程通道：只放行 `sh build.sh` / `sh scaffold.sh` / `node *.mjs` 白名单形态，调用方不能传任意 argv。
- cwd 固定技能工程目录；必注入 `SKILL` 环境变量覆盖 scaffold 写死的本机技能绝对路径（换机即废的那条）。
- 超时分级、单任务互斥；取消用 `taskkill /PID /T /F` 杀整棵进程树（实测 5s 全灭、无半截 mp4）。
- 日志滚在 `studio/qa/runner-<ts>.log`。

## 5. 关键裁定（沿用至今，代码注释里的 PLAN § 指这些）

1. **一条片子 = 一份新写的画面代码**：技能工程不是模板填空，源码读写通道（`studio-files.ts`）为此而生。
2. **不透明文本**：主进程搬技能工程源码时 import/eval 一律禁止——红线拦的是「画面代码进应用运行时」，不是「主进程看不见它」（`test/studio-files.test.ts` 钉住）。
3. **第二真相禁令**：画面状态（分镜/时间轴/调色）不写回 `project.json`；`studio/timeline.js` 等磁盘源码是唯一事实，界面只做静态文本解析（`shared/studio-outline.ts`）。
4. **单版本原则**：不给已删模块留兼容分支或空壳；缺材料如实标注（技能里没有的东西不预埋接口）。
5. **写域互斥**：剪辑写画面域、混音师写音频域，两集不相交且在代码里强制；互斥只作用在写，跨域读是常态。
6. **产物目录不是源码**：`out/`、`qa/`、`.showreel-cache/`、`build.sh` 在写保护名单里。

## 6. AI 双通道

内部 AI（pi harness）与外部 AI（MCP 桥）共用同一批主进程方法、同一条写通道、同一份参数契约
（`shared/agent-contract.ts` 的 `.shape` 直接当 MCP 入参 schema）。gated 出片工具在内部走审批闸、
在 MCP 走阻塞语义 + `ok:false`；详情见 AGENT.md「内部 AI / 外部 AI」两节。
