# AGENT.md — 启镜（TakeOne）事实清单

> 本文件只写事实（工程结构 / HTTP 接口 / 引用语法 / 契约），不写创作流程，不限制 AI 的创作方式。
> 端口是临时的：Electron 主进程启动时打印 `[takeone] loopback api on http://127.0.0.1:<port>`，一切请求打这个基址。
> 启动：双击仓库根 `start.bat`（无头自举：首跑 npm install、拉起 `npm run dev`，窗口与回环 API 同进程起；输出落 `<userData>/dev.log`，每次启动覆盖）。双击后先弹启动提示浮层（`scripts/start-splash.hta`，轮询 dev.log 跟随构建阶段与等待秒数），回环 API 起来后自动消失、失败则停留并显示日志路径；mshta 不可用时静默跳过，不影响启动。浮层只做进度反馈，不参与也不加速构建。

## 方向与现状

**画面管线在技能侧，本仓只做壳、编排、沙箱与呈现。** 出片引擎是内置的 `motion-showreel`
技能（整体随包分发，`resources/motion-showreel/`，无需本机安装、设置页无技能根配置项）；
风格知识库是内置的 `lemo-opuscar` 风格卡文本（67 份 STYLE.md，`resources/lemo-styles/`）。
自建的 Remotion 渲染层、契约层（doc/solver/shot-registry/film-style 等）已整层删除，不要加回来。

**不要做**：

- 不要把 Remotion 或任何自建渲染后端加回来（A2 逐帧截图已实测否证）；
- 不要把画面状态（分镜/时间轴/调色/转场）写回 `project.json`——画面住在技能工程源码里，写回来就是第二份真相；
- 不要自建镜型/风格枚举（那是「千片一面」的根因，已删）；
- 不要给已删的模块留兼容分支或空壳（单版本原则）。

**当前可正常改的**：工程与素材、配音与配乐、技能出片编排层、内部 AI（agent/pi）、首页与工作台、MCP 桥。画面代码本身在技能工程里，改它去改技能，不在这个仓。

## 工程结构（文件系统即数据库）

```
<projectsDir>/<工程名>/
  project.json   zod 契约（src/shared/project-schema.ts）：{version:2, name, createdAt, format, size?, style?, studio?, deliverable?, cover?}
  media/         视频/音频/图片素材；引用语法 @media/<文件名>
  audio/         TTS / 配乐 / 音效产物（与 media/ 同记录契约，引用仍是 @media/<文件名>）
  studio/        技能工程（studio.dir）：画面源码与 out/ 成片都住这里，takeone 不解析
```

- `version` 只有 2 这一版，**没有 v1 分支**：缺 `project.json` 的目录不是工程，`POST /projects/open` 直接拒。
- `format` 建工程时必填（`film-format.ts` 的 5 型），之后没有补选通道——`POST /projects/format` 已删，请求它是 404。
- `style` 是**引用不是副本**：`{slug}` 指内置风格卡，`{ownStyleDir}` 指本工程自建风格目录。
- `studio` = `{engine:'motion-showreel', dir}`：技能工程（相对工程目录）——画面代码住那里面，takeone **不解析**它。
- `deliverable` = `{mp4, poster?, srt?, credits?}`：出片后的交付物索引，UI 直接读。
- `cover` = 封面路径（如 `studio/cover/cover.png`）：**与 deliverable 并列的第二份交付物**。封面可以先于成片存在（用户常先把封面做出来看感觉），而 `deliverable.mp4` 是必填，所以单独一个字段；两者互不覆盖——出片不清封面，出封面不碰 deliverable。登记过封面之后，`/projects/thumb` 优先用它当工程卡片（没有这一项时，缩略图链路与旧行为逐字一致）。
- 封面的画面源码是 `studio/cover.html` + `cover.js`（**第二份画面源码**，不是片子截帧，也不是时间轴上的一帧）：`window.COVER` 放文案与配色、`window.renderCover()` 纯绘制。改封面就改这两个文件，别去动 index.html；反过来改片子也别顺手改封面。老工程（封面能力上线前建的）第一次被要 `cover.html` 时，主进程会从技能 `assets/starter/` 幂等补一份（已存在绝不覆盖，标题写成工程名；补页写入不触发出图，免得一进封面就凭空多一张默认封面）。
- **封面核心内容必须收在安全框里**：`cover.js` 的 `layout()` 算出 `window.COVER_SAFE`（画幅坐标的居中矩形）——横屏画幅限 **4:3**、竖屏限 **3:4**（取画幅内能容纳该比例的最大居中矩形），把背景铺满整幅后、标题/图标/角标/页脚都按这个框等比缩进（`ctx.translate(SAFE.x,SAFE.y); ctx.scale(SAFE.w/FW,SAFE.h/FH)`）。这样平台把封面裁成缩略图或被 UI 遮挡边缘时，核心内容仍完整可见。`cover.mjs` 出图时注入 `cover-safe` hook 收集文字/贴图盒子，**越出 SAFE 就 fail 阻断出图**（报错点名越界内容；老页面没声明 `COVER_SAFE` 则跳过，向后兼容）。背景色块/装饰圆形不参与校验。
- **改完自动出图，不需要谁点按钮**：`cover.js` / `cover.html` 落盘后，主进程 watcher 防抖 1.5s 自动跑一次 `cover.mjs`、登记 `project.json.cover`、工程卡面跟着换成新的一张；同一工程同时只跑一个出图任务，跑的期间又改了就在结束后补跑最后一次。出图失败（语法错、页缺失）会记一条 `studio cover` 账说明原因，不会打断监听。所以 AI 改封面**先改源码**，画面立刻可见、卡面稍后自动跟上；`render_cover` 只在需要显式重出（比如刚改了素材想立刻确认 PNG）时才调。
- 工程目录里只有 `media/`、`audio/` 归 AI 写（且只经工具写），`studio/` 源码只经 `write_studio_file` 落盘；`project.json` 不许手改。
- settings.json 在 userData 目录（含 API key 后绝不入库），契约见 `src/shared/settings-schema.ts`；配音住 `tts` 节，内部 AI 住 `agent` 节（见「内部 AI」节）。

## HTTP 路由（唯一后端入口，node:http 手写，127.0.0.1）

| 方法   | 路径                      | 说明                                                                                                                                                                                                                                           |
| ------ | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | /setup/status             | 依赖探针：{ready, deps[]}。ffmpeg 看 runtime/bin 与 PATH；渲染浏览器另查随包 Playwright 库 + 三平台浏览器缓存 / 系统 Chrome-Edge-Chromium                                                                                                      |
| GET    | /setup/preflight          | 用户事实报告（OS/内存/磁盘/GPU/网络）                                                                                                                                                                                                          |
| POST   | /setup/install            | SSE 自愈安装（单任务互斥）：不带 body = 首启闸门只补必装项；带 {depId} = 设置页逐项下载。ffmpeg 走 npmmirror + GitHub 兜底，chromium 走随包 playwright/cli.js                                                                                  |
| GET    | /projects/status          | {current:{dir,name,createdAt,format,style,studio,deliverable}?, projectsDir, projects:[{dir,name,exists,isProject}]}                                                                                                                           |
| POST   | /projects                 | body {name?, format, style?, size?} 新建工程并接管为 current；format 必填；name 留空自动命名；style 可省；size 是首页选的常用画幅（缺省按片型推导），落 project.json.size 后锁定                                                               |
| POST   | /projects/open            | body {dir} 接管为 current；缺 project.json 直接拒                                                                                                                                                                                              |
| POST   | /projects/close           | 退出当前工程：清 current 与 probeCache、关工作区/取消在跑的出片；不删文件、登记表保留                                                                                                                                                          |
| POST   | /projects/forget          | body {dir} 只从登记表摘除，不动目录                                                                                                                                                                                                            |
| POST   | /projects/duplicate       | body {size, name?, sourceDir?} 换画幅：复制源工程成新工程，写入目标 size、落 HANDOFF.md、返回交接包全文；旧工程零写入、不接管 current（调用方再 open）                                                                                         |
| POST   | /projects/delete          | body {dir, withDirectory?} 删工程：缺省只摘登记；连目录删需 UI 二次确认，当前打开的一律拒                                                                                                                                                      |
| GET    | /projects/thumb           | ?dir= 工程卡片缩略图：**生成过封面就先给封面**，否则成片抽帧 → 海报 → qa 拼图，都没有回 404                                                                                                                                                                                  |
| GET    | /projects/media           | 当前工程 media/ 列表（含 ffprobe 时长/分辨率）                                                                                                                                                                                                 |
| GET    | /projects/audio           | 当前工程 audio/ 列表                                                                                                                                                                                                                           |
| GET    | /projects/audio/probe     | query {name} 音频实测：ffprobe 时长 + ebur128 LUFS / True Peak；量不到回 {ok:false, reason}                                                                                                                                                    |
| GET    | /projects/frame           | query {ref, sec?} 抽一帧回 image/jpeg（`see_frame` 的 HTTP 面）                                                                                                                                                                                |
| POST   | /projects/media/import    | body {path, overwrite?} 拷入 media/，同时把源路径与内容指纹写进台账                                                                                                                                                                            |
| GET    | /projects/assets          | 素材台账：{file, origin, sha1, bytes, note, present, originAlive}；顺手补登手工文件                                                                                                                                                            |
| POST   | /projects/media/locate    | body {file, searchDirs?} 按指纹找回原片（origin 失效时用）                                                                                                                                                                                     |
| POST   | /projects/media/annotate  | body {file, note?, origin?} 补来源与备注                                                                                                                                                                                                       |
| GET    | /projects/preflight       | 出片前体检：时间轴空洞 / 帧数 / 引用 / SAR / 方向 / 小样时效 / 风格锁 / 分镜运动语法 / 声音设计 / **预览契约** / **预览音频**，回 {ok, checks[], verdict}                                                        |
| DELETE | /projects/media           | query {name} 删素材（连带代理），账本留痕                                                                                                                                                                                                      |
| GET    | /projects/journal         | 账本读（limit/afterId）；工作台 4s 轮询                                                                                                                                                                                                        |
| POST   | /projects/journal/consume | body {ids, by} 标记已消费                                                                                                                                                                                                                      |
| GET    | /projects/bpm             | query {name} 配乐拍实测：ffmpeg 解码走 shared/bpm-detect                                                                                                                                                                                       |
| GET    | /media/file               | 素材文件流（Range/HEAD）；`&proxy=1` 要 540p 代理                                                                                                                                                                                              |
| POST   | /tts                      | body {text,voice?,fileName?}；产物写 audio/，带词级时间戳                                                                                                                                                                                      |
| POST   | /tts/test                 | body {provider}；真合成一小段，音频 base64 回传供设置页试听                                                                                                                                                                                    |
| POST   | /prompt/create-card       | body {goal?, projectName?}；任务卡：有工程时注入全量现状，AI 拿卡直接开工                                                                                                                                                                      |
| POST   | /prompt/command-card      | body {instruction, projectName?}；就地改任务卡                                                                                                                                                                                                 |
| GET    | /inspirations             | 灵感库清单读：{version:1,items[]}，落 `<userData>/inspirations.json`，全局清单；一条 = 一句话（唯一必填）+ 可选大纲 + 可选简版分镜表 + 可选标签（片型/风格/画幅）+ 工程名称标签（纯展示） |
| GET    | /inspirations/item        | ?id= 按 id 读一条，回 {item} 或 {item:null}；MCP `read_inspiration` 的 HTTP 面 |
| GET    | /inspirations/current     | 当前灵感槽读：{current:{id,title,capturedAt,ageMs}\|null, item}；主进程内存槽、30 分钟过期，条目被删即回空；MCP `get_current_inspiration` 的 HTTP 面 |
| POST   | /inspirations/current     | body {id,title}：弹窗选中条目时上报「用户此刻在看哪条」，外部 AI 靠它定位「改这条」 |
| DELETE | /inspirations/current     | 清空当前灵感槽（关弹窗 / 切回首页时调） |
| POST   | /inspirations             | body 是 `{action:'create'\|'add'\|'update'\|'patch'\|'delete'\|'addProjectLabel'\|'removeProjectLabel', ...}` 的**按条写**（zod 全量校验后落盘，回整份最新库）：create/update/delete 给弹窗，add 给 AI 新建（只给内容、id 与时间戳由服务端造），patch 只带要改的字段给 AI，两个 ProjectLabel 动作是建工程成功后的追加式回写与删标签。服务端每次先读最新库只改那一条，弹窗与内外部 AI 同时改也不会互相抹掉；分镜时长是 estSec（预估），不是时间线的 t0/t1；**风格 slug 过白名单**（`main/inspiration/style-guard.ts` 从内置风格库读真名），编一个库里没有的 slug 直接回 400 并附最接近的候选，不让错值落盘 |
| GET    | /extensions               | 参考库清单（随包内置的风格图鉴 builtin-styles）                                                                                                                                                                                                |
| GET    | /extensions/ref           | query {extension, path}：读参考库文件（只读、64KB 截断、白名单围栏）；MCP 这一档不含工程根                                                                                                                                                     |
| GET    | /skills/catalog           | 内置海量风格卡（按分类分组）+ 用途选项（film-format.ts 5 型单源）；library.ready 恒 true                                                                                                                                                     |
| GET    | /skills/style             | query {slug}；返回该风格 STYLE.md 原文                                                                                                                                                                                                         |
| GET    | /skills/poster            | query {slug}；风格海报（只认随包内置 99 张 WebP，不扫本机库；缺图回 404 前端降级文字卡）                                                                                                                                                      |
| GET    | /studio/status            | 出片链现状：技能根 ready/root/source、studio.dir、scaffold、deliverable、build 状态                                                                                                                                                            |
| GET    | /studio/outline           | 只读时间轴：静态解析 studio/timeline.js 的 SHOTS/NARRATION/CUES（绝不 eval）；缺文件回 available:false                                                                                                                                         |
| GET    | /studio/stage             | 工作室模式阶段快照：阶段 / 下一道闸门 / 阻塞项 / 产物清单；由磁盘产物推导，`project.json` 不加 stage 字段（第二真相禁令）                                                                                                                        |
| POST   | /studio/stage/engage      | 转进工作室流程 = 落一份空 `studio/gates.json`（幂等；`start_studio` 的 HTTP 面）；此后 G1 开始生效，已有成片的工程直接停在 S6                                                                                                          |
| POST   | /studio/stage/pause       | body {action:'continue'\|'lean'\|'stop'}：阶段超时三选一；继续 / 降档（本工程改省档）都重新计时，停则保持暂停；选择落 `gates.json.controls`                                                                                       |
| POST   | /studio/gate              | body {gate:'brief'\|'style'\|'preview'\|'final', ok, pick?, picks?, slug?, fast?, reason?}：人点闸门；style 可选 1–2 张风格帧（picks 第一张作主风格）；撤销写 ok:false + revokedAt；`gates.json` 只存人的决定，不存画面事实 |
| POST   | /studio/stage/styleframes | 调 `render.mjs --directions` 出固定三张风格帧（页面按 `?dir=` 换方向）；输出只在 `studio/qa/styleframes/`                                                                                                                              |
| GET    | /studio/stage/styleframes | 风格帧清单与拼图路径（相对技能工程；展示走 `/studio/image`）                                                                                                                                                                            |
| POST   | /studio/focus             | 渲染进程在暂停 / 拖进度条 / 改选中 / 点发送时上报 {sec, playing, source, selected, frame}；主进程解析成镜头/旁白/音效/节拍并钉一次焦点                                                                                                        |
| GET    | /studio/focus             | 读当前焦点（dir 与过期校验后回 {dir, focus}）；MCP `get_focus` 与内部 AI 系统提示的 HTTP 面                                                                                                                                                   |
| DELETE | /studio/focus             | 关掉自动定位或换工程时清空槽                                                                                                                                                                                                                     |
| GET    | /studio/focus/frame       | 当前焦点帧 JPEG 字节流（512 宽合成画面）；MCP `see_current_frame` 的 HTTP 面                                                                                                                                                                     |
| GET    | /studio/file              | 成片/验收拼图文件流（kind=mp4 或 poster，Range/HEAD）                                                                                                                                                                                          |
| HEAD   | /studio/file              | 同上                                                                                                                                                                                                                                           |
| GET    | /studio/image             | 会话区图片：只读技能工程内 png/jpg/jpeg/webp/gif，双围栏挡穿越                                                                                                                                                                                 |
| GET    | /studio/source            | 读技能工程源码（行窗 + 名单围栏）；`read_studio_file` 的 HTTP 面                                                                                                                                                                               |
| POST   | /studio/source            | 整份覆盖技能工程源码（不是补丁）；`write_studio_file` 的 HTTP 面                                                                                                                                                                               |
| POST   | /studio/run               | body {action:'scaffold'、'build'、'verify'、'preview'、'long'…}：缺省阻塞到终态，MCP 出片工具共用；`build` 可传 `wait:false` 发起即回 jobId（长片用 `chapters`，省略则读磁盘清单）。失败回 {ok:false, error, digest}                          |
| POST   | /studio/cover             | 封面出图：把 `studio/cover.html` 渲成 `studio/cover/cover.png` 并登记 `project.json.cover`（阻塞到终态）；不跑 qa、不碰 deliverable、不产 mp4；回 {ok, stamp, relative, error}。UI 不提供按钮——改 `cover.js` / `cover.html` 后主进程会自动调它（防抖 + 同工程串行） |
| GET    | /studio/cover             | 封面现状（只读）：`cover.js` 里 `window.COVER` 的文案与配色、有没有出过图（rendered）、用户此刻在封面上打的标记（marks，只在封面态算数）；`get_cover` 的 HTTP 面                                                                                |
| GET    | /studio/cover/frame       | 封面画面字节：用户停在封面态时给带标记圈的实时那张（JPEG），否则给登记过的 PNG；`see_cover` 的 HTTP 面                                                                                                                                        |
| POST   | /studio/audio/synth       | 内置引擎合成配乐/音效并落 audio/；判别键是 action 不是 kind                                                                                                                                                                                    |
| POST   | /studio/audio/vo-draft    | audio/ 口播产物 → 顺序排布的 VO 草稿（voLiteral 可直接贴进 timeline.js；只读不落盘）                                                                                                                                                           |
| GET    | /studio/preview/*         | 预览静态托管（后缀白名单、no-store）；index.html?host=takeone 注入预览桥——「改完就能看见」，不产 mp4；URL 带 film=W,H 时是导演视图（W,H 必须等于成片 --size、禁止减半；逻辑坐标=成片，画布铺满监视器按 contain 缩放，preview.js 叠虚线成片框）。同一前缀也发 `cover.html`（封面页，静态一张，同样注入桥）；老工程缺 `cover.html` / `cover.js` 时，这一条会在发文件前从 starter 幂等补一份（只认这两个文件名，其余 404 照旧）；技法库 `kit.js` 同理（只认主链与 `long/chapters/<id>/` 两种位置） |
| HEAD   | /studio/preview/*         | 同上                                                                                                                                                                                                                                           |
| GET    | /studio/media/*           | 工程素材静态托管（media/ 只读）：页面在 studio 里用 ../media/ 引图，URL 规范化后落这里——不挂载则画面全是占位色块                                                                                                                               |
| HEAD   | /studio/media/*           | 同上                                                                                                                                                                                                                                           |
| GET    | /studio/audio/*           | 工程音频静态托管（audio/ 只读，Range/HEAD）：预览页 ../audio/ 引用走这里                                                                                                                                                                       |
| HEAD   | /studio/audio/*           | 同上                                                                                                                                                                                                                                           |
| GET    | /studio/workspace         | 工作区导航状态 {open,url:null}                                                                                                                                                                                                                 |
| POST   | /studio/workspace         | body {action:'open'\|'close'}；只把主窗口导到 StudioPage，不起子进程、不开第三方页面                                                                                                                                                            |
| GET    | /studio/review-file       | 审片材料流（kind 白名单映射固定文件名）                                                                                                                                                                                                        |
| HEAD   | /studio/review-file       | 同上                                                                                                                                                                                                                                           |
| GET    | /studio/review-digest     | 最新审核报告的人话摘要；`read_qa` 的 HTTP 面                                                                                                                                                                                                   |
| GET    | /studio/review-materials  | 本轮导出材料清单；`render_strip` 的 HTTP 面                                                                                                                                                                                                    |
| GET    | /settings                 | {projectsDir, resumeLastProject, lastProjectDir, tts（无 key）, doubaoKeySet, agent（无 key）, agentKeySet}                                                                                                                                    |
| POST   | /settings                 | body {projectsDir?, resumeLastProject?, tts?, agent?} 局部保存；路径传空串=清除；key 传空串即清除                                                                                                                                              |
| GET    | /system/disk              | ?dir= 所在盘 statfs + 工程目录整树占用（设置页磁盘卡）                                                                                                                                                                                         |
| GET    | /system/about             | 关于页：{appName, developer, version, repoUrl, runtime:{electron,node,chrome,platform}, thirdParty[]}（单源 shared/about.ts）                                                                                                                  |
| POST   | /agent/run                | body {prompt, dir?, role?, systemPrompt?, script?, roleScripts?}；受理回 {runId, status}；dir 省略 = 首页讨论态                                                                                                                                |
| GET    | /agent/status             | 状态快照 {state, runId, dir, role, turns, tokens, costUsd, pendingApproval, pendingBrief, error…}                                                                                                                                              |
| GET    | /agent/history            | ?dir= 会话落盘快照 {history:[{role,text}]}：重开工程后恢复会话区；工具/过程帧不入镜                                                                                                                                                            |
| GET    | /agent/mcp                | MCP 接入信息 {bridgePath, configJson}                                                                                                                                                                                                          |
| GET    | /agent/roles              | 五张角色卡原文；`?role=` 只取一张，认不出回 404                                                                                                                                                                                                |
| GET    | /agent/events             | SSE 事件流：?after=<seq> 补看 + 实况；客户端断开不影响 run                                                                                                                                                                                     |
| POST   | /agent/steer              | body {text}；运行中改需求（pi 原生注入），无活跃 run 400                                                                                                                                                                                       |
| POST   | /agent/approve            | body {callId, decision, note?}；gated 工具的点头/否决                                                                                                                                                                                          |
| POST   | /agent/cancel             | 取消当前 run（审批挂起中也能取消）                                                                                                                                                                                                             |
| POST   | /agent/handoff            | body {projectName?, brief?}；任务书接管到既有工程并起 S1（不建工程）；没有待批方案 400                                                                                                                                                         |
| POST   | /agent/abandon            | 散会：收掉讨论态 run、任务书按 abandoned 归档；工程会话拒绝                                                                                                                                                                                    |
| POST   | /agent/test               | 内部 AI 连通性测试，不落盘不开会话                                                                                                                                                                                                             |
| POST   | /assistant/run            | 鹿溪助手起一轮（body 同 /agent/run）；起跑前按闲置天数判归档，回 {runId,status,archived}；第三个 AgentService 实例，assistant:true，sessionKey=`assistant`，dir 恒 null |
| GET    | /assistant/status         | 助手状态快照（与 /agent/status 同形，独立实例） |
| GET    | /assistant/history        | 助手会话历史（`<userData>/agent/sessions/assistant/main.jsonl` 的 user/assistant 回放）；顺带判归档，回 {history,archived}，归档后 history 为空 |
| GET    | /assistant/events         | 助手 SSE 帧流（?after=<seq> 补看 + 实况），与 /agent/events 两套桶 |
| POST   | /assistant/steer          | 助手会话运行中插一句 |
| POST   | /assistant/cancel         | 取消助手当前 run |
| POST   | /assistant/approve        | 助手会话的 gated 工具点头 / 否决 |
| POST   | /ui/context              | 渲染层上报界面快照 {page,dialog,projectDir,focus,subject}（节流 400ms），主进程内存单例，不落盘 |
| GET    | /ui/context              | 读界面快照（超 60s 回 null）；get_ui_context 工具与外置 AI 同一口径 |
| POST   | /inspiration/agent/run    | 灵感会话起一轮：body {prompt, inspirationId}；**独立 AgentService 实例**，与 /agent/* 的 run 可同时跑 |
| GET    | /inspiration/agent/status | 灵感会话状态快照（形状同 /agent/status）；单 run 只在灵感侧，不占主会话 |
| GET    | /inspiration/agent/history | ?inspirationId= 该条灵感的会话落盘快照 {history}；每条灵感一份独立 sessionKey |
| GET    | /inspiration/agent/events | 灵感会话的 SSE 帧流（?after=<seq>）；与 /agent/events 两套桶，物理上不串 |
| POST   | /inspiration/agent/steer  | 灵感会话运行中插一句 |
| POST   | /inspiration/agent/cancel | 取消灵感会话当前 run |
| GET    | /account/state            | 登录态 {?refresh=1 强问云端}：{errCode:0, state:{loggedIn,uid?,nickname?,avatar?,email?,hasPassword?,tokenExpiredAt?}}；token 本体只在主进程（userData/account.json，safeStorage 加密优先） |
| POST   | /account/login/password   | body {username（邮箱或用户名）, password} → 邮箱/账号密码登录（云端 accountLogin） |
| POST   | /account/register         | body {email, code, password} → 邮箱验证码注册（注册即登录，云端直接签发 token；不发试用） |
| POST   | /account/login/alipay/start | 支付宝扫码（浏览器授权流）：生成 state + 系统浏览器打开官方授权页（openExternal，不弹应用内新窗口）；手机确认后支付宝 GET 回调 takeone-auth-callback 云函数暂存 authCode |
| GET    | /account/login/alipay/poll | 扫码会话轮询并推进（主进程代问云端 alipayPollScan 取一次性 authCode → alipayLogin）：{errCode:0, status:waiting\|done\|cancelled\|error\|pending-deletion, state?, error?, deleteAt?}；done 附最新登录态并收敛会话 |
| POST   | /account/login/alipay/cancel | 用户在弹窗取消等待：waiting → cancelled（云端会话作废） |
| POST   | /account/login/alipay/resume | 恢复期账号（pending-deletion）确认恢复：主进程用内存里的 resumeTicket 调云端 cancelDeletion，成功即登录 |
| POST   | /account/logout           | 登出：云端尽力而为 + 必清本地 |
| POST   | /promo/dismiss            | 用户点掉推荐卡：落 settings.promoDismissedAt，当天（本地自然日）不再显示，隔天自动回来 |
| GET    | /account/avatar           | ?code=a01..a20 内置头像 PNG（resources/avatars，与 lazyfilm 同源资源池）；云端 randomAvatar 发的编号经这里出图，编号正则白名单挡穿越 |
| POST   | /account/email/send-code  | body {email, scene:'register'\|'bindEmail'\|'resetPassword'}：发邮箱验证码（限流/防枚举文案云端直通，Resend 模板按 takeone 发件身份） |
| POST   | /account/email/bind       | body {email, code}：绑定/换绑登录邮箱（需登录） |
| POST   | /account/password/set     | body {password, oldPassword?}：设置/修改密码（需登录；已有密码必须带旧密码，云端校验） |
| POST   | /account/password/reset   | body {email, code, password}：忘记密码重置（免登录）；成功后本地会话一并清掉重新登录 |
| GET    | /usage/heatmap            | 创作热力（设置·账号页）：{errCode:0, state:{days,grid(52×7),today,todayCount,total,lastSyncedAt?}}；口径=出片成功（build/long）+导入素材各 +1，落盘 userData/usage-heatmap.json；登录后自动与云端聚合（**独立集合 takeone_heatmap，与 lazyfilm 的 user_heatmap 物理隔离**），未登录=纯本地自记 |

失败一律 `{error: 人话}` + 4xx，不静默。账号路由例外分层：**请求体不合契约** 400 fail()；**云端业务失败** 200 + `{errCode, errMsg}` 信封直通（errMsg 人话，renderer 只展示）。

## 引用与编辑口径

- 媒体引用唯一语法：`@media/<文件名>`（单源 `project-schema.ts`）。不存在就拒，不模糊匹配。
- 指令框 token 六种（单源 `src/shared/command-tokens.ts`）：`[shot:<镜头id>]`、`[seg:<旁白id>]`（指向 timeline.js 里真实存在的 SHOTS / NARRATION）、`[frame:<秒数>]`、`[cue:<音效名>@<秒>]`（指向 timeline.js 的 CUES）、`[media:@media/<文件名>]`、`[file:<绝对路径>]`。拖帧载荷单源 `src/shared/frame-drag.ts`。
- 草稿模型 `src/shared/command-draft.ts`（有序 parts：text｜ref），`serializeDraft` 拼回 token 文本。
- 指令框是**人对 AI 说话的唯一入口**：拖时间轴条块、音效卡、素材卡、监视器画面、系统文件都落成行内引用卡；旁白卡单拖时额外带上它的配音 `[media:@media/vo-….wav]` 与这句文案原文（`attachVoAudio()` 按命名与落位配对，对不上不硬凑）。
- 监视器 `Monitor.tsx` 是自绘预览（不用原生 `<video controls>`）；画面整块是拖拽源，canvas 抓真帧兼作拖影；`/studio/file` 已发 CORS `*`。播放头任意秒可拖；自定义 MIME 被过滤时 `text/plain` 兜底仍是合法 token。
- 编辑器快捷键：空格播放/暂停、←/→ 走一秒、Shift+←/→ 逐帧（焦点在输入框时不劫持）。
- 预览代理：视频导入自动生成 540p 代理（宽 >720），换素材后作废重生成。
- renderer CSP 已放行 media/img 的 `http://127.0.0.1:*`。
- 字幕：`src/shared/subtitle.ts` 吃词表（词边界断行，默认单行 ≤14 字 / ≤5s）。

## 片型与风格

- **片型** `src/shared/film-format.ts`：5 型单源（explainer 知识科普 / textbook 教材动画 / promo 产品宣传 / feed 营销号 / vlog 实拍剪辑），带 `clock` / `sources` / `paints` / `energy` / `doctrine`（进 agent 系统提示与任务卡）。建工程时选定、落 project.json，AI 改不了。
- **风格从内置卡里挑**：`GET /skills/catalog` 列全部风格卡、`GET /skills/style?slug=` 取 STYLE.md 原文，都读 `builtinStylesRoot(app.getAppPath())`。工程只存引用。
- **风格卡文本内置**：`resources/lemo-styles/` 带 100 份 style.json + STYLE.md + FLASH.md（MIT 文本）与 LICENSE / ATTRIBUTION.md / BUILTIN.json / CORE.json / INDEX.md / FLASH-SPEC.md，随包分发、换机零设置。设置里的「风格库目录」与 `skillLibraryDir` 字段已删。
- **海报随包内置（2026-11-07，2026-11-17 补齐 99 张 WebP）**：99 张 960×540 WebP 平铺在 `resources/lemo-styles/posters/<slug>.webp`。许可核实过上游 README「Licence」节：demo 静帧 = CC BY 4.0，明文允许分发与商用，条件是署名 LemoLab + 仓库链接（ATTRIBUTION.md 与设置「关于」页已做）；此前「上游红线禁止分发」是误记，上游并无此约束。**2026-11-21 起海报根只认这一处，不扫本机 lemo 库**：别的机器没有库，本机旧库还只有 66 张、会盖掉随包 99 张让 33 张卡退化成文字。个别风格缺图仍 404 降级纯文字卡。demo 影片本体与三条配音音轨仍不随包。
- **AI 读风格图鉴不断链**：`installedCardExtensions()` 注入虚拟记录 `builtin-styles`（dir = 内置根）走同一条 list_extensions / read_ref 通道。
- **弱模型蒸馏层（FLASH.md，100 张已全部配齐）**：`styles/<slug>/FLASH.md` 是 STYLE.md 的中文执行清单（硬常量 / 画面清单 / 禁用项 / 两组范例 / 自检清单），格式与批量蒸馏提示词见 `resources/lemo-styles/FLASH-SPEC.md`；硬常量一律从原文抄，禁止自行编造 hex，覆盖率门禁见 `test/styles-flash.test.ts`。**用哪份由 AI 自己判断**：先读原文，颜色/字体/镜头/节奏都能定到具体值就照原文；落不出来（抽象、在猜、给不出可引用值）再读 FLASH.md，冲突以原文为准。没蒸馏的风格读不到 FLASH.md 不算错。`scripts` 侧无硬编码路由——不使用模型档位表强切，避免「档位高但只是聊得慢」的误判。
- **自检清单是硬闸**：施工态与审核角色都要按 FLASH.md 的自检清单逐条核对（每项能指出对应实现），没有清单就按原文 not / never 自查。
- **第 0 帧必须能看**：预览打开就 seek(0)，桥不管画面黑不黑——「开场从纯黑淡入」在编辑器里就是一块黑屏。写法：开场元素给大于 0 的基础量，第一帧就要有轮廓或光。
- **常用画幅预设（2026-11-09）**：单一真源 `FILM_SIZE_PRESETS` / `isFilmSize()` 在 `src/shared/project-schema.ts`，现有 6 档：1920x1080（16:9）、1080x1920（9:16）、1080x1080（1:1）、1080x1350（4:5）、1440x1080（4:3）、2520x1080（21:9）。**全部短边 = 1080**，于是 `U = min(W,H)/1080` 恒为 1：换比例只重排版，不连字号与线宽一起缩放。首页新建工程中栏有比例选择卡（默认「按片型推荐」，点了就显式落 size）；MCP `create_project` 收 `size`；任务卡「出片画幅」行与 `get_status` 都能让外部 AI 读到；内部 AI 由 `AgentService.loop()` 每轮把当前工程比例与「按 stageSize() 的 W/H 推导、别写死 1080p 绝对坐标」注入系统提示。
- **画幅锁定（2026-11-09）**：`project.json.size` 只认上面的常用预设，在**建工程这一刻**一次选定，建好后**没有改它的入口**（`/projects/size` 与 `setSizeAt` 已删，监视器右上角只剩只读标签 + 说明卡）。换比例不是裁切：必须 `POST /projects/duplicate`（MCP `duplicate_project`）复制出一个新工程，写入目标 size，再让 AI 按新画幅重新排版；旧工程零写入。目标只要与源画幅**不同**即可（同方向换比例如 9:16 → 4:5 也允许）。复制只带工程事实（project.json、media/、audio/、studio/ 源码），不带 out/、qa/、preview/、缓存、旧账本与旧交接包；`deliverable` 清空。复制不接管 current，调用方必须再 `open_project`——绑 current 的源码与出片工具才不会写回旧工程；出片任务在跑时拒绝复制。
- **交接包 HANDOFF.md**：复制时由 `src/shared/handoff.ts` 生成，落新工程根并随 duplicate 返回值带回。内容 = 目标画幅/片型/风格 + timeline.js 开头与 index.html 里 W/H/U、写死坐标的摘录 + 源账本最近条目 + 旧会话最后几条 assistant 结论 + qa 指引 + 适配纪律 + 任务卡原文（复用 `buildCommandCard`）。**会话 key = 工程目录 SHA1，复制即断链**：旧会话不迁移，交接包是新会话唯一依据。内部 AI 由 `AgentService.loop()` 每轮随系统提示自动带上（工程级上下文，不写回会话文件、压缩不碰）；外部 AI 把返回的 handoff 当新会话第一条上下文。内部 AI 工具面刻意没有 duplicate/open_project，遇到换画幅只能给引导话术，不能自己跨工程复制。

## 出片引擎（motion-showreel，完全内置）

- **随包分发**：技能整体在 `resources/motion-showreel/`（electron-builder `asarUnpack: resources/**` 保证打包后是真文件路径）。定位优先级：显式 override（服务/测试注入）→ `TAKEONE_SHOWREEL_DIR` 环境变量（开发调试逃生口）→ 包内资源（`main/skills/locate.ts`，main/index.ts 启动时注入打包形态路径）。设置页无技能根配置项。
- **运行时依赖**：scripts 需要 playwright（`resources/motion-showreel/scripts/node_modules`，已 gitignore）。`postinstall` 与 `build:*` 前置的 `scripts/ensure-render-deps.mjs` 会保证它在位（打包前是严格模式，缺则中断构建），手动补用 `npm run skill:deps`；`electron-builder.yml` 显式 include 这层嵌套 node_modules。CLI 由 `ELECTRON_RUN_AS_NODE=1` 用 Electron 自身当 node 跑。
- **浏览器二进制不随包**：Playwright 库随安装包分发，Chromium 只落在用户目录缓存（Win `%LOCALAPPDATA%/ms-playwright`、Mac `~/Library/Caches/ms-playwright`、Linux `~/.cache/ms-playwright`，或 `PLAYWRIGHT_BROWSERS_PATH`）。设置页「运行时」把它列为可选下载项，点下载用随包 `playwright/cli.js install chromium` 装到同一缓存；系统已装 Chrome / Edge 也算就绪（`launch()` 的 channel 兜底）。三平台安装包都不带浏览器，别把浏览器塞进包里。
- **唯一进程通道** `main/skills/runner.ts`：只放行 `sh build.sh` / `sh scaffold.sh` / `node <白名单 CLI>.mjs` 白名单形态（含 `audio.mjs build`，用于预览自动混音），cwd 固定技能工程目录，注入 `SKILL` 覆盖 scaffold 写死的本机路径，超时分级、单任务互斥、取消杀整棵树。日志滚在 `studio/qa/`。
- **project.json 只增索引**：`studio.dir` 与 `deliverable`，不解析技能目录、不把画面状态写回来。
- **只带出片链，不带上游文档**（2026-11-15 清掉）：`SKILL.md` / `README.md` / `README.zh-CN.md` / `references/`（含 `references/styles/` 45 份）已从包内删除，仓里由 `test/timeline-contract.test.ts` 钉住别再带回来。原因是它们描述的是上游那套「先 brief 再 review」的工作流，与本仓的编排纪律冲突——AI 一读就按另一套标准做片，红线写得再多也压不住。风格图鉴以 `resources/lemo-styles/`（`read_ref` 的 `builtin-styles`）为唯一来源；包内只留 `scripts/`、`assets/starter`、`manifest.json`。新增文档请写进本仓 `AGENT.md` / `README.md`，别塞回技能根。
- **时间轴形状契约 `src/shared/timeline-contract.ts`（单源）**：界面按静态解析读 `timeline.js`，AI 却可能换写法（`at`/`dur`、`CUTS.map`、展开、嵌套对象、表达式时间），源码照样落盘、轨道却是空的——到出片前才暴露。所以契约只有一份文字，三处共用：绑工程系统提示（`agent/service.ts` 注入 `TIMELINE_CONTRACT_TEXT`）、落盘闸（`skills/project.ts` 的 `writeStudioSourceAt` 先调 `timelineSourceProblem`，`timeline.js` 没有 SHOTS / 镜头数比源码少 / 有零长度镜头 / CUES 少条 一律拒写并回契约全文）、preflight 失败文案（`TIMELINE_SHAPE_HINT`）。**没有强制写入的逃生口**：围栏层（`studio-files.ts`）仍只搬不透明文本，语义闸放在编排层。契约样例 `TIMELINE_CONTRACT_SAMPLE` 必须能过解析，改契约或改解析器分家就红。
- **P1 去模板化（2026-11-16）**：`timeline.js` 的 `STYLE_LOCK` 是「这条片子长什么样」的主声明（slug / palette / type / subtitle / moves / signature / transitions），分镜带扁平的 `move` / `composition`。**混用（2026-11-18，可选）**：`STYLE_SET = { key: {...同构字段} }` 注册第二、三套风格，分镜用 `style: "key"` 归属，不写 `style` 的归主风格；上限 3 种、每种至少 2 镜、镜头 move 只能取自己那套的 moves、两套之间要共享一个色值或字体。`shared/studio-outline.ts` 只读解析它们（`parseStyleLock` / `parseStyleSet`，注释里的示例不算）；`skills/preflight.ts` 判三类问题：`style-lock`（缺锁 / 少于 3 色 / 少于 4 种 move / 签名不在 moves 里 / 转场少于 2 种，以及混用的归属与词表）、`style-bridge`（仅混用片出现：共享元素与切换转场）、`shot-grammar`（≥4 镜却少于 4 种 move、镜头没写 move、签名动作没用上、所有镜头同一构图）。starter 与契约样例都带一份完整锁，AI 抄的是能直接用的形状。
- **预览可播可听（宿主侧兜底，不是靠 AI 记性）**：
  - 契约 `window.render(t)` / `window.DUR` / `window.READY=true` 必须在 `index.html` **顶层 await 之前**挂好——宿主在模块求值期读它们，挂到 `document.fonts.ready` 之后就会出现"能画第一帧、点了播放没反应"（真机反复踩）。preflight 的 `preview-contract` 会 fail 拦下写法错误；预览桥把等待窗与技能侧 `preview.js` 对齐到 180s，迟挂上的契约也会被补挂 bare 模式；`window.FILM.dur` 可作 DUR 兜底。
  - 预览音频不再等出片：`score.mjs` / `score.tone.js` 一落盘（写工具或 watcher 都算）就自动跑受控 `audio.mjs build score.mjs --out audio/music.wav`，`preview.js` 探测到它立即有声；账本记 `studio audio/music.wav` 触发监视器重载。失败原因走 `/studio/status` 的 `audioError` 显示在监视器。preflight 的 `preview-audio` 没产物时给 warn，提醒等混音完成。
- **P2 声画验收（2026-11-16）**：静态侧在 preflight 的 `sound-design` 检查——音效少于 3 条（≥12s）判 fail，家族少于 3 类 / 配乐铺底不足 70% / 长片无 HOLDS / 旁白从不跨切点给 warn。渲染侧新增 `render.mjs --art-check`：按镜头各采样 3 帧，用 bounds + text hook 量空镜、整片重复构图、全片元素不动、字幕压在运动主体上；默认 `--fail-on empty`（HOLDS 内的黑场不算空），其余给 warn。两者都不假装能判断颜色、质感与审美。

## 素材、配音与配乐

- 配音 provider（`src/main/tts/provider.ts`）：edge（词级时间戳）、doubao（字级时间戳）、silent（无 key 空跑）、http（外置）。音色目录单源 `src/shared/voice-catalog.ts`：两边都是**人工筛的常用子集**（豆包 32 个 2.0 音色，resource 用 seed-tts-2.0），清单外的音色照样能用——设置页选「自定义」直接填 voice_type，不联网、不额外配密钥。
- 词级时间戳契约 `src/shared/tts-words.ts` 的 `WordTS {w,start,end}`：口播对齐基准，字幕也从它现算。
- 落地通道 `synthesizeIntoProject()`：合成 → 落 audio/ → 实测头部静音存 `audioOffsetSec`。HTTP `/tts` 与工具 `tts_synthesize` 同一条。
- 配乐音效自合成：主路径是 `src/main/audio/session-builder.ts`（把 `MusicSpec` 翻成技能大引擎的 session 编排：8 种风格**各有自己的编排骨架**——和声节奏 1/2/4 小节、和声语言（`readChord`：三音改写 sus4/sus2、色彩音 9/maj7/6/b9/4、转位、低音改写 fifth/third/pedal/octave）、pad 行为长音/反拍短和弦/每拍脉冲/渐入、和弦排列、琶音走向、军鼓位声部、鼓在哪几小节响、有没有旋律主题；再叠上各自的鼓型/贝斯型/琶音池与质感底层，seed 在其中挑变体）；技能目录缺失时回退 `src/main/audio/synth.ts`（零依赖保底，23 种音效每种一个声）。真曲走 `GET /projects/bpm` 量拍。别把配音当配乐量。
- 编排与混音分两步：`planBgm(spec)` 是纯函数，产一张「哪一层在第几拍响」的落点表；`buildBgm` 才加载引擎出声。风格差异只能对**结构**下断言——比较两段 wav 的字节是错的（换音色就过半，测试全绿而人耳还是同一首，2026-11-15 第二遍实测踩过）。`eventLayer()` 给事件分层（kick/hat/backbeat/fill/bass/pad/arp/hook/bed）。
- 音效词表分四类（转场 / 落点 / 细节 / 氛围），工具描述与系统提示都要求按**画面事件**挑：普通落点用 `thud`，只有全片最重要的一两处才用 `impact` / `boom`。starter 的 CUES 必须示范多类，不只是 impact + shimmer（`test/timeline-contract.test.ts` 有守卫）——它是 AI 唯一的参照。

## 外部 AI（MCP）

`mcp/index.ts` 是 stdio 薄转发器：每个工具 = 回环 HTTP 一次调用，业务规则只在主进程。入参 schema 直接取 `shared/agent-contract.ts` 的 `.shape`——内外部 AI 同一份参数契约。

**44 条，按干活顺序分组**：

| 组     | 工具                                                                                              | 干什么                                                                                                              |
| ------ | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| 现状   | `get_status`                                                                                      | 工程 + 骨架 + 出片状态 + 工作室阶段（只读；stage / blockers 一直在，没进流程时 engaged=false）。**每条会话第一步**  |
| 工程   | `create_project`（format 必填、size 按用户选的画幅传）、`open_project`、`duplicate_project`       | 建 / 接管工程；换画幅走复制新工程，返回 HANDOFF.md 全文，创建后必须 `open_project` 切过去                           |
| 开工   | `start_studio`                                                                                     | 普通对话返修不收敛、用户同意后转工作室流程（阶段 + 四道人工闸门）；无预算档位                                      |
| 素材   | `list_media`、`import_media`、`locate_media`、`annotate_asset`                                    | 列 media/（带 origin 与指纹）；外部文件复制进 media/；按指纹找回原片；补来源与备注                                  |
| 参考   | `list_extensions`、`read_ref`                                                                     | 内置风格图鉴；读 STYLE.md 原文                                                                                      |
| 灵感   | `list_inspirations`、`read_inspiration`、`get_current_inspiration`、`update_inspiration`、`create_inspiration`、`delete_inspiration` | 读清单 / 读单条全文 / 读「用户此刻打开的是哪条」（主进程内存槽，30 分钟过期，回 null 就先问）/ 改内容与标签（先读后写）/ 新记一条 / 删一条。灵感是全局清单，条目带片型、风格、画幅标签与工程名称标签；没建工程也能用 |
| 音频   | `list_audio`、`detect_bpm`、`probe_audio`、`vo_draft`、`tts_synthesize`、`synth_bgm`、`synth_sfx` | 配音（词级时间戳）、VO 草稿（实测时长的顺序排布）、合成、量拍、实测响度                                             |
| 源码   | `read_studio_file`、`write_studio_file`                                                           | 行窗读 / 整份覆盖技能工程源码                                                                                       |
| 出片   | `preflight`、`scaffold_project`、`render_preview`、`run_build`、`run_verify`、`run_long_film`     | 出片前体检（空洞 / 帧数 / 比例 / 引用 / 小样时效 / 风格锁 / 分镜运动语法 / 声音设计）/ 骨架 / 小样 / 出片 / 复核 / 长片。除 `run_build` 为异步 jobId 外均阻塞到终态，失败带 digest |
| 看与审 | `see_frame`、`get_focus`、`see_current_frame`、`read_qa`、`render_strip`                          | 抽素材帧当 image 内容块；读用户停在哪一帧（封面态给换面与标记）；看那一帧合成画面；读审核摘要；列导出材料             |
| 封面   | `get_cover`、`see_cover`、`render_cover`                                                          | 读封面现在写的什么 / 出没出过图 / 用户标了哪几处；看封面画面（带标记圈）；显式重出 PNG 并登记（改完 cover.js 已自动出图，这条用于要立刻确认成图时），不碰成片与 deliverable |
| 账本   | `get_journal`                                                                                     | journal.jsonl 最近条目                                                                                              |
| 角色   | `list_roles`                                                                                      | 五张角色卡原文，**照卡自己扮演**                                                                                    |
| 杂项   | `create_card`（给人粘贴）、`open_workspace`（把主窗口导进应用工作台）                             |                                                                                                                     |

三条设计约束：

1. **出片类尽量走阻塞语义**（`POST /studio/run`）：scaffold / verify / preview / long 一次等到终态；只有 `run_build` 因宿主调用超时用 `wait:false` 返回 jobId，再用 `get_status` 轮询。没有 SSE 消费方；`server.requestTimeout = 0` 为分钟级同步 POST 放开。
2. **业务失败用 `ok:false` + `isError`，不用 4xx**：出片没过 qa 是结果不是请求错误，4xx 会把 digest 丢掉。
3. **角色卡是「读卡」不是「转交」**：`delegate` 不进 MCP——外部宿主本身就是模型，它要的是口径与工具白名单。

验证：`node --test test/mcp-bridge.test.ts`（工具面契约门禁）、`node mcp/smoke.ts`（真握手）、`node scripts/mcp-flow.mjs`（全流程）。改动都落 `journal.jsonl`（source=agent）。

**临时文件纪律（2026-11-16 真机事故）**：宿主（Claude Code / Cursor / 其他 MCP 客户端）的工作目录常是**源码仓或工程根**，一次量产五条片子就在根目录留下 64 个 `.tmp-*`（探测脚本、截图、词表导出）。规矩只有一条：**临时文件一律写系统临时目录**（`%TEMP%` / `$TMPDIR` / `os.tmpdir()`），要长期留的放 `.workbuddy/scratch/`，绝不写进仓库根、工程根或 `studio/`。`.gitignore` 里的 `/.tmp*` 与 `/words-*.json` 只是兜底，不是许可。

## 内部 AI（harness = pi）

- 位置：`src/main/agent/`——`pi.ts` 是全项目唯一碰 pi 的文件（ESM-only，`new Function` 造原生 import 装载，bundler 看不见），`service.ts` 单 run 状态机 + 事件单源，`tools.ts` 工具工厂，`roles.ts` 子循环提示拼装，`routes.ts` HTTP 面，`session.ts` 会话落盘，`lifecycle.ts` 过期规则。契约单源 `src/shared/agent-contract.ts`。
- 一次一个 run。**会话要么绑死一个工程目录，要么完全不绑**（首页讨论态）：`dir` 出生时定死、永不读 `ProjectService.current`，跳页串不了写入目标。
- 工具面 47 条，三分轨（描述符即白名单）：
  - **读轨 23 条**：`list_extensions`、`read_ref`、`propose_brief`（homeOnly）、`list_media`、`locate_media`、`preflight`、`see_frame`（多模态，需 agent.vision）、`get_focus`（读当前焦点）、`see_current_frame`（看当前焦点帧，需 agent.vision）、`get_cover`（读封面文案与标记）、`see_cover`（看封面，需 agent.vision）、`list_audio`、`get_journal`、`detect_bpm`、`read_qa`、`render_strip`、`read_studio_file`、`probe_audio`、`vo_draft`、`list_inspirations`、`read_inspiration`（后两条只在灵感 / 助手会话出现）、`get_ui_context`、`list_projects`（后两条只在助手会话出现）。
  - **写轨 17 条**：`write_studio_file`、`start_studio`、`tts_synthesize`、`synth_bgm`、`synth_sfx`、`import_media`、`annotate_asset`、`delegate`、`update_inspiration`、`create_inspiration`、`delete_inspiration`（最后三条只在灵感 / 助手会话出现）、`navigate`、`create_project`、`open_project`、`close_project`、`handoff_to_project`、`direct_project_agent`（最后六条只在助手会话出现）。`start_studio` 只改流程元数据，不进任何角色卡。
  - **gated 轨 7 条**：`scaffold_project`、`run_build`、`render_preview`、`run_long_film`、`run_verify`、`render_cover`、`open_workspace`。gated = 总编专属；其中只有 `run_build` 与 `run_long_film` 要用户点头（scaffold/preview/verify/cover 不产交付物；open_workspace 只导航，都不拦）。七条**不进任何角色卡**（审批槽一次一个 callId）。小样只落 `studio/preview/`、封面只落 `studio/cover/`，都碰不到成片。
  - 主 / 灵感会话刻意没有 create_project/open_project（建工程属于交接时序）、没有 shell。工具面按 `needsProject` 裁剪：dir=null 摘掉所有绑工程的工具，工程态反过来摘掉 homeOnly。**全局鹿溪助手例外**：它不绑工程，另有 create_project / open_project / close_project / navigate / handoff_to_project / direct_project_agent 六条应用控制面工具，见下方「鹿溪助手」一节。
  - **灵感库五条只给灵感会话**：`list_inspirations` / `read_inspiration` / `update_inspiration` / `create_inspiration` / `delete_inspiration` 在 `INSPIRATION_TOOL_NAMES` 里，主页 S0 与编辑器 S1 的工具面**一条都没有**（两个会话的活是把灵感实施成片子），只有弹窗右侧的灵感会话（`ctx.inspirationId`）能拿到，外部 MCP 仍保留五条。五条也不进任何 `AGENT_ROLE_CARDS[].tools`。`update_inspiration` 走 `POST /inspirations` 的 `patch`（title / outline / shots / tags），`create_inspiration` 走 `add`（只给内容，id 由服务端造），`delete_inspiration` 走 `delete`；都只改指定的那一条，弹窗与 MCP 同时改也不会互相抹掉。
  - **灵感会话是独立实例**：`/inspiration/agent/*` 由第二个 `AgentService` 驱动（`src/main/index.ts`），单 run 状态机、帧流、审批闸各一份，所以能一边出片一边聊大纲。每条灵感按 id 算 `sessionKey`（`{kind:'inspiration', id}`），各存一份 `sessions/<key>/main.jsonl`，切条目就是换镜子，不串台。每轮系统提示由 `getInspiration` 注入该条灵感的全文，工具面恰好五条。
- **焦点快照（指哪打哪）**：真源是 `src/main/studio/focus.ts` 的主进程内存槽，不落盘。渲染进程只在「停下来」时上报（暂停 / seek / 选中 / 换工程 / 点发送），带一张 512 宽 JPEG 合成帧；主进程按 timeline.js / score.mjs 静态解析出镜头、旁白、音效提示点、节拍偏移、BGM 轨。内部 AI 每轮由 `AgentService.loop()` 把 `formatFocusNote()` 注入系统提示（每轮重建，历史不累积出多个「当前位置」），视觉模型同时用 `agent.prompt(text, images)` 附当前帧；外部 AI 用 `get_focus` / `see_current_frame` 读同一个槽。焦点是钉住的（跟 AI 对话时画面必然暂停），所以服务端开跑时读一次即可，不必在 `/agent/run` 请求体里塞快照。`dir` 不符 / 超过 30 分钟 / 用户关掉自动定位一律返回 null，工具会要求模型先问一句而不是猜。焦点定「改哪里」，引用卡定「改成什么样或参照谁」，两者可同句混用。
- 源码读写通道（`skills/studio-files.ts`）：名单制（能读写的名字住 `config/agent-rules.yaml`，名单外拒并把可用名单说回去）；产物目录不是源码（out/、qa/、.showreel-cache/、build.sh 在保护名单）；章工程必须先存在。写是**整份覆盖**不是补丁。**技法库 `kit.js` 只读**（规则表 `read_only`）：网点 / 抖线 / 纸纹 / 发光 / 等距投影 / 字幕条这些常用画法都在里面，所有角色读得到、谁也写不了——它是全部片子共用的公共依赖；缺的函数在画面源码里自己写，不改它。老工程没有这个文件时，读它、落盘一份引用它的源码、预览第一次来要它，三处都会从技能 `assets/starter/` 幂等补一份（已存在绝不覆盖，只认主链与章工程两种位置）。一份源码一条消息写不完时走**分段写**（`part: first → next → last`）：前几段只进 `StudioService` 的内存暂存区（30 分钟没人续就作废），只有 `last` 真落盘并过契约闸，所以中途断了盘上的文件一个字都不动、预览不会看到半成品；暂存期不记 journal 账。落盘前还有一道**断口检查**（`truncationProblem`）：HTML 有 `<html` 却没有 `</html>`、JS 的括号/字符串/模板/块注释在文件末尾没收口，都拒写并让模型补完再发 `last`（扫的时候跳过字符串、模板、注释与正则字面量里的括号，多出来的右括号不判死以免误伤）。读默认按规则表的 `read_default_lines` 给行窗（回文头部说清第几行到第几行、还剩多少）；要**整份覆盖前先 `read_studio_file(full:true)`** 一次拿全文，别拿默认行窗的半截回去写——旧的「读到半截还以为读完」正是把画面代码写丢的根因。通道把内容当**不透明文本**搬进搬出，除这两条结构检查外唯一检视是 `@media/` 正则——studio-files.ts 里不许出现 import / eval / 执行原语（`test/studio-files.test.ts` 钉住）。`@media/<名>` 是应用台账口径，技能工程源码里只能写相对路径（音频工具因此并排返回 `studioRef`）。
- 规则表 `config/agent-rules.yaml` 是策略数据唯一事实（单次读写上限、读窗、写域名单、只读名单、保护名单、角色→域、输出保护、压缩预算、价目表）。**取值外置，纪律不外置**：保护底线、写域互斥、只读名单不与写域撞名、回合钳位等在 `src/shared/agent-rules.ts`；装载坏了就换锁死表 + 点名原因，工具关掉通道而不是回落「全都允许」。写域三档：`picture`（画面）、`audio`（声音）、`docs`（工作室模式的 `studio/treatment.md`，只由总编写，不挂任何子角色卡）。另有只读名单 `read_only`（技法库 `kit.js`）：进所有角色的读域、不进任何写域。规则表不含任何 token / 回合 / 花费上限：费用用户承担，AI 不因额度暂停。
- 角色管线（M16 起，现为 **1 主 + 5 子**，`delegate` 只在绑工程的总编循环存在）：五张数据卡在 `AGENT_ROLE_CARDS`（策划 / 美术 / 剪辑 / 混音师 / 审核）。每卡 = `name`/`persona`/`mbti`（拟人动物名，鹿溪式）+ `label` + `writes` + 工具白名单 + `studioDomain`（写域，只点域键）+ `doctrine`（口径逐条原文节选，docs-consistency 门禁比对）+ `instruction`。纪律：**子角色里只有剪辑（画面域）与混音师（音频域）动手落盘**，写域互斥只作用在写、跨域读是常态；其余三个只交 JSON。输出契约 zod 现生成；意见不合格只重试一次；写角色有交付闸（零落盘不算完成）。子循环一次一个角色、跑完即散、不进工程会话文件、拿不到 delegate 与 gated 工具。审核意见交 `ReviewService.submitOpinion()` 落报告。
- 五张卡的口径（本文即原文，改这里等于改卡片契约）：
  - 策划：旁白词级时间戳（全片绝对秒）是唯一直时钟；一段一到三句，说人话、能读出来。
  - 美术：**没有风格枚举**——风格从库里挑、按内容定调。
  - 美术动手前先 `list_extensions` / `read_ref` 读内置风格图鉴：**先从 CORE.json 的 28 张精选挑方向**，都不贴切再看 INDEX.md 全量风格表；选定后读 `styles/<slug>/FLASH.md`（实现手册）并照它实现，`STYLE.md` 只作气质参考，两者不一致以手册为准；挑技法可融合可改编（第 7 节融合接口写明能和谁搭），库里没有解决方案才自己实现；缺口要在意见里点名（缺什么素材/什么技法），不许默默造轮子
  - 美术：手册头部写着「冲突以原文为准」的是旧版清单：按它头部声明的规则做
  - 风格手册 `FLASH.md`（v2，2026-12-12 起）是**实现权威**，规范在 `resources/lemo-styles/FLASH-SPEC.md`：九节固定结构（0 成片样子 = 一句定位 + 恰好 5 条可对着海报判真假的视觉判据；1 `STYLE_LOCK` 可原样抄进 `timeline.js`，moves 逐个给释义、`transitions` 必含 `cut`；2 实现路线 = 分层调用示例 + 关键算法；3 硬常量，构图必须给数；4 素材与降级 = 需要 / 替身 / 最低可接受；5 禁用项；6 两段能直接贴进 `index.html` 的范例代码；7 融合接口；8 自检清单），篇幅 ≤ 12KB，只写原生 JS + Canvas 2D + `kit.js` + `motion.js` 做得出来的画法，不出现上游专有物与不随包的字体。`STYLE.md` 只作气质参考（用户点名原文或手册没覆盖时才读）。**迁移期并存**：头部写「冲突以原文为准」的是 v1 旧清单，按它头部声明的规则；头部写「实现以本手册为准」的是 v2。写与验的流程（参照帧 + flash 样张两帧对照、达标线）见规范第六节，状态在 `test/fixtures/style-proofs/status.json`，门禁在 `test/styles-flash.test.ts`。
  - 剪辑：写盘只有一条通道：素材走 import_media、画面源码走 write_studio_file，不碰 project.json 与产物目录；任一步坏整批拒。
  - 剪辑：封面也是你的域（studio/cover.html + cover.js）：改封面先 get_cover 看文案、see_cover 看图，改完只改 cover.js。
  - 剪辑：封面与片子是两份画面源码、共享同一套主色与字体：改了片子主色/字体，记得把 COVER 的配色一起改，别让两张脸漂开。
  - 剪辑：技法库 studio/kit.js 只读不改（网点 / 抖线 / 纸纹 / 发光这些画法都在里面）：要用的函数它没有，就在 index.html / timeline.js 里自己写
  - 剪辑：任一步坏整批拒。
  - 混音师：落点与响度只认 probe_audio 的实测，不认估；多轨叠加写 score.mjs（入口必须是 `export default function score(S)`），不手搓 audio/final.wav；音轨只从 audio/ 起：配音、配乐、音效都自己产，不等外部素材。
  - 审核：审核只看导出材料，不改画面源码；连续 3 轮不过升级人工，绝不自动放行；审核连续 10 条片 0 issue → 判定走过场；风格自检清单逐条核对，指不出对应实现就算不合格。
- 事件单源（16 类）：`run_started / text_delta / assistant_text / tool_call / tool_result / delegate_start / delegate_end / approval_required / approval_resolved / turn_end / turn_truncated / steer / brief_proposed / handoff_card / error / run_finished`，带单调 `seq`，环形缓冲 1200 条；UI 一切从 /agent/events 回放，渲染层零聊天状态。`turn_truncated` 后按 `llm_output.max_resumes` 续写，到顶如实收 `failed`（输出保护，不是预算闸），绝不冒充 done。`handoff_card` 是全局助手投进工程会话的交接卡：项目对话框据此渲染一张卡，随后那条会话接着跑。
- 交接（S0 → S1）：讨论态谈定 → `propose_brief` → 用户点「同意实施」→ `POST /agent/handoff`（**不建工程**：要求 current 存在且已定 format；任务书物化成 S1 首条消息，不搬聊天原文）。离开首页 = abandon。归档在 `<userData>/agent/briefs/<id>.json`。工程名留空从 brief.goal 首句取（封顶 24 字）。
- 没有预算治理：`agent` 配置里只有透明计价的 `pricePerMTokens`（只记账展示），**没有回合上限与花费上限**，不会因为 token 费用或额度暂停 AI。要点头的 gated 工具 → `waiting_approval`（这是用户对出片的确认，不是预算闸）。
- 端点超时自动重试（`main/agent/resilient-fetch.ts`）：真端点每次连接 10 秒超时，失败 / 429 / 5xx 自动重试 10 轮，仍失败才报错；用户取消立即透传不重试。流式输出接上响应头后不受此超时限制。
- 本机 OpenAI 兼容代理（Magpie / OpenCode 网关，`127.0.0.1` / `localhost`）：`main/agent/pi.ts` 给它改用 OpenCode 方言 `reasoning: {effort:'low'}`，而不是 OpenAI 的 `reasoning_effort`；这类代理通常没有 `none`，最低档是 `low`。同一个 key 在 OpenCode 能连跑、在 TakeOne "空回复/推理吞掉输出"，根因就是字段方言不通，不是 key 或预算问题。官方端点保持 pi 自己的识别。
- 上下文压缩（`agent/compact.ts`）：经 pi 的 `transformContext` **只在请求前**换轻量历史——旧工具回执压一行、超大参数压 `{compressed:true}`、仍超再丢最旧组；尾部 `keep_recent` 条不动。会话文件不写回压缩结果。触发预算按实际模型条目算（设置 > ratio×窗口 > 规则表）。工具回执先减量：读窗缺省 240 行、qa.raw 只回尾部 2400 字符。
- 凭证与配置面（M17→M20）：`settings.agent = {provider, models:[{id,label,baseUrl?,apiKey?,model?,vision?,thinking?,contextWindow?,thinkingLevels?,pricePerMTokens?}], defaultModelId?, roleModels?, roleThinking?, compact?, pricePerMTokens?}`。key 只住 settings.json、只在主进程闭包流通——`GET /settings` 摘掉 apiKey 只给 `agentKeySet`/`keySet`。**没模型 = 不可用不是空跑**：`unavailableReason()` 是唯一口径（设置页红字与 400 同一句话）。`stub` 只留给 CI（有模型还存 stub 的老配置会被归一成 openai）。baseUrl 发请求前归一（剥尾斜杠与 `/chat/completions` 尾巴）。模型识别（`shared/model-catalog.ts`）按词边界匹配常见系列带出窗口/思考档，识别值只做预填。思考档五档，按角色配置（`roleThinking`），最终档按模型能力往低降。保存 = 所见即所存：undefined 不动、空串清空、null 明确恢复规则表缺省。
- 推荐入口（M23，`shared/promo.ts` + `main/promo.ts`）：`settings.promoSourceUrl` 配激活链接——**设置页没有配置入口，链接由 AI 写**（直接改 settings.json，或 `POST /settings {promoSourceUrl}`，空串 = 摘掉），设置页与首页只展示结果。`GET /promo?refresh=1` 返回 `{active,sourceUrl,title,entries,fetchedAt,error?,dismissedToday?}`——主进程请求链接、按契约解析、5 分钟缓存（改链接后用 refresh=1 强拉）；没配/失败/不合契约一律 `active:false`，两处推荐卡**不渲染**而不是显示空卡。卡面左上角 x 走 `POST /promo/dismiss` 落 `settings.promoDismissedAt`（本地时区同一天内不再显示，隔天自动回来）。激活链接可回 `{enabled,title?,entries:[{title,url,description?}]}` 或裸条目数组，url 只认 http/https；点条目走 window.open（main 已转系统浏览器）。
- 账号登录（`shared/account.ts` + `main/account/`）：两条路径——**支付宝扫码（浏览器授权流）**：点弹窗小按钮 → openExternal 开系统浏览器看官方授权页 → 手机扫码确认 → 支付宝 GET 回调云端 `takeone-auth-callback`（暂存 authCode，TTL 5 分钟）→ 主进程轮询 `alipayPollScan` 取走（一次性）→ `alipayLogin` 换 token；不弹应用内新窗口、不嵌完整支付宝页面。**邮箱+密码**：云端 accountLogin；注册入口 = 邮箱验证码注册（emailRegister，注册即登录、不发试用）。云端是 **takeone-auth 云对象**（URL 化 `https://api.takeoneai.cn/api/takeone-auth`，TakeOne 专属，代码从 lazyfilm-auth 快照复制独立演化、lazyfilm-auth 零改动；部署清单见云端仓库 takeone-auth/DEPLOY.md），请求头 `X-App-Id: takeone` + `device-id`（与 promo 共用同一持久化 UUID）+ 登录后 `uni-id-token`。token 只住主进程：`userData/account.json`，safeStorage 加密优先（不可用降级明文并标注），密码绝不落盘；`GET /account/state` 等回环响应只有 AccountState，凭证不出境。checkToken 网络失败不清会话（离线可用），30202/30204 才清；临近过期云端换发 newToken 自动落盘。恢复期账号（pending-deletion）扫码进来弹确认框走 resume，注销（deleteAccount）不做 UI。
- 目录规范与生命周期（M18）：`<userData>/agent/` 三条流水——`sessions/<key>/main.jsonl`、`briefs/<id>.json`、`runs/<runId>.json`。过期规则 `lifecycle.pickExpired`，缺省 30 天；触发点是打开工程时顺带清扫，无定时器。会话只是过程记录——`project.json` 才是唯一事实，删了会话不丢片。
- 使用热力图（`shared/usage.ts` + `main/usage.ts`，设置·账号页的创作热力卡）：口径 = **出片成功（`build()` qa 过 + final.mp4 落地、`buildLong()` accepted + 成片在，StudioService 构造注入 `onUsage`）+ 导入素材（`registerProjectRoutes` deps `onMediaImported`）各 +1**；preview/verify/scaffold 不计。落盘 `<userData>/usage-heatmap.json`（dailyCounts + pendingCounts 分离，照 lazyfilm HeatmapManager 语义），`GET /usage/heatmap` 回聚合状态（网格 shared 纯函数 `buildGrid` 算好，52 周×7 天、周一开行、最右列=当前周）。**云端同步**：index.ts 在 account onChanged 里做 loggedIn 边沿检测（false→true）+ 启动已登录补同步，调 `account.authHeaders()` 拿请求头三件套打 `/api/takeone-auth/syncHeatmap`——推 pending → 云端全量覆盖本地（云端聚合真值，含其他设备）；失败静默保留 pending。**隔离红线：云端只写 takeone_heatmap 集合，lazyfilm 是 /api/biz + user_heatmap，两边互不触碰**。计数/同步后广播 `usage:changed`（preload onUsageChanged），账号页卡片跟着重拉。
- UI 面：`renderer/src/lib/agent.ts` 是事件流镜子（单例 agentFeed + useSyncExternalStore，SSE 游标补看 + 4s 轮询兜底）；`AgentDialog.tsx` 只读镜像；`AgentComposeActions.tsx` 唯一动作面。纪律：页面不留第二份聊天状态；作废动作挂页面切换效应。**编辑器的指令框仍是工程会话唯一输入与决策面**；首页与灵感弹窗的对话栏已移除，对话统一交给全局鹿溪助手。
- 鹿溪助手（全局常驻，`renderer/src/components/LuxiAssistant.tsx` + `renderer/src/lib/assistant.ts`）：
  - 第三个 `AgentService` 实例（`/assistant/*`），`assistant:true`、dir 恒 null、sessionKey=`assistant`（`<userData>/agent/sessions/assistant/main.jsonl`），与主会话与灵感会话物理不串桶，可与工程会话并行跑。
  - 右下角悬浮按钮 → 点击弹出对话浮窗；浮窗可拖拽（位置与展开态存 localStorage），z-index 高于所有页面；挂在 `App.tsx` 页面切换之外，首页 / 编辑器 / 设置 / 灵感库都在。后续把按钮换成卡通立绘即可，不改逻辑。
  - 会话归档：设置页「模型」页的「鹿溪助手会话归档 · 闲置天数」（默认 7，0 = 不归档，存 `settings.agent.assistantArchiveDays`）按会话文件 mtime 判定；超龄时 `/assistant/run` 或 `/assistant/history` 把整条搬去 `<userData>/agent/archives/assistant-<时间戳>/`（留痕不删），原 key 消失，下一次就是新会话、界面历史清空。目的是避免太久的上下文重载拉低缓存命中率；读不准的 mtime 一律不归档。
  - 定位是**调度者不是代笔**：跨页面、跨工程的动作（建/开/退工程、切页、记灵感、读现状）它自己做；绑工程才有的源码 / 出片 / 素材工具结构上不给它，工程里的活通过 `handoff_to_project`（投 `handoff_card` 帧并起那条会话）与 `direct_project_agent`（steer 或起一轮）交给绑死目录的工程会话。
  - `create_project` 建完即打开编辑器并自动投交接卡——这就是「助手新建项目后，编辑器里收到交接卡」的实现；工程内对话框（`AgentDialog inline`）保持原样。
  - 灵感弹窗右栏对话已删；「交给鹿溪助手」把这条灵感的诉求送进全局会话，助手用灵感五条工具读写，再按同样的建工程 + 交接路径实施。
  - 状态感知（`shared/ui-context.ts` + `main/ui/`）：渲染层把页面、弹窗、当前工程、播放头秒数 / 播放态 / 选中项节流上报到 `POST /ui/context`（内存单例、60s TTL）；`get_ui_context` 工具与外置 AI 读同一份，助手每轮随系统提示注入，工程焦点再叠一份 `getFocus()`。回答「你在哪、停在哪一帧」必须先读它，不许猜。
- 冒烟：`node --experimental-transform-types scripts/agent-smoke.mjs [工程目录]`；真机成片冒烟 `node scripts/film-smoke.mjs --prompt "…"`（端口读 loopback-port.txt，自动点头 gated 工具，跟到 run_finished）。

## 首页 / 工作台 / 参考库

- **启动品牌页**（`src/renderer/index.html` 内联 CSS/SVG，视觉对齐独立官网仓库 takeone-website）：全窗口深底 + 紫渐变镜头图标（外框/镜头描边 draw-on、T 形条 scale 生长）+ **上下双胶片带**（官网同款 35mm 齿孔 mask，上条正片 / 下条负片，开局从两侧滚入、退场同向穿场，画格文字与编号随内容无缝滚动）+ SVG 描边**逐字绘制**的 TAKEONE 字标（stroke-dash 画出轮廓后跟进填实）+ 闪动紫点；零 JS 依赖，bundle 下载完前就有画面，完整画面约 6.6s 自带退场（滚出 5.35s 起、整帧推镜 5.6s 起），`main.tsx` 只负责摘节点与超宽屏胶片轨道补宽。标题栏在 Windows / Linux 左上角是同款 `<BrandMark>` 图标；macOS 因 `titleBarStyle: 'hidden'` 左上角仍由系统交通灯占据，故 darwin 分支留 80px 安全区、撤掉自绘三个窗口按钮、把品牌图标改放右端（`window.api.platform` 由 preload 暴露）。两处都不再有「启镜」文字。
- 首页（`pages/HomePage.tsx`）= 左列卡竖排：「工程列表」（吃掉剩余高度、列表内滚）→「推荐入口」卡（`PromoCard`，激活链接拉到契约内容才渲染，平时整卡不出现）→「用户卡」（头像 + 用户名 + 设置入口）；右列「新建工程（含内置风格满幅海报卡）」占满整列高度。**页面内没有对话栏、指令框、预制卡、复制任务卡**：对话统一交给右下角常驻的鹿溪助手，外部 AI 的任务卡收进灵感库弹窗按条生成。
- **首页流程**：建工程必经「先选片型」（硬闸）；建好后**留在首页做 S0 讨论**，聊定点「同意实施」进编辑器；只有外部 AI / MCP 打开工程窗口才自动跟。中列另有「进入编辑器」与「退出工程」两个出口；current 存在时「新建工程」禁用。本地新建有 15s 抑制窗口防自动跳页（`shared/auto-enter.ts`）。
- **灵感库**（首页「新建工程」板块右上角，`components/InspirationModal.tsx`）：全局清单，落 `<userData>/inspirations.json`。两栏并排：左清单 / 中编辑（右侧对话栏已移除，改由右下角鹿溪助手接手）。一条 = 一句话（唯一必填）+ 可选大纲 + 可选简版分镜表（画面 / 旁白 / estSec / 备注）+ 三个可选标签（片型 / 风格 / 画幅）+ 工程名称标签（纯展示：用这条真建过工程才追加一个名字，可重复、可删，不存目录也不改工程）。只覆盖电影前期前四步；分镜画面草图与场记单是实拍环节，不做。编辑 700ms 防抖自动保存（带 revision 号防旧响应覆盖新输入），写失败给明确的「放弃改动并关闭」出口，不静默丢改动。契约 `src/shared/inspirations.ts`，路由 `main/inspiration/{store,routes,current}.ts`。分镜的 `estSec` 是预估秒数，不是 `studio-outline.ts` 里 shots 的 `t0/t1`，别把两套数据混起来。
  **大纲是块编辑器**：界面上点「序号 / 大 / 小 / 分隔线」直接改排版（所见即所得，不暴露 markdown 标记），底层仍以 markdown 文本存在 `outline` 字段，AI 读写与带入指令框都不受影响；解析不认的行原样保留，绝不吞用户写的字。**分镜可拖拽排序**：原生 HTML5 拖放，重排后走 `patch.shots` 整体替换、镜号按新顺序重生成，不引第三方库。
  **两个出口**：①「交给鹿溪助手」走 `inspirationToGoal()` 序列化的一段人话（**不带任何标签字样**）+ 名称 + `inspirationHomePreset()` 预选的片型 / 风格 / 画幅交给右下角助手，由它建工程并投交接卡；②「复制给外部 AI」用同一份 goal 调 `/prompt/create-card` 生成任务卡写剪贴板（片型 / 画幅用标签预填，风格标签不进卡），剪贴板被挡时弹 `TaskCardModal` 全选兜底。**预选不是锁定**：不建工程、不写 `project.json`，用户仍可改，画幅依旧是建工程那一刻才定死。建工程成功后回写一个工程名称标签（`addProjectLabel`，失败不挡建工程）。
  **弹窗不再自带会话**：右侧对话栏已移除，灵感相关对话交给全局鹿溪助手（它用灵感五条工具读写当前这条）。`useInspirationChat()` 只读钩子仍保留——外部 AI / MCP 经主进程广播写回时，帧流里出现成功的灵感工具回执或 `run_finished` 就重读盘（**不能只看最后一帧**——一个网络包常带好几帧，批处理后尾部往往已是 text_delta，只盯尾部会漏回执，表现就是「AI 说改好了、界面不动」），跑着时另有 1.5s 慢轮询兜底，回读只比 id + updatedAt 的指纹、没变就不重渲染。手上有未保存改动时一律不刷、只提示（保存会覆盖 AI 那一版）。
  **风格标签只认库里的真名**：`main/inspiration/style-guard.ts` 从内置 `resources/lemo-styles` 读 slug 白名单，每轮系统提示把清单（`slug（中文名）` 按分类注入）给灵感会话，写入时再校验一次——AI 自己编一个听着像的 slug 会被挡回并给出最接近的候选，回 400 不落盘；库读不到时放行（不让一个坏目录把带标签的写入全拒掉）。
  **当前灵感槽**：弹窗选中条目时上报 `POST /inspirations/current`，关闭即清；`main/inspiration/current.ts` 是纯内存槽（30 分钟过期、不落盘），外部 AI 用 MCP `get_current_inspiration` 读它才知道「改这条」是哪条，读不到就要求先问、不许猜 id。
  **内外部 AI 的读写分工**：五条 `list_inspirations` / `read_inspiration` / `update_inspiration` / `create_inspiration` / `delete_inspiration` 只给**灵感会话**与**外部 MCP**；主页 S0 / 编辑器 S1 的工具面一条都没有（那两个会话的活是把灵感实施成片子）。`update_inspiration` 按 `patch` 只改一条的 title / outline / shots / tags，传 shots 即整体替换分镜表并按新顺序重排（镜头 id 由服务端重建）。写一律按条、不整份替换，弹窗与 AI 同时改才不会互相抹掉；`InspirationStore` 刻意不缓存、每次读盘，避免多实例拿旧快照覆盖。旧 `inspirations.json` 没有标签字段，zod default 自动补空（旧版单值「关联工程」的工程名转成一条纯展示标签），不迁移、不升 version。
- **回主页 = 退出当前工程**：返回按钮二次确认后 `POST /projects/close`，不删文件、登记表保留。forget 只摘登记条目，与 close 是两件事。
- 工作台（`pages/StudioPage.tsx`）= 上半排三列（20 格栅：左 资源区+检查器 25% / 中 预览区 45% / 右 会话区 30%，容器 max-w-[1600px]）；下半排全宽只读时间轴。时间轴区间来自 `GET /studio/outline` 静态解析（绝不 eval 画面源码）；条块可点选、可拖出 `[shot:id]` / `[seg:id]`，音效卡拖出 `[cue:<音效名>@<秒>]`；监视器画面拖出 `[frame:秒数]`。进工程后会话默认贴底显示最新。
- **工作室流程**（`PLAN-STUDIO-MODE.md`）：界面上没有「对话 / 工作室」开关，也没有常驻阶段轨——普通对话就是默认。**没有任何开工预算档位或 token 上限**：写源码 / scaffold / 出片 / 长片不因费用或额度被拒，费用由用户承担；`pricePerMTokens` 只用于透明记账展示。普通对话里同一版结果被连续否定两轮以上、自由修改明显不收敛，或从零做一条完整片子、环节多且要多次拍板时，AI 说明后提议转工作室，用户同意后调 `start_studio` 落空 `studio/gates.json`（这是「已进流程」的唯一标记）。阶段 S0–S6/done 由磁盘产物推导（`src/shared/studio-stage.ts` 纯函数 + `main/skills/stage.ts` 读盘），`project.json` 不加 stage 字段；降级要连续两次轮询才生效。四道闸门只存人的决定（认可 / 选 1–2 张风格帧 / 出片 / 验收 + 撤销记录），产物一改 hash 失效、闸门自动作废；**闸门卡只在已进流程且到点时出现在对话区**（不再有常驻工作室面板）。风格帧**固定三张**（`render.mjs --directions`，页面按 `?dir=` 换方向），不做 5–6 张精细档；G2 可点选 1–2 张，第一张作主风格，选两张时第二张注册进 `STYLE_SET` 按镜头混用（同一方向的两帧则合成一套 `STYLE_LOCK`）。快速通道（G1 勾 fast）跳过导演案与 G2，但仍要求 `STYLE_LOCK`、`sound-design` 与 art-check，审核也跳过。内部 AI 每轮系统提示带阶段上下文（不含预算）；`run_build` 在已进流程且未到 S6 时直接回 `ok:false`（不弹审批卡）。风格帧始终三张；阶段迁移与每次 run 的用量写 `studio/qa/stage-cost.jsonl`，阶段超时（S3 30 分钟、S5 20 分钟等）先暂停，闸门卡给「继续 / 降档 / 停」三选一，选择落 `gates.json.controls`。
- **面向用户的出片/长片/审核/确定性/导出面板全部删除，面板用的 HTTP 面也一起删了**（`/studio/scaffold|build|verify|cancel|events|review|determinism|long|asset|audio-tier|long-file` 不再注册）：产品定位是人和 AI 沟通的界面，能力由内部 AI 或 MCP 驱动。仅保留阻塞档 `POST /studio/run`（含 `action:'long'`）与只读审片材料（`/studio/review-file|review-digest|review-materials`）。`open_workspace` 只把主窗口导到工作台（StudioPage 监视器看画面），不起子进程、不嵌第三方页面；出片仍走 `run_build`。
- 参考库：`extensions-registry.ts` 只保留随包内置的风格图鉴（`builtin-styles`，海量风格卡 STYLE.md / FLASH.md），走 `list_extensions` / `read_ref` 只读通道；外部参考仓库的克隆与安装机制已整体移除，设置页不再有安装入口。`CORE.json` 标出 28 张默认精选（按弱模型易实现、题材通用两条标准挑选），AI 默认只从精选里挑，用户明确要冷门方向时才翻全表；UI 风格选择器同样默认「精选」并可切「全部」。海报是 960×540 WebP（q80，约 5MB），本机旧完整库只当更高优先的海报来源。许可：文本 = MIT，海报 = CC BY 4.0（署名见 ATTRIBUTION.md / 关于页），demo 影片与配音音轨不随包。
- 设置页「运行时」tab = `DEP_REGISTRY`（`main/setup/deps.ts`）单一真源的运行时清单：逐项列出已就绪 / 未下载，**未下载项才有「下载」按钮**，点了带 `{depId}` 走 `POST /setup/install` 的 SSE（与首启闸门同一个安装器，但只装点的那一项），装完自动重新检测。ffmpeg 是 required、chromium 是 optional（缺了不锁首启，只降级出片能力）。加运行时只补 `DEP_REGISTRY`，清单与按钮自动跟上。
- 主题 6 套，纯数据注册表 `themes.ts`。

## 代码位置事实

- 契约单源：`src/shared/`（renderer / 主进程 / MCP 共用；node:test 直跑，跨文件导入带 .ts）。
- 主进程：`src/main/`（`http.ts` 底座；`setup/`、`project/`、`agent/`、`skills/`、`about.ts`）；node 侧能力 `src/node/`。
- 技能底座：`shared/skill-catalog.ts` + `shared/skill-protocol.ts`（SSE/qa 契约单源）+ `main/skills/{library,routes,locate,runner,project,build-routes}.ts` + `main/preview/workspace.ts`（只导航）；审核/确定性在 `skills/{verify,determinism}.ts` + `shared/review-protocol.ts`。
- 回环文件流（`serveFileWithRange()`，`/media/file`、`/skills/poster`、`/studio/file` 等共用）：**不要改回 createReadStream().pipe(res)**——媒体元素只读开头就暂停时 fd 不释放，Windows 上 build.sh 覆盖 final.mp4 会 EPERM。现按 1 MiB 分片开关 fd，保留 Range/HEAD/416（`test/file-serve.test.ts` 锁住）。
- ffmpeg 后期：`src/node/ffmpeg-post.ts` 只剩 probeMedia。
- 清理铁律：删文件只用 `src/node/fs-safe.ts` 的 dropQuietly。
- 打包：electron-builder `asarUnpack: resources/**`（内置技能与风格库都在这）；pi 走裸名 import 不需要 unpack（`scripts/probe-asar-esm.mjs` 复核）。`electron-builder.yml` 是三平台共用的唯一真源：mac 通过 `mac.target` 逐项指定 x64 + arm64（打包器 26 不接受 `mac.arch`，写法错了 schema 会拒；dmg 文件名带 arch 防互相覆盖）、开 hardenedRuntime、`notarize` 默认 false（本地无凭据也不炸）；linux 只出 AppImage + deb（snap 依赖 snapcraft，容器里易挂）；**publish 段指向真实 GitHub Releases**（`owner: lejlm233` / `repo: takeone` / `releaseType: release`）：推 `v*` tag 后 `.github/workflows/release.yml` 在三平台 runner 上以 `--publish always` 上传安装包；这是发布产物通道，不是 electron-updater，应用不会自动下载安装。应用内版本检查另走 `GET /system/update-check`（`main/update.ts` → 云端 `lazyfilm-biz/checkUpdate`，`X-App-Id: takeone`、双域回落、1 小时缓存），只比版本并给出下载链，不替换安装包。签名凭据只走 CI secrets，不落仓。
- 发版分工（`.github/workflows/release.yml`）：`windows-latest` / `ubuntu-22.04` / `macos-latest` 三个 runner 各跑 `npm ci` + `npm run build` + `electron-builder --win` 或 `--linux` 或 `--mac`，产物上传为 workflow artifacts；推 `v*` 标签或手动触发。mac job 仅在凭据齐备时加 `--config.mac.notarize=true`（`APPLE_ID` / `APPLE_APP_SPECIFIC_PASSWORD` / `APPLE_TEAM_ID` + `CSC_LINK` / `CSC_KEY_PASSWORD`），不齐只打未签名包。**macOS 代码签名与公证只能在 macOS 做**，Windows 上 dmg 阶段因缺 `hdiutil` 必然失败。`build:mac` / `build:linux` 已与 `build:win` 统一，都先跑 `npm run build`（含 `ensure-render-deps.mjs --strict` 与双侧 typecheck）。`test/release-config.test.ts` 守卫以上口径。
- 角色卡活立绘（设置页）：`components/crew-live.ts` 是着色器与 rAF，`crew-textures.ts` 供内联纹理，`CrewCards.tsx` 逐卡挂载。**逐图头发蒙版**走同一套：`assets/roles/<立绘名>-hair.webp`（白 = 允许流动，透明 = 不动），由 `crew-textures.ts` 用 `import.meta.glob('*-hair.webp', { eager, query: '?inline' })` 收集——写死 import 会在蒙版还没画出来时构建失败，glob 只收已存在的文件；缺项时着色器 `mix(procedural, uMask.a, uMaskOn)` 退回程序化近似。蒙版图与立绘一样**必须是 data URL**（打包态 `file://` 不能当 WebGL 纹理），由官网仓 `tools/hair-mask-editor.html` 画出来（导出「原图 + 蒙版」的压缩包，两边各解一份）。`test/settings-crew.test.ts` 守卫内联方式与回落行为。

## 开源快照

- `scripts/public-repo.json` 是公开范围唯一真源（含 `sourceBranch`），`scripts/publish-public.mjs` 按它从 `git ls-files` 取候选、扫敏感文件与凭证特征、在 `.publish-snapshot/` 组装快照：首次 `--fresh` 单根，之后默认增量追加，公开仓历史连续且树永远等于白名单。`npm run publish:public` 只预检；`--push --yes` 才推，要求工作区干净且当前在 `sourceBranch`。`.github/workflows/publish-public.yml` 手动触发，默认不推，勾 `publish` 才推、勾 `reset` 走 `--fresh`；地址走 `vars.PUBLIC_REPO_URL`、PAT 走 `secrets.PUBLIC_REPO_TOKEN`。分支模型：CNB `main` 发布线、`dev` 日常开发只在 CNB，合并到 `main` 后再同步公开仓。保守默认不公开 AGENT.md、PLAN-SKILL-BASE.md、docs/、.github/、.vscode/ 与本地启动脚本。
