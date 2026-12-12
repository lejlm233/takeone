# PLAN-LEAN-SURFACE

> 目标：把框架里「已经没人用、却还在占入口/占进程/占心智」的表面收掉，同时保留风格图鉴的用户预览与 AI 参考价值。
>
> 两条原则：
> 1. 只删**宿主内没有调用点**的上游支线，不动出片主链；
> 2. 风格库不删，改成「默认精选 + 全量可查」，海报转 WebP 降体积。

## A. 清理上游审片/导出死支线

### A1. 技能包

删除这些文件（上游 editor 工作台/导出链，宿主已无 UI 调用）：

- `resources/motion-showreel/assets/editor/`（整目录）
- `resources/motion-showreel/scripts/editor.mjs`
- `resources/motion-showreel/scripts/preview.mjs`
- `resources/motion-showreel/scripts/progress.mjs`
- `resources/motion-showreel/scripts/lib/editor-model.mjs`
- `resources/motion-showreel/scripts/lib/editor-media.mjs`
- `resources/motion-showreel/scripts/lib/editor-progress.mjs`

同时：

- `scripts/scaffold.sh` 删掉 editor/preview 调试提示，改为「用应用工作台监视器看画面」。
- `src/main/skills/locate.ts` 的核心 CLI 从四个降为三个（`scaffold.sh` / `render.mjs` / `inspect.mjs`）。
- `src/main/skills/runner.ts` 删除 `EditorAction`、`editor` 超时/白名单/`case 'editor'`。

### A2. 宿主导出适配层

删除：

- `src/main/skills/editor-jobs.ts`
- `src/main/index.ts` 的 `EditorExportService` 构造、注入、退出 dispose
- `src/main/skills/build-routes.ts` 的 `/studio/editor-export` GET/POST、导入与 `ctx.editorExport`
- `src/shared/review-protocol.ts` 的 `editorExportStateSchema` / `editorExportOverviewSchema`
- `src/renderer/src/lib/studio.ts` 的 `fetchEditorExport` / `postEditorExport` 与相关导入
- `test/editor-jobs.test.ts`；`test/review-protocol.test.ts` 对应 schema 用例

### A3. 工作区只保留导航

`open_workspace` 的工具语义改为「把主窗口切到工作台页」：

- `main/preview/workspace.ts` 删掉 runner / editor URL / 进程生命周期，只维护 `studioDir` 并向 renderer 推 `nav:editor`。
- `POST /studio/workspace` 只接受 `{action:'open'|'close'}`，不再收 `bounds/size/fps`；`GET` 保留状态查询。
- 删除 `WorkspaceApi.setBounds/editorBase`，`WorkspaceManager` 不再启动任何子进程。
- `open_workspace` 的入参 schema 改为空对象；MCP、内部 AI、契约、AGENT/README 同步。
- `build-routes.test.ts` 改为验证「open 只导航、不要求尺寸/bounds」。

## B. 风格库：默认精选 + 全量可查 + 海报 WebP

### B1. 精选集

- 新增 `resources/lemo-styles/CORE.json`：16 个默认推荐 slug（不删任何风格）。
- `styleEntrySchema` 增加 `core: boolean`；`styleEntryFromJson(raw, hasPoster, core)`。
- `main/skills/library.ts` 读取 `CORE.json` 并给 `listStyles()` 打标。
- `StylePicker` 增加「精选 / 全部」切换，默认精选；外部带入非精选 slug 时自动切到全部。
- AI 提示统一改成「先看 `CORE.json` 的 16 张精选；用户明确要更冷门方向再看 `INDEX.md` 全量」：
  - `main/extensions.ts` 的 `builtin-styles` note
  - `shared/prompt-cards.ts`、`main/agent/service.ts`、`shared/agent-contract.ts`、`mcp/index.ts`

### B2. 海报压缩

- 99 张 `posters/<slug>.jpg` → `posters/<slug>.webp`（960×540，q80），删除 JPG。
- `posterPath()` 支持 `.webp/.jpg/.jpeg/.png`，兼容外部完整库的 `styles/<slug>/poster.*`。
- 更新 `BUILTIN.json`、`ATTRIBUTION.md`、`INDEX.md`、`about.ts`、`AGENT.md`、`README.md`。
- 更新 `builtin-styles.test.ts` / `skill-catalog.test.ts` 的扩展名与数量断言。

## C. 验证与收尾

- `npm test`（node:test 全量）与 `npm run typecheck`。
- 搜索确认不再有 `editor.mjs` / `editor-jobs` / `/studio/editor-export` / `setBounds` 的活引用（构建产物 `out/`、`dist*/` 不算）。
- 文档一致性门禁：路由表、MCP 工具数、agent 工具数、事件帧数保持一致。
- 提交并推送 `feat/studio-mode`。
