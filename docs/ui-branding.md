# UI 品牌化改造方案（已实施：主题令牌 / 影棚暗房 / Anton 编号分区均已落地）

> 2026-11-09 · 背景：应用主体 UI（首页/编辑器/设置）被反馈「配不上 takeone-website 主页的炫酷」。
> 本方案只动视觉层，不改任何业务逻辑与交互结构。

## 一、诊断：差距在哪

官网的「炫」来自四件事：深底影棚基调、Anton 展示字型、胶片/街机母题、编号分区版式与微动效。
应用主体目前是标准 shadcn 工具风：白卡 + 1px 边框 + 圆角 + 语义色令牌。主题系统本身是好的
（`themes.ts` 纯数据注册表 + 运行时注入 CSS 变量，组件零写死颜色），**缺的不是颜色，是母题延续、
排版张力和质感**。

结论：不照搬官网营销页，用「同一套品牌语言做低饱和暗线」改造工具 UI。

## 二、设计原则（三条红线，来自已踩过的坑）

1. **一切颜色走令牌**：新效果只引用 `var(--*)`（含 `--primary-grad`），不写死色值；
   需要新令牌就加进 `themes.ts` 的 ThemeTokens（如 `--film-perf` 齿孔色、`--surface-glass` 玻璃卡底）。
2. **动效只碰 transform / opacity**：全部走合成器线程。启动画面卡顿的前车之鉴——主线程动画
   （描边/字标类）在 GPU 缓存锁冲突时会被饿死。扫光/呼吸用伪元素 + transform 位移实现。
3. **纹理零资源文件**：齿孔纹、噪点、光斑全部用 CSS 原生（repeating-gradient / radial-gradient）
   或构建期 data URL（`?inline`，同 crew-textures 先例），保证打包态 `file://` 可用、origin-clean。

## 三、P1 · 见效最快（约 1 天，纯 CSS/令牌层）

### 1. Anton 展示字型（只做英文数字层）
- 素材：官网仓 `fonts/anton-latin.woff2`，复制进 `src/renderer/src/assets/fonts/`，
  `@font-face` + `font-display: swap`；打包进 bundle（file:// 安全）。
- 只用于「展示型英文/数字」：监视器时间码、画幅比例 `9:16`、片长秒数、空状态大字、
  设置页版本号。**中文一律不动**（Anton 无中文字形）。
- 新组件类 `.font-display`（main.css @layer components），约 10 处调用点。

### 2. 新默认主题「影棚暗房」（官网同款基调）
- `themes.ts` 新增 ThemeDef：深紫黑底（比现 nebula dark 更沉）、`--primary-grad` 用官网同款
  双紫渐变、radius 收紧到 0.5rem（工具感）。**设为缺省主题**（`ThemeProvider` 缺省 id）。
- 现有 5 套主题全部保留，设置页可切。

### 3. 玻璃质感卡片
- 卡片基座从 `bg-card`（纯色）改为：半透明底 + `backdrop-filter: blur` + 渐变细描边
  （1px，`--primary` 8% 透明度→边缘）。做法：`bg-card/70 + backdrop-blur` 工具类 +
  新 CSS 类 `.card-glass`（含 `border: 1px solid transparent; background-clip: padding-box`
  双层渐变描边技巧）。
- 范围：首页三列卡、设置页卡、编辑器面板头。逐卡替换 `rounded-lg border bg-card`。

### 4. 统一微动效（全部 transform/opacity）
- 卡片 hover：描边呼吸（伪元素描边 opacity 0→1，200ms）+ 抬升 1px（translateY）。
- 按钮：active scale(0.98)；渐变按钮 hover 从 filter:brightness 改为叠层高光位移（更顺滑）。
- 页面/面板切换：150ms opacity 淡入。
- 集中写在 main.css 的 keyframes + 工具类，不给组件散落写 animation。

### 5. 背景打破纯平
- background 层加两个固定 radial-gradient 紫色光斑（opacity 4~6%，`background-attachment: fixed`
  或 body::before）+ 3% 噪点（SVG feTurbulence 内联 data URL）。
- 只加在暗色模式；亮色模式保持干净。

## 四、P2 · 结构性（2~3 天，动版式不动逻辑）

### 6. 首页 hero 化（编号分区式版式）
- 中列「新建工程」区改 01/02/03 编号分区：01 选片型 / 02 定画幅 / 03 挑风格（可选）（示意见会话内 SVG）。
- 片型卡改「描边选中卡」：未选 0.5px 暗描边，选中 1.5px `--primary` 描边 + 内侧 4% 紫晕
  （box-shadow inset，令牌色）；分区标题行下沿加 3px 渐变短线。
- 风格区保持内滚逻辑不变，只换皮。

### 7. 监视器影院化（编辑器品牌锚点）
- 监视器容器加「放映厅」氛围：上下沿 35mm 齿孔细纹（repeating-gradient，与启动页胶片带同参数）、
  四角暗角（radial-gradient）、时间码 Anton + `--primary` 微光（text-shadow 令牌色 20%）。
- 画幅标签、帧拖拽、预览代理等交互逻辑零改动，Monitor.tsx 只动容器层 JSX/CSS。

### 8. 空状态插画化
- 工程列表空、会话空、素材空：复用启动页已内联的镜头图标/胶片带 SVG 语言，
  做静态小图（描边线稿 + 令牌色），替代纯灰字。可先抽 `components/empty-art.tsx` 三件套。

## 五、P3 · 锦上添花（各半天，可单独挑）

- **侧栏导航**：选中态渐变描边 + 左缘 2px 光条（`--primary-grad`）。
- **选中态语言统一**：角色页 crew 卡的发光/描边语言抽成 `.selected-ring` 工具类，
  推广到片型卡/画幅卡/风格卡/列表选中。
- **出片成功态**：「打板」动效（两帧 transform 合成，500ms，跑完即停）。

## 六、验收清单（做完 P1 后自查）

- [ ] 切到 5 套旧主题（亮/暗）无一破相——所有新效果在令牌缺失时有合理降级。
- [ ] 打包态（file://）下字体、噪点、纹理全部正常（`npm run build` 后真开一次）。
- [ ] 首页/编辑器在 GPU 缓存冲突场景（双实例）下动画不被饿死（只碰 transform/opacity）。
- [ ] `npm test` 全绿（splash 品牌守卫、settings 契约不受影响）。
- [ ] `npx eslint --no-cache .` 干净（别信 --cache）。

## 七、落地顺序建议

P1 全做（1 天）→ 真机看效果 → 决定 P2 是否上（其中 7 监视器影院化性价比最高）→ P3 按心情挑。
