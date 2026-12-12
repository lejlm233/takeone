# PLAN-STUDIO-MODE.md — 工作室模式

> 状态：**已实施（M0–M3，分支 `feat/studio-mode`）**。目标是把「一句话 → 一条片」从一次性对话，变成一条**有阶段、有产物、有闸门、可回退**的制片流程。
> 与 [PLAN-SKILL-BASE.md](./PLAN-SKILL-BASE.md) 的分工：那份讲引擎底座，这份讲人机协作的流程层。
>
> **拍板结果**：① 新工程默认对话模式，工作室模式按工程开启；② 任务书与导演案合并为一道 `brief` 闸门；③ 风格帧固定三张，不做 5–6 张精细档。
>
> **2026-11-17 后续调整**：① 已取消「对话 / 工作室」模式切换：默认就是普通对话，开工前只问一次 token 预算（省 / 标准 / 精细）；返修不收敛且用户同意时才 `start_studio`。② 工作室阶段不再常驻显示，只在闸门到点时出现。本文中关于模式开关、常驻阶段面板的描述属于历史设计，不再是现状；现状以 [AGENT.md](./AGENT.md) 为准。
>
> **2026-12 再调整**：预算治理整层已移除——不再问省/标准/精细档、没有回合与花费上限、不会因 token 暂停。本文 §8 的成本/时间预算、§9 M3 的「设置页预算档 + 超时三选一」均为**历史设计**，只剩阶段日志的透明记账，现状以 [AGENT.md](./AGENT.md) 为准。
>
> **落地备注**：`src/shared/studio-stage.ts`（推导 + 预算 / 超时契约）、`src/main/skills/stage.ts`（读盘、闸门、成本流水、超时三选一）、`test/studio-stage.test.ts` 与 `test/stage-routes.test.ts` 覆盖 §10 的守卫；成本档只在设置页调各阶段 token 上限，`studio/qa/stage-cost.jsonl` 按阶段汇总迁移与 run 用量。Electron 内的六阶段手动走查需在真机 UI 里补一次（本环境无法启动图形界面）。

## 0. 一句话

工作室模式 = 六个阶段的流水线 + 四道人的闸门 + 一套磁盘事实推导的阶段机。
AI 在阶段内自主工作，人在闸门处做选择；每一步都能在磁盘上指出「做到哪了、卡在哪、为什么」。

## 1. 为什么现在做

P1/P2 已经把「像不像模板」「声音有没有设计」变成机器可查的事实：

- `STYLE_LOCK` + `STYLE_SET` + `shot-grammar`：一支片子一个主风格，可选按镜头混用（≤3 种、每种 ≥2 镜、move 归属各查各的）、至少 4 种 move、签名动作真的用上；
- `sound-design`：音效家族、配乐铺底、HOLDS、J/L cut；
- `render.mjs --art-check`：空镜、重复构图、全片不动、字幕压主体；
- `text-check` / `bounds-check`：文字切边重叠、图形出画。

剩下的差距不在单个检查，而在**流程**：现在 AI 仍然容易「一次画完再补验收」，人是最后才看到片。
上游做法（`DIRECTOR.md` / `TECHNIQUE.md`）的核心也不是更多规则，而是先定 treatment、再看风格帧、再搭画面、最后审片。
工作室模式就是把这条顺序变成产品结构，让「先想清楚再做」不再依赖模型的自觉。

## 2. 定义与边界

**是**：

- 一个**按工程开启**的模式，不是新页面；开关在工作室页标题栏，选择和当前工程一起记。
- 一条从立项到交付的**阶段机**，阶段由磁盘产物推导，不新增 `project.json` 字段。
- 四道**人闸门**：任务书、风格帧、预览、成片。闸门通过与否落盘，可撤销。
- 给 AI 的**阶段上下文**：当前阶段、允许做的事、下一步闸门、阻塞项。系统提示按阶段注入。
- 对已有能力的**编排**：复用 `preflight`、`--art-check`、`text-check`、`bounds-check`、审核角色、出片链。

**不是**：

- 不是新的渲染器、不是新的时间轴格式、不是第二份画面真相。
- 不是把出片按钮摆给用户：出片仍是人的动作，只是现在有明确的「可以出片了」状态。
- 不是强制所有片子走完整流程：`< 15s` 或用户明确说「快速」时走快速通道（见 §7）。
- 不是给外部 MCP 加无法绕过的锁：外部 AI 仍可按现有工具做事，工作室模式先约束内部 AI 与 UI 流程。

## 3. 阶段机

| # | 阶段 | 进入条件（磁盘） | 产物 | 机器闸门 | 人闸门 | 失败回退 |
| - | ---- | ---------------- | ---- | -------- | ------ | -------- |
| S0 | 立项 | 有工程、无 `studio/timeline.js` | 任务书（`propose_brief` 的结构化内容） | 工程存在、片型/画幅已定 | **G1 任务书认可** | 回讨论态改目标 |
| S1 | 导演案 | G1 通过 | `studio/treatment.md` + benchmark 参考帧 | treatment 含：受众/时长/节拍/逐镜意图/signature shot/声音设计表/字幕策略 | **G1.5 导演案认可**（可与 G1 合并） | 回 S1 重写，不进画面 |
| S2 | 风格定版 | 导演案通过 | `STYLE_LOCK`（写进 `timeline.js`）+ 3 张风格帧 | `style-lock` 检查通过；风格帧来自 `render.mjs --directions` | **G2 选定 1–2 张（两张 = 第一张主风格 + 第二张按镜头混用）** | 回 S2 换风格/换帧 |
| S3 | 画面搭建 | G2 通过 | `timeline.js` / `index.html` / `motion.js`；可持续预览 | `preflight` 的 timeline / coverage / clip-frames / asset / SAR / frame-direction 全过 | 无（预览随时可看） | 回 S3 修；不消耗审核轮次 |
| S4 | 声音 | 画面可连续播放 | `score.mjs`、`audio/`、词钟与 `NARRATION` | `sound-design` 通过；人声优先混音检查通过；`preflight` 全绿 | 试听片段（可选） | 回 S4 重混 |
| S5 | 审片 | S3/S4 机器闸门全过 | `review/rounds.json` 审核报告 + 抽帧接触表 | `text-check` / `bounds-check` / `--art-check` 无 blocking；审核角色连续两轮零问题 | **G3 预览认可 / 说出片** | 回对应阶段；同一问题两轮不收敛就停下来问人 |
| S6 | 交付 | G3 通过 | `deliverable.mp4` + poster + cover | `inspect.mjs qa` 全过且写 deliverable | **G4 成片验收**（人看完成片） | 保留旧成片，不覆盖；记录返修原因 |

阶段是**单向推进、可回退**：回退不删产物，只把阶段指针退回去，并保留上一版 treatment / style 帧 / 成片用于对比。

### 阶段推导（单一事实）

新增 `src/shared/studio-stage.ts`（纯函数、node-free）+ `src/main/skills/stage.ts`（读盘）：

```
无 timeline.js                         → S0
无 treatment / G1 未过                 → S1
styleLock 缺失或不完整 / G2 未过        → S2
preflight 的画面类检查有 fail           → S3
sound-design 或混音检查有 fail          → S4
text/bounds/art-check 有 blocking      → S5
审核未过 / G3 未过                      → S5
无 deliverable                         → S6
deliverable 存在                        → Done
```

- 只读推导，不改任何源码；`project.json` 不加 `stage` 字段（第二真相禁令）。
- 回退判定加**滞后**：某个检查短暂失败不立刻把阶段打回去，连续两次轮询都失败才降级，避免 UI 抖动。
- 每次推导结果写一条 `journal.jsonl`（`source=host`，`target=stage:<id>`），人能看到「什么时候因为什么退回了」。

## 4. 闸门与落盘

新增 `studio/gates.json`（**宿主写，AI 只读**）：

```json
{
  "version": 1,
  "project": "dir-key",
  "gates": {
    "brief":   { "ok": true, "at": "2026-11-16T10:00:00Z", "hash": "sha1-of-treatment" },
    "style":   { "ok": true, "at": "...", "pick": "qa/styleframes/contact/a_t10.png", "picks": ["qa/styleframes/contact/a_t10.png", "qa/styleframes/contact/b_t10.png"], "slug": "a" },
    "preview": { "ok": true, "at": "...", "hash": "sha1-of-timeline+index" },
    "final":   { "ok": true, "at": "...", "hash": "sha1-of-deliverable" }
  }
}
```

- `hash` 用来失效：treatment / 源码 / 成片改过，旧闸门自动作废，阶段退回。
- G1/G1.5 由人点「认可」写入；G2 由人点某张风格帧写入；G3 是用户说出片；G4 是用户看完成片点「验收」。
- `gates.json` 不进 `project.json`，不参与渲染；删掉等价于所有闸门重来（可恢复，不破坏成片）。
- 撤销闸门只写 `ok:false`，保留历史 `at` / `revokedAt` / 原因，便于复盘「为什么这版被退回」。

## 5. UI：工作室模式长什么样

复用现有三列工作台，不新造页面：

- **标题栏**加模式开关「对话 / 工作室」。工作室模式是当前工程的选择，存 `localStorage`（按工程 dir key）。
- **阶段轨（StageRail）**：横向六格，显示当前阶段、阻塞数、闸门状态；鼠标悬停给一句「下一步做什么」。
  放在监视器上方，高度不超过 56px，不挤压预览。
- **闸门卡（GateCard）**：轮到人做决定时出现在监视器下方或右侧，最多一张：
  - G1：任务书摘要 + 「认可 / 修改」；
  - G2：三张风格帧并排，点选 1–2 张（第一张作主风格；选两张时第二张进 `STYLE_SET` 按镜头混用），「都不对」换一组方向；
  - G3：预览摘要（时长、镜头数、检查结果）+ 「可以出片 / 再改改」；
  - G4：成片播放器 + 「验收 / 返修」。
- **阶段面板**：右侧会话区在工作室模式下变成「阶段说明 + 现场指令」，历史对话收进抽屉；不删聊天能力。
- **阻塞清单**：直接读 `preflight` / `--art-check` 的结果，点一条跳到对应镜头 / 源码行（复用现有 `[shot:<id>]` 引用卡）。
- **不新增出片按钮**：G3 的「可以出片」本质是用户授权，AI 仍走 `run_build` 审批卡。

组件落点：

- `src/renderer/src/editor/StageRail.tsx`（新）
- `src/renderer/src/editor/GateCard.tsx`（新）
- `src/renderer/src/pages/StudioPage.tsx`（挂载 + 模式状态 + 轮询）
- `src/renderer/src/lib/studio.ts`（`fetchStudioStage` / `postGate`）
- `src/renderer/src/assets/main.css` 或局部样式（沿用现有 token，不新调色板）

## 6. AI 编排：阶段内自主，阶段间守门

- **系统提示注入**：`agent/service.ts` 在现有提示后追加一节省略版阶段上下文：
  - 当前阶段、该阶段允许写的文件（沿用 `config/agent-rules.yaml` 的域）、禁止提前做的事；
  - 下一步闸门与阻塞项（来自 `preflight` / art-check 的结构化结果）；
  - 「不要把阶段结论留在聊天里，写进对应产物」。
- **角色分工不变**：策划 → 美术 → 剪辑 → 混音 → 审核。工作室模式只规定**顺序和产物**，不新增角色。
- **阶段内循环**：AI 可以反复改源码、跑检查、看帧，不需要每步问人；只有到闸门才停。
- **阶段切换**：宿主根据磁盘推导，不靠 AI 自报。AI 说「做完了」不算，检查过了才算。
- **工具前置**：`run_build` 在工作室模式下检查 G3；未过返回 `ok:false` 并给「还差什么」，不弹审批卡。
  外部 MCP 保持旧行为（不带模式标记 = 不启用闸门）。

## 7. 快速通道与边界情况

| 情况 | 处理 |
| ---- | ---- |
| 片长 < 15s 或用户说「快速 / 先来个草稿」 | 跳过 S1 导演案与 G2 风格帧；仍要求 `STYLE_LOCK`、`sound-design` 与 art-check |
| 纯音乐片 / 无旁白 | S4 只查配乐铺底与音效家族，不要求 J/L cut |
| 实拍 vlog | S2 风格锁允许 `moves: ['cut','hold','push']` 这类剪辑语法；art-check 的「重复构图」跳过（素材决定构图） |
| 长片（> 3 分钟） | 阶段机按**章**运行：每章 S1–S5，整片 S6 汇总；成本按章累计 |
| 外部 MCP | 阶段只读展示；闸门不强制。`get_status` 附带 `stage` 与 blockers，方便外部 AI 自己遵守 |
| 用户中途大改方向 | 撤销 G1/G2，阶段回到 S1；旧 treatment / 风格帧保留为 `*.prev` |
| 审核两轮不收敛 | 停止自动返修，G3 卡上给出「人来看 / 换方向 / 接受当前」三选一 |

## 8. 成本与时间预算（历史设计：预算治理已移除，只保留阶段耗时/用量记账）

以 30–60s 短片为目标，工作室模式比一次性生成慢，但返修轮次应更少：

| 阶段 | 目标时长 | Token 上限（初版） | 超限动作 |
| ---- | -------- | ------------------ | -------- |
| S1 导演案 | 8–15 min | 250k | 收窄 benchmark 数，先交一版 |
| S2 风格定版 | 8–15 min | 250k | 只出 3 张帧，不反复重渲 |
| S3 画面搭建 | 15–30 min | 800k | 先保主线，删非必要镜头 |
| S4 声音 | 8–15 min | 300k | 复用已验收的 bed / 音效家族，不重作曲 |
| S5 审片 | 10–20 min | 400k | 最多两轮；第三轮必须人介入 |

- 每个阶段结束时记录 `{stage, wallMs, tokensIn/Out, buildCount, reviewRounds}` 到 `studio/qa/stage-cost.jsonl`；每次 run 收尾另记一条 `{kind:'run', stage, tokens, costUsd}`。
- 设置页给一个「工作室模式预算」档（省 / 标准 / 精细），只调 token 上限（0.6× / 1× / 1.5×），不改阶段顺序；风格帧固定三张（拍板）。
- 任何阶段超时（默认 S3 30 min、S5 20 min）先暂停并给「继续 / 降档 / 停」三选一，不静默烧 token；选择落 `gates.json.controls`，「降档」只覆盖当前工程。

## 9. 分阶段实施

### M0 — 阶段机 + 阶段轨（只读，先让人看见）

1. `src/shared/studio-stage.ts`：阶段枚举、推导纯函数、`StageSnapshot` zod 契约。
2. `src/main/skills/stage.ts`：读 `project.json` / `timeline.js` / `preflight` / `qa/*.json` / `review`，产出 snapshot；连续失败两次才降级。
3. `GET /studio/stage`（`build-routes.ts` 或新 `stage-routes.ts`）。
4. `fetchStudioStage` + `StageRail` 挂进 `StudioPage`。
5. `agent/service.ts` 注入阶段上下文（只读，不拦工具）。

**验收**：新建工程显示 S0；scaffold 后 S1；写入完整 `STYLE_LOCK` 后 S2/S3 正确推进；所有推导有测试。

### M1 — treatment + 闸门落盘

1. `studio/treatment.md` 写入白名单（`config/agent-rules.yaml` 的美术/策划角色）；模板与 `TIMELINE_CONTRACT_TEXT` 同风格：短、可检查。
2. `studio/gates.json` 读写（宿主），`POST /studio/gate` + `GET /studio/stage` 带上闸门状态。
3. `GateCard` 的 G1 / G1.5；撤销与 hash 失效。
4. `run_build` 在工作室模式检查 G3。

**验收**：没认可 treatment 时不能进入 S3；改了 `timeline.js` 后 G2 自动失效并退回 S2；MCP 不受影响。

### M2 — 风格帧与画面闸门

1. `/studio/stage/styleframes`：调 `render.mjs --directions` 出 3 帧，落 `studio/qa/styleframes/`；复用 `/studio/image` 展示。
2. G2 选择落 `gates.json`，AI 收到「选中的帧 + slug」后写 `STYLE_LOCK`。
3. `preflight` 结果按「画面类 / 声音类 / 文字类」分组回给阶段机；S3 只看画面类。
4. art-check 接进 S5 的 blocking 列表。

**验收**：选帧前阶段停在 S2；选帧后 AI 写的 `STYLE_LOCK` 与选中帧一致；art-check 的空镜能退回 S3。

### M3 — 声音、审片与成本

1. S4 接入 `sound-design` + 混音检查 + 试听片段（复用监视器音频）。
2. S5 接入审核角色与两轮收敛规则；`review/rounds.json` 作为阶段产物。
3. `stage-cost.jsonl` + 设置页预算档 + 超时三选一。
4. 长片按章运行（`long/chapters.json` 已有，不改结构）。

**验收**：从 S0 到 Done 跑通一条 30s 片；两轮审核不收敛时确实停下来；成本记录可按阶段汇总。

## 10. 测试与守卫

- `test/studio-stage.test.ts`：推导表（8 种磁盘状态）、滞后降级、闸门 hash 失效、`project.json` 不被写入阶段字段。
- `test/stage-routes.test.ts`：`GET /studio/stage` 形状；`POST /studio/gate` 合法/非法；G3 未过时 `run_build` 拒绝。
- `test/agent-rules.test.ts` 扩展：各阶段可写文件集合与角色域一致。
- `test/timeline-contract.test.ts` 保持：`STYLE_LOCK` 契约样例仍能过解析。
- UI：`npm run typecheck:web` + 手动走一遍六阶段（无 React 测试基建，不新增）。
- 文档：`.qoder` 不新增；本文件与 `AGENT.md` 的 `/studio/stage`、`gates.json` 同步。

## 11. 验收标准（工作室模式算「做完」）

1. 新建工程默认对话模式；开启工作室模式后能看到六阶段、当前阶段、下一步。
2. 每个阶段都有**可指出的磁盘产物**；没有产物就没有「完成」。
3. 四道闸门都能撤销；撤销后阶段与 AI 上下文立即回退。
4. `preflight` / `sound-design` / `--art-check` 的结果直接成为阶段阻塞项，不另做一套判定。
5. 一条 30–60s 片从 S0 到 Done 全程不手改 `project.json`，阶段可从磁盘重建。
6. 快速通道可用，且仍过 `STYLE_LOCK` 与 art-check。
7. 外部 MCP 行为不变；`get_status` 能看到阶段但不被锁。

## 12. 风险与取舍

| 风险 | 取舍 |
| ---- | ---- |
| 流程太重，短片也走六阶段 | 快速通道 + 默认对话模式；工作室模式是 opt-in |
| 人闸门变成机械点确认 | 每道闸门只问一个决定，卡上给「为什么现在要你决定」；连续两次同一选择后允许「本次不再问」 |
| 阶段推导抖动 | 连续两次失败才降级；闸门 hash 失效只在源码真变时触发 |
| 成本失控 | 阶段 token 上限 + 超时三选一；审核最多两轮 |
| 与外部 AI 冲突 | 外部只读阶段；硬闸只在内部 AI + `run_build` 的工作室模式分支 |
| 变成第二真相 | 阶段只推导、不落盘到 `project.json`；`gates.json` 只存人的决定，不存画面事实 |

## 13. 需要你拍板的三件事（已拍板）

1. **模式默认值**：新工程默认「对话」，工作室模式由用户开启（已定）。
2. **G1 是否合并**：任务书认可与导演案认可合成一道 `brief` 闸门（已定）。
3. **风格帧数量**：固定 3 张，不做精细档 5–6 张（已定）。

这三件事不影响 M0（阶段机只读），可以在 M0 跑起来后再定；但它们决定 M1 的 UI 与成本档。
