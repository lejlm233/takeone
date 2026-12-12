# 启镜 / TakeOne

[![License: MIT](https://img.shields.io/badge/license-MIT-7c3aed.svg)](./LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-4b5563.svg)](#三平台发版)
[![Stack](https://img.shields.io/badge/stack-Electron%20%7C%20React%20%7C%20pi-6d28d9.svg)](#技术栈)

[English](./README.en.md) · 简体中文（当前）

AI 影视工作室（Electron 桌面应用）：用一句诉求和 AI 聊定一支片，工程、素材、配音、出片、验收都在应用里闭环。

**产品定位**：这是人和 AI 沟通的界面，不是给用户摆一排渲染按钮的控制台。能力由内部 AI 或外部 MCP 驱动，人只需要看得懂画面、点得中条块、说得出想改什么。

画面管线在技能侧：出片引擎是**完全内置**的 `motion-showreel` 技能（随安装包分发，无需本机安装），
风格知识库是内置的 `lemo-opuscar` 风格卡文本（100 份 STYLE.md，其中 99 张上游风格 + 1 张自建模板）。本仓只做壳、编排、沙箱与呈现——
不要把 Remotion 或任何自建渲染后端加回来，不要把画面状态写回 `project.json`（画面住在技能工程源码里）。

## 技术栈

- 前端：React 19 + shadcn/ui 风格原子 + Tailwind CSS v3 + Electron 44（electron-vite 脚手架）
- 后端：Node + TypeScript，Electron 主进程内 `node:http` 手写路由，不上框架；renderer / MCP 同一 HTTP 入口
- 内部 AI：pi（`@earendil-works/pi-agent-core` / `pi-ai`，MIT）
- 校验：zod（契约单源）；图标 @tabler/icons-react；**全工程禁 emoji**（`npm run verify` 门禁）
- 出片：不在本仓——技能工程（`studio.dir`）里跑 `build.sh` / `inspect.mjs qa`

## 开发

```bash
npm install          # 首次（Electron 二进制 + 随包 Playwright 库，postinstall 自动装）
npm run dev          # 开发态
npm test             # node:test 单测
npm run verify       # emoji 门禁
npm run build:win    # 打 Windows 安装包（自动 typecheck；打包前严格检查 Playwright 库）
npm run skill:deps   # 手动补内置技能依赖（离线或跳过 postinstall 时用）

# 浏览器二进制不随安装包分发：用户首次出片前，在设置页「运行时」点 Chromium 的下载按钮；
# 系统已装 Chrome / Edge 会直接显示为已就绪。mac / linux 同理走 build:mac / build:linux。
```

日常使用双击仓库根 `start.bat`（无头启动，输出落 `%APPDATA%\takeone\dev.log`）。启动期间有一个小浮层显示构建阶段与等待秒数，应用窗口出来后自动消失；启动失败时浮层会停留并给出日志路径。浮层由 `scripts/start-splash.hta` 提供，只是进度反馈，不参与也不加速构建。

## 三平台发版

`electron-builder.yml` 是三平台共用的唯一配置。构建机分工不是偏好问题，是硬约束：

| 产物                 | 构建机                          | 说明                                                                |
| -------------------- | ------------------------------- | ------------------------------------------------------------------- |
| Windows NSIS         | Windows 本机或 `windows-latest` | 本机 `npm run build:win` 即可                                       |
| Linux AppImage / deb | Ubuntu 主机或 Docker            | Windows 上直接跑 `build:linux` 会缺 Linux 工具链                    |
| macOS dmg / zip      | 只能是 macOS                    | 签名与公证只能在 macOS 做，Windows 上 dmg 阶段会因缺 `hdiutil` 失败 |

发版走 `.github/workflows/release.yml`：推 `v*` 标签或手动触发，三个 job 各自 `npm ci`、`npm run build`、再打对应平台，产物上传为 workflow artifacts 并发布到 GitHub Releases。这份工作流需要在有 macOS runner 的平台上运行；签名与公证只能在 macOS 完成。

本机只想在 Windows 上出 Linux 包时：

```bash
# 路径写法按 Git Bash / macOS / Linux；PowerShell 里把 ${PWD} 换成 "$($PWD.Path)"
docker run --rm -v ${PWD}:/project -v ~/.cache/electron:/root/.cache/electron \
  electronuserland/builder:24 /bin/bash -c "npm ci && npm run build && npx electron-builder --linux"
```

正式分发前的签名凭据（全部走 CI secrets，不写进仓库）：

- Windows：`WIN_CSC_LINK`、`WIN_CSC_KEY_PASSWORD`（代码签名证书）。不配也能出包，但会有 SmartScreen「未知发布者」提示。
- macOS：`MAC_CSC_LINK`、`MAC_CSC_KEY_PASSWORD`（Developer ID Application 证书），加 `APPLE_ID`、`APPLE_APP_SPECIFIC_PASSWORD`、`APPLE_TEAM_ID`（公证）。需要 Apple Developer Program 会员。四者齐备时 mac job 自动加 `--config.mac.notarize=true`；不齐则只打未签名包，仅供自测，不可对外分发。
- 本地构建默认 `notarize: false`，没有凭据也不会被打断。

`linux.target` 只留 AppImage 与 deb：snap 依赖 snapcraft / multipass，在容器里最容易失败，需要时单独在 Ubuntu 主机上打。`publish` 指向真实 GitHub Releases（`owner: lejlm233` / `repo: takeone`）：推 `v*` tag 时 `.github/workflows/release.yml` 用三平台 runner 构建并以 `--publish always` 上传安装包。这只是**发布产物通道**——应用里没有 electron-updater，不会自动下载安装。应用内另有云端版本检查：`/system/update-check` 拉 `lazyfilm-biz/checkUpdate`（`X-App-Id: takeone`，双域回落），进主页静默查，有新版本就在设置按钮旁出更新图标，弹窗里跳云端配置的下载直链。

**内置内容**（随包分发，设置页无目录配置项）：

- `resources/motion-showreel/`——出片引擎技能（garden-skills 项目，MIT）。只随包分发**出片链真正用到的部分**（`scripts/`、`assets/starter`、`manifest.json`）；上游的 `SKILL.md` / `README` / `references/` 已移除，因为它们描述的是另一套工作流（先写 brief、再人工 review），与这里的编排纪律冲突。仓内文档以 `AGENT.md` 为准。
- `resources/lemo-styles/`——海量风格卡文本（lemo-opuscar，MIT；99 张上游 + 1 张自建模板）+ 每张一份 `FLASH.md` 执行清单（本项目衍生，给弱模型照表执行）+ 99 张 960×540 WebP 海报（CC BY 4.0，署名见 ATTRIBUTION.md），全部随包；`CORE.json` 标出 28 张默认精选（按弱模型易实现、题材通用两条标准挑选），AI 与风格选择器默认只给这一层，需要冷门方向时可翻全表。海报也随包，只认这份，不依赖本机装 lemo 库。
- 设置页「关于」列出全部第三方引用（名称、版本、许可、仓库地址）。

## 目录约定

```
src/renderer/   渲染进程（React UI：首页 + 工作台）
src/main/       Electron 主进程（含 skills/ 技能编排、agent/ 内部 AI、about.ts 关于页）
src/preload/    预加载桥
src/shared/     主/渲染共用纯函数与契约（node:test 直跑，跨文件导入带 .ts）
mcp/            stdio MCP 桥
test/           node:test 单测
scripts/        门禁与工具脚本
```

**产品官网**：<https://takeoneai.cn>。本仓库：<https://github.com/lejlm233/takeone>。
主应用只保留随包素材：`src/renderer/src/assets/roles/` 六张角色立绘、启动页内联的 Anton 字体；
改立绘或换图标时要与官网仓库同步。

打包态 renderer 从 `file://` 加载，Chromium 不允许把 `file://` 图片直接上传为 WebGL 纹理。
所以设置页角色卡的发丝流动不用显示用的那六张图，而是由 `src/renderer/src/components/crew-textures.ts`
经 Vite `?inline` 把**同一批 webp** 编成 data URL 内联进 JS（约 +1 MB），同源且 origin-clean。
换立绘时两份会一起跟着变，不需要手工同步；`test/settings-crew.test.ts` 逐张核对。

工程目录（`<projectsDir>/<工程名>/`）里只有三样东西：`project.json`（元数据）、`media/`、`audio/`。
画面代码与成片都在技能工程的 `studio.dir` 下（`studio/`）。

## 两份必读文档

- **[AGENT.md](./AGENT.md)** —— 事实清单：工程结构、HTTP 路由、引用语法、agent 契约。写代码前查它。
- **[PLAN-SKILL-BASE.md](./PLAN-SKILL-BASE.md)** —— 技能底座说明：架构、内置化、定位链、关键裁定。

两份文档都有门禁保护（`test/docs-consistency.test.ts`）：加路由、加工具忘了更文档，`npm test` 会红。

## 接外部 AI（MCP）

在灵感库弹窗选一条灵感「复制给外部 AI」生成任务卡，再让它的 MCP 客户端连上 stdin/stdout 桥（`mcp/index.ts`）——每个工具都转发到
主进程的回环 HTTP，业务规则只在主进程里有一份。

1. 先打开启镜（回环端口写进 `<userData>/loopback-port.txt`）。
2. 宿主里加 stdio MCP 配置（路径换成本机仓库位置）：

```json
{
  "mcpServers": {
    "takeone": {
      "command": "node",
      "args": ["<本机仓库路径>/mcp/index.ts"]
    }
  }
}
```

端口也可显式给：`args: [".../mcp/index.ts", "--port", "5190"]`，或环境变量
`TAKEONE_API` / `TAKEONE_PORT` / `TAKEONE_PORT_FILE`。

**44 条工具，够外面这位 AI 独立做出一条片子**：

| 干什么     | 工具                                                                                                                                                                                      |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 先看现状   | `get_status`（**每条会话第一步**）                                                                                                                                                        |
| 工程       | `create_project`（`format` 必填、`size` 按用户在首页选的画面比例传）、`open_project`、`duplicate_project`（换画幅＝复制新工程，返回 `HANDOFF.md` 全文，创建后必须 `open_project` 切过去） |
| 开工       | `start_studio`（普通对话返修不收敛、用户同意后转工作室流程；没有预算档位）                                                                                                                 |
| 素材与参考 | `list_media`、`import_media`、`locate_media`（按指纹找回原片）、`annotate_asset`（补来源与备注）、`list_extensions`、`read_ref`                                                           |
| 灵感库     | `list_inspirations`、`read_inspiration`、`get_current_inspiration`（用户此刻打开的是哪条，读不到就先问）、`update_inspiration`、`create_inspiration`、`delete_inspiration`（读清单 / 读单条 / 定位当前条目 / 改内容与标签 / 新记一条 / 删一条；条目带片型、风格、画幅标签与建过的工程名，没建工程也能用） |
| 音频       | `list_audio`、`detect_bpm`、`probe_audio`、`vo_draft`、`tts_synthesize`、`synth_bgm`、`synth_sfx`                                                                                         |
| 源码       | `read_studio_file`、`write_studio_file`（整份覆盖，围栏判名单）                                                                                                                           |
| 出片       | `preflight`（出片前体检）、`scaffold_project`、`render_preview`、`run_build`、`run_verify`、`run_long_film`                                                                               |
| 焦点       | `get_focus`（用户停在哪一帧：秒、镜头、旁白、节拍、选中项；封面态给换面与标记）、`see_current_frame`（回那一帧合成画面的图片内容块）                                                       |
| 封面       | `get_cover`（封面现在写的什么、出没出过图、用户标了哪几处）、`see_cover`（封面画面，带标记圈）、`render_cover`（显式重出 PNG 并登记；改完 cover.js 会自动出图，不碰成片）                        |
| 看与审     | `see_frame`（从素材抽帧，回图片内容块）、`read_qa`、`render_strip`                                                                                                                        |
| 角色与账本 | `list_roles`、`get_journal`                                                                                                                                                               |
| 杂项       | `create_card`、`open_workspace`                                                                                                                                                           |

几条要记住的口径：

- `tts_synthesize` 出真配音 + 词级时间戳（词表就是排切点的依据）；`probe_audio` 给**实测**时长与响度，落点只认它。
- 出片那几条**阻塞到终态**，失败带回 qa 明细（对宿主表现为 `isError`）；`render_preview` 只渲小样到 `studio/preview/`。
- `list_roles` 回五张角色卡（策划 / 美术 / 剪辑 / 混音师 / 审核）的人设、口径、工具白名单与写域，外部 AI **照卡自己扮演**；`delegate` 不进 MCP（外部宿主本身就是模型）。
- 改动都落 `journal.jsonl`（source=agent），工作台每 4 秒轮询账本。

自检：`node --test test/mcp-bridge.test.ts`（契约门禁）、`node mcp/smoke.ts`（真握手）、`node scripts/mcp-flow.mjs`（全流程）。

指令框是行内卡片式输入：拖时间轴条块、素材卡、监视器画面或系统文件进光标处落卡，复制时拼成 token 文本
（`[shot:id]`、`[seg:id]`、`[frame:秒数]`、`[cue:音效名@秒]`、`[media:…]`、`[file:…]`，单源 `src/shared/command-tokens.ts`）。
镜头/旁白 id 取自技能工程 `timeline.js` 里真实存在的条目，界面不自己编。监视器是自绘预览（非原生控件），
画面整块可拖进指令框点名某一帧；快捷键：空格播放/暂停、←/→ 走一秒、Shift+←/→ 逐帧。

## 内部 AI（不用出门，直接在应用里说）

除了把任务卡交给外部 AI，启镜自带一个会话内核（harness = pi）：指令框旁的「跑」钮按下去就地开会话，
模型直接用同一批工具干活。外部 AI 和内部 AI 走同一批主进程方法、同一条写通道、同一个 `journal.jsonl`。

用法分两段：

1. **首页**：两列布局——左列三卡竖排（「工程列表」/「推荐入口」卡（激活链接拉到内容才出现，平时不渲染）/「用户卡」（未登录给「登录」入口：支付宝扫码或邮箱密码两条路径；登录后显示头像昵称，绑定邮箱/改密码在设置页「账号」））、
   右列「新建工程（含海量内置风格卡 + 常用画面比例）」占满整列。首页**没有对话栏、没有预制卡、没有复制任务卡**：对话统一交给右下角常驻的鹿溪助手；
   灵感库的对话栏也已移除，同一位助手接手，要交给外部 AI 的任务卡改在灵感库弹窗里按条生成。
   先选**片型**再建工程——片型落进 `project.json`，AI 改不了；没定型就没法提需求（硬闸）。
   **画面比例**同栏选（16:9 / 9:16 / 1:1 / 4:5 / 4:3 / 21:9，默认按片型推荐），也是建工程时定死：
   预览 `?film=W,H`、出片 `--size`、任务卡与内部 AI 的系统提示都按它走；想换比例就复制成新工程让 AI 重排版。
   工程由右下角的**鹿溪助手**建：它建完即打开编辑器，并往工程会话投一张**交接卡**，由工程会话接着动手。助手跨页面常驻（首页 / 编辑器 / 设置 / 灵感库都在），能建开退工程、切页、记灵感，也能指挥工程里的会话 AI；右下角按钮点开的是可拖拽浮窗（后续换成卡通立绘）。
   只有外部 AI / MCP 打开工程时窗口才自动跟到编辑器。回主页就是退出当前工程（二次确认，文件不删）。
2. **工作台（施工态）**：右列「会话区」是只读镜像 + 指令框；会话从头到尾只绑一个工程目录，
   切页面、切工程都串不了写入目标。进工程后会话默认显示最新消息。

一键建片过五张角色卡（策划 → 美术 → 剪辑 → 混音师 → 审核）：动手落盘的有两个，**剪辑只写画面域**
（`index.html` / `timeline.js` / `motion.js`），**混音师只写音频域**（`score.mjs` / `score.tone.js` /
`audio/narration.json`），越界当场被拒；策划 / 美术交结构化意见，审核只审不改。
画面代码与乐谱的读写走 `read_studio_file` / `write_studio_file`（整份覆盖不是补丁），能写哪几个文件、
单次多大、价目表（只透明记账）都写在 `config/agent-rules.yaml` 里——改策略不用改代码，但这份表读不懂或纪律不过
就直接**关掉通道**并点名原因，绝不回落到「全都允许」。

**先看画面，再谈出片**：监视器默认显示技能工程的实时预览（AI 每改一次源码就重载一次，零确认、不产 mp4）；预览**在做成片之前就能播、就有声**——`index.html` 顶层先挂 `window.render(t)` / `window.DUR`（preflight 的 `preview-contract` 会拦下挂晚了的写法），`score.mjs` 落盘后宿主自动混出 `audio/music.wav` 供预览探测，不必等出片才有声音；
只有 `render_preview` 渲小样、`run_build` / `run_long_film` 正式出片（这两条挂审批卡，其余工具不拦人）。
界面上不摆出片/长片/审核按钮——能力在后端与 AI/MCP 通道里，由 AI 驱动。

配置在设置页：「模型」页管模型库（多条 OpenAI 兼容端点，填了模型 id 自动识别系列带出窗口/思考档）；
「角色」页做分配（角色 × 模型 × 思考档）；计价只透明记账，**不设回合上限、不设花费上限、不因 token 费用暂停 AI**，费用由用户承担。**没配模型就不是「空跑」，而是明说用不了**：
发送钮按住并红字提示。key 只写进 `<userData>/settings.json`，设置接口只回「有没有设」，不回 key 本身。

过程记录在 `<userData>/agent/`：`sessions/`、`briefs/`、`runs/`，30 天没动的在下次打开工程时清掉。
**这些都只是过程**——工程目录里的 `project.json` 才是唯一事实，删掉会话重开工程，片不会丢。

## 片型与风格

- **片型** `src/shared/film-format.ts`：5 型单源（知识科普 / 教材动画 / 产品宣传 / 营销号 / 实拍剪辑），
  带 `clock` / `sources` / `paints` / `energy` / `doctrine`。建工程时选定，落 `project.json`。
- **风格是内置卡的引用**：`GET /skills/catalog` 列全部风格卡，`GET /skills/style?slug=` 取原文；工程只存
  `style: {slug}` 或 `{ownStyleDir}`。海报随包内置（CC BY 4.0 已署名），个别风格缺图才降级纯文字卡。
- **画面**：没有镜型/转场/调色枚举——画面怎么写由技能工程决定，takeone 只记 `studio.dir` 与 `deliverable`。
- **素材、配音与配乐**在本仓：TTS 四档 provider（edge / doubao / silent / http）出词级时间戳，
  `synth_bgm` / `synth_sfx` 程序化作曲（同参数逐字节相同），`GET /projects/bpm` 量真曲拍网格。

## 出片与验收（应用内闭环）

出片与验收整体交给内置技能：`scaffold.sh` 生成技能工程、`build.sh` 出片（确定性检查 → 逐帧渲染 →
文字框景 → `inspect.mjs qa`）。画面预览走应用自己的工作台：`/studio/preview/index.html?host=takeone`
在 StudioPage 的监视器 iframe 里加载，不产 mp4。takeone 这边的 `project.json` 只增
`studio.dir` 与 `deliverable` 两个索引，UI 直接读，不解析技能目录。

- **技能根定位**（`main/skills/locate.ts`）：显式注入 → `TAKEONE_SHOWREEL_DIR` 环境变量 → 包内
  `resources/motion-showreel/`。缺件时 `GET /studio/status` 回 `ready:false` 并点名缺哪几个 CLI。
- **唯一进程通道**：`main/skills/runner.ts` 只放行白名单命令形态，cwd 固定技能工程目录，超时分级、
  单任务互斥、取消杀整棵进程树。
- **进度与验收**：进度看 `GET /studio/status` 的 `build.state` 与终态 digest；`inspect.mjs qa` 是纯文本三态，
  任一 FAIL 或 NOT CHECKED 都不算过、不写 `deliverable`。成片走 `/studio/file` 的 Range 流播放。
- **工作区**：`open_workspace` 只把主窗口导到 StudioPage，不起子进程、不嵌第三方页面；监视器 iframe 只加载
  `/studio/preview/index.html?host=takeone`，预览桥负责「改完就能看见」。
- **审核报告**：出片后自动记一轮机器验收到 `review/`（不写 project.json）；审核角色的意见另记一轮；
  连续 3 轮不过升级人工，连续 10 条片 0 issue 标「走过场」。

字幕仍在本仓：`src/shared/subtitle.ts` 吃词表，与任何文档结构解耦。

## 开源快照与分支模型

GitHub 公开仓的 `main` 是**单根历史**（没有最初的提交），直接推送这份代码。

分支分工：

- `main` 是发布线，推送到 GitHub；日常开发分支不进公开仓。
- 推 `v*` tag 触发 GitHub Actions 三平台构建，安装包由 `.github/workflows/release.yml` 发布到 GitHub Releases。
- 若以后需要只含产品代码的精简公开快照，仍可用 `scripts/public-repo.json` 白名单与 `publish-public.yml` 生成；当前主仓是直接镜像。
- 历史已是单根；公开仓若需再次重开，用 `--fresh` 重写并强推。

白名单单一真源是 `scripts/public-repo.json`（`include` 顶层条目 / `exclude` 二级排除 / `required` 必需项 /
`review` 发布前人工过目 / `sourceBranch` 只允许从哪个分支发布）。当前保守默认不公开 `AGENT.md`、
`PLAN-SKILL-BASE.md`、`docs/`、`.github/`、`.vscode/` 与 `dev.cmd`、`start.bat`；`README.md` 列在 `review` 里。

- 本地预检：`npm run publish:public`。在 `.publish-snapshot/` 组装并扫描敏感文件名、凭证特征与品牌纯净度，
  不推送；工作区有未提交改动时只警告。
- 发布：`node scripts/publish-public.mjs --push --yes --repo <公开仓地址>`，另设 `PUBLIC_REPO_TOKEN`。
  有未提交改动、当前分支不是 `sourceBranch`、缺地址或凭据时直接拒绝。
- 首次单根：加 `--fresh`，会重写公开仓历史并强推。
- CI：`.github/workflows/publish-public.yml` 手动触发，默认只预检；勾 `publish` 才推，勾 `reset` 走 `--fresh`。
  `vars.PUBLIC_REPO_URL` 配公开仓地址，`secrets.PUBLIC_REPO_TOKEN` 配 PAT。
- 凭证与签名材料一律不入库：`.env*`（只放行 `.env.example`）、`*.p12`、`*.pfx`、`*.key`、`*.pem`、
  `*.mobileprovision` 等都在 `.gitignore` 里；客户端打包产物可被解包，别在客户端放真密钥。
- 单向不可逆：某个文件一旦公开过，之后即使删除，历史里仍能翻到。内部模块改公开或反过来，要在首次公开前想清楚。

## 许可

本项目采用 [MIT License](./LICENSE)。随包内置的第三方素材各有自己的许可：出片引擎与风格卡文本为 MIT，
99 张风格海报为 CC BY 4.0（署名 LemoLab），完整来源见 `resources/lemo-styles/ATTRIBUTION.md`；
第三方组件的许可与版本在应用「设置 → 关于」页逐条列出。
