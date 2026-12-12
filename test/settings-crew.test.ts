/**
 * 设置页「角色配置」门禁：官网 02 THE CREW 的六张街机选人卡是随包资产，
 * 丢一张图、把人设另写一份、把配置改回旧表格或全屏遮罩弹窗、或者给角色页
 * 加回滚动容器（立绘会被裁掉）都是用户明确否掉的退化，这里逐条钉住。
 * 配置最终落在角色页底部的常驻 dock：未选中给引导、点卡切换、关闭释放选中。
 * 官网 02 THE CREW 的「活立绘」（比例容器 + WebGL 发丝流动 + 光尘 + 视差 + 主题色灯光）
 * 也已搬进客户端：这里锁住结构、降级路径与两仓同源的比例/角色色。
 * 打包态是 file://，WebGL 纹理必须走独立的内联 data URL 副本（同源、origin-clean），
 * 这里也钉住六份副本、CSP 放行与「纹理不许吃 DOM 里的 file:// 图」。
 * 立绘与 canvas 的遮罩分工：静态 img 不许叠 mask-image（会把 drop-shadow 裁成硬边），
 * 底部压暗统一由带横向羽化的 .crew-card::before 承担；选中后的活性层
 * （.crew-gl/.crew-dust）则必须叠官网同款的底部渐隐 mask——立绘源图底缘是硬切边，
 * 选中态主题色灯光一照就会露馅。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { agentRoleCard } from '../src/shared/agent-contract.ts'
import { CHIEF_ROLE_ID, CHIEF_ROLE_LABEL } from '../src/shared/settings-schema.ts'
import { CREW_CARDS, CREW_SUB_ROLE_IDS, crewCard } from '../src/renderer/src/pages/crew-cards.ts'

const ROOT = join(import.meta.dirname, '..')
const ROLES_DIR = join(ROOT, 'src/renderer/src/assets/roles')
/** 官网已独立到同级仓库 takeone-website；存在时顺手核对立绘同源，缺仓库就跳过 */
const WEB_ROLES_DIR = join(ROOT, '..', 'takeone-website', 'assets', 'img', 'roles')
const crewCss = readFileSync(join(ROOT, 'src/renderer/src/assets/crew.css'), 'utf8')
const cardsTsx = readFileSync(join(ROOT, 'src/renderer/src/components/CrewCards.tsx'), 'utf8')
const liveTs = readFileSync(join(ROOT, 'src/renderer/src/components/crew-live.ts'), 'utf8')
const texturesTs = readFileSync(join(ROOT, 'src/renderer/src/components/crew-textures.ts'), 'utf8')
const dataTs = readFileSync(join(ROOT, 'src/renderer/src/pages/crew-cards.ts'), 'utf8')
const settings = readFileSync(join(ROOT, 'src/renderer/src/pages/SettingsPage.tsx'), 'utf8')
const rendererHtml = readFileSync(join(ROOT, 'src/renderer/index.html'), 'utf8')
const WEB_INDEX = join(ROOT, '..', 'takeone-website', 'index.html')
const WEB_CSS = join(ROOT, '..', 'takeone-website', 'assets', 'css', 'style.css')
const WEB_MAIN = join(ROOT, '..', 'takeone-website', 'assets', 'js', 'main.js')

const PORTRAIT_FILES = [
  'planner.webp',
  'artist.webp',
  'supervisor.webp',
  'reviewer.webp',
  'mixer.webp',
  'editor.webp'
]

test('六张立绘随包内置，且与官网素材同一份（不许留空文件或占位图）', () => {
  for (const f of PORTRAIT_FILES) {
    const p = join(ROLES_DIR, f)
    assert.ok(existsSync(p), `缺立绘 ${f}：打包后的角色卡会开天窗`)
    assert.ok(statSync(p).size > 20_000, `${f} 体积异常，可能是占位图`)
    const web = join(WEB_ROLES_DIR, f)
    if (existsSync(web)) {
      assert.equal(statSync(p).size, statSync(web).size, `${f} 与官网素材不是同一份，视觉会漂`)
    }
  }
})

test('立绘 URL 必须是六个编译期字面量，Vite 才会在 file:// 下算出正确路径', () => {
  const urls = [
    ...dataTs.matchAll(/new URL\('\.\.\/assets\/roles\/([a-z]+)\.webp', import\.meta\.url\)/g)
  ]
  assert.equal(urls.length, 6, '拼模板字符串会让 assetImportMetaUrl 跳过转换')
  assert.deepEqual(
    urls.map((m) => m[1]).sort(),
    PORTRAIT_FILES.map((f) => f.replace('.webp', '')).sort()
  )
  assert.doesNotMatch(dataTs, /new URL\(`/, '立绘路径不能用模板字符串')
})

test('卡面数据单源：1 主 + 5 子，姓名/职位/MBTI/人设一律取角色注册表', () => {
  assert.equal(CREW_CARDS.length, 6)
  const ids = new Set(CREW_CARDS.map((c) => c.id))
  assert.equal(ids.size, 6, '不能有两张卡指向同一个角色')
  assert.ok(ids.has(CHIEF_ROLE_ID), '总编鹿溪必须在卡组里')
  assert.deepEqual(
    [...ids].filter((x) => x !== CHIEF_ROLE_ID).sort(),
    [...CREW_SUB_ROLE_IDS].sort(),
    '子角色卡必须覆盖注册表的全部 id，多一个少一个都要同步'
  )
  for (const card of CREW_CARDS) {
    const reg = card.id === CHIEF_ROLE_ID ? undefined : agentRoleCard(card.id)
    assert.equal(card.name, reg?.name ?? '鹿溪')
    assert.equal(card.label, reg?.label ?? CHIEF_ROLE_LABEL)
    assert.equal(card.mbti, reg?.mbti ?? 'ENTJ（指挥官）')
    if (reg) assert.equal(card.persona, reg.persona, `${card.name} 的人设不许另写一份`)
    assert.equal(card.mbti.slice(0, 4).length, 4, '卡面只显示四字母 MBTI')
    assert.ok(card.en && card.note && card.quote && card.tone, `${card.name} 缺展示字段`)
    assert.ok(card.portrait.includes('roles/'), `${card.name} 没绑到内置立绘`)
  }
  assert.equal(CREW_CARDS[2].id, CHIEF_ROLE_ID, '总编居中，排列要跟官网 02 THE CREW 一致')
  assert.equal(crewCard(CHIEF_ROLE_ID)?.name, '鹿溪')
  assert.equal(crewCard('nobody' as typeof CHIEF_ROLE_ID), undefined)
})

test('卡组是纯展示按钮：不塞表单控件，选中由 aria-pressed 表达', () => {
  assert.match(cardsTsx, /className=\{cn\('crew-card', selected === card\.id && 'is-active'\)\}/)
  assert.match(cardsTsx, /aria-pressed=\{selected === card\.id\}/)
  assert.match(cardsTsx, /<button[\s\S]*?type="button"/)
  assert.doesNotMatch(cardsTsx, /<select|<input|<form/, '卡里放下拉框会被展开动画推来推去')
  assert.match(cardsTsx, /selected: CrewRoleId \| null/, 'null 表示弹窗关闭、全部回到未选态')
})

test('设置页：点卡在底部 dock 配置，关闭/切页/Esc 都释放选中，改动即存的逻辑不变', () => {
  assert.match(settings, /useState<CrewRoleId \| null>\(null\)/, '缺省不能有选中卡')
  assert.match(settings, /className="crew-dock"/, '配置区回到角色页底部，不是浮窗')
  assert.match(settings, /role="region"/, 'dock 是页面内的一个区块')
  assert.match(settings, /selectedCrew && selectedCard \? \(/, '点卡后才展开配置')
  assert.match(settings, /crew-dock-idle/, '未选中时底部有引导内容，不留空白')
  assert.match(settings, /className="crew-dock-close"/, 'dock 自带关闭按钮')
  // 注意：模型页另有自己的编辑弹窗（aria-modal），只盯角色配置专属的 portal / modal 类名
  assert.doesNotMatch(settings, /createPortal|crew-modal/, '角色配置的全屏遮罩弹窗已撤掉，别再回来')
  assert.match(settings, /const closeCrewConfig = \(\): void => setSelectedCrew\(null\)/)
  assert.match(settings, /if \(e\.key === 'Escape'\) setSelectedCrew\(null\)/)
  assert.match(
    settings,
    /if \(s\.id !== 'agent'\) setSelectedCrew\(null\)/,
    '切到别的设置页要释放选中'
  )
  assert.match(settings, /onSelect=\{toggleCrew\}/, '点卡走 toggle，不是无脑赋值')
  assert.match(settings, /cur === id \? null : id/, '再点一次已选中的卡要取消选中')
  assert.match(settings, /selected=\{selectedCrew\}/)
  assert.doesNotMatch(
    settings,
    /crew-config-hint/,
    '行内的「改动即存 / 已保存」会撑高 dock，别再回来'
  )
  assert.match(settings, /crew-dock-toast/, '保存提示改用不占文档流的浮层')
  // 配置仍然落到既有的保存链，不许改成只在本地 state 里打转
  assert.match(settings, /void commitRoles\(\{ defaultModelId: e\.target\.value \}\)/)
  assert.match(
    settings,
    /void commitRoles\(\{\s*roleModels: \{ \.\.\.roleModels, \[configId\]: e\.target\.value \}\s*\}\)/
  )
  assert.match(
    settings,
    /void commitRoles\(\{\s*roleThinking: \{ \.\.\.roleThinking, \[configId\]: e\.target\.value \}\s*\}\)/
  )
  assert.match(settings, /跟随总编（默认模型）/, '子角色缺省跟随总编')
})

test('设置页文案与结构：角色配置 / 新说明 / 去掉默认白卡 / 不留旧表格', () => {
  assert.match(settings, /className="crew-index">角色配置<\/p>/)
  assert.doesNotMatch(settings, /THE CREW/, '官网的章节编号不该出现在客户端')
  // prettier 会把 JSX 里的长中文折行（渲染时折成一个空格），断言先把空白抹平
  const compact = settings.replace(/\s+/g, '')
  assert.match(
    compact,
    /一支片由「1主\+5子」的角色流水线完成，点击角色卡可配置指定模型和思考档，默认跟随总编/
  )
  assert.doesNotMatch(settings, /名字里都藏着一只陆地兽/, '旧说明已替换')
  assert.doesNotMatch(
    settings,
    /配置角色所使用的模型|NOW CONFIGURING|w-36 shrink-0/,
    '旧表格/旧配置区不许回来（底部 dock 是新的，不是那张表）'
  )
  // 角色页不套默认白卡，深色展示台自己占满内容区
  assert.match(
    settings,
    /active === 'agent'\s*\? 'relative z-10 overflow-visible'\s*:[\s\S]{0,120}'overflow-y-auto px-1'/
  )
  assert.match(
    settings,
    /active === 'agent' \? 'min-h-0 w-full flex-1' : 'mx-auto w-\[60%\] min-w-\[360px\]'/
  )
  assert.match(settings, /active === 'agent' \? 'pl-6 pr-12' : 'overflow-hidden px-6'/)
})

test('角色页禁止滚动、立绘可破框压到左栏，面板撑满内容区', () => {
  assert.match(crewCss, /flex: 1;[\s\S]{0,200}min-height: 0;/, '展示台要 flex 撑满原内容区')
  assert.match(
    crewCss,
    /\.crew-scroll \{[\s\S]*?flex: 1;[\s\S]*?min-height: 0;/,
    '卡组吃掉剩余高度，一屏放完'
  )
  assert.match(crewCss, /overflow: visible;/, '破框链路不能有裁切')
  assert.doesNotMatch(
    crewCss,
    /\.crew-(stage|scroll|grid|card|portrait)[^{]*\{[^}]*overflow:\s*(auto|hidden|scroll)/,
    '任何一层 overflow 裁切都会把放大后的立绘切掉'
  )
  assert.match(crewCss, /grid-template-columns: repeat\(6, minmax\(0, 1fr\)\)/, '六张卡并排')
  assert.match(crewCss, /first-child[\s\S]{0,300}translateX\(-18px\)/, '第一张卡要能往外探到左栏')
  assert.match(crewCss, /last-child[\s\S]{0,300}translateX\(18px\)/, '最后一张对称外探')
  assert.match(crewCss, /pointer-events: none/, '立绘盖住左栏时不能挡导航点击')
  assert.match(crewCss, /\.crew-dock \{[\s\S]*?flex: 0 0 auto/, '底部 dock 常驻、不参与拉伸')
  assert.match(crewCss, /height: clamp\(118px, 15vh, 146px\)/, 'dock 高度锁死，切状态不跳动')
  assert.doesNotMatch(crewCss, /min-height: clamp\(118px/, '退回 min-height 会被内容撑高')
  assert.match(crewCss, /\.crew-dock-toast \{[\s\S]*?position: absolute/, '提示浮起、不占文档流')
  assert.match(crewCss, /\.crew-dock-idle/, '未选中时也有引导内容')
  assert.match(crewCss, /border-radius: var\(--radius\)/, '展示台圆角与其它内容区同源')
  assert.doesNotMatch(crewCss, /crew-modal|backdrop-filter|position: fixed/, '不再有全屏遮罩弹窗')
  assert.match(crewCss, /@media \(prefers-reduced-motion: reduce\)/)
})

test('圆角单源：其它内容区更明显一点，角色展示台自动跟到同一个值', () => {
  const themes = readFileSync(join(ROOT, 'src/renderer/src/theme/themes.ts'), 'utf8')
  const tw = readFileSync(join(ROOT, 'tailwind.config.js'), 'utf8')
  assert.match(tw, /lg: 'var\(--radius\)'/)
  assert.match(settings, /'overflow-y-auto px-1'/, '其它内容区单一滚动面，不再套 card-glass（避免两条底边）')
  assert.match(crewCss, /border-radius: var\(--radius\)/, '角色页不许再硬编码 8px')
  assert.doesNotMatch(crewCss, /border-radius: 8px/, '硬编码值会随主题漂移')
  const radii = [...themes.matchAll(/radius: '([\d.]+)rem'/g)].map((m) => Number(m[1]))
  assert.ok(radii.length >= 14, '每套主题都要带 radius 令牌（现役七套 x 亮暗）')
  assert.ok(
    radii.every((r) => r >= 0.75),
    '全部主题统一 0.75rem：切主题只换颜色，不许连圆角几何一起跳（2026-11-12 用户拍板）'
  )
})

test('主题外观：默认暗色、明暗是一枚圆形太阳月亮按钮、古典主义是常见 PC 灰白配色', () => {
  const themes = readFileSync(join(ROOT, 'src/renderer/src/theme/themes.ts'), 'utf8')
  assert.match(themes, /DEFAULT_MODE: ThemeMode = 'dark'/, '软件出厂即暗色（2026-11-12 用户拍板）')
  /* 没存过偏好才落默认；存过的 light 要原样认领，不许一刀切成 dark */
  assert.match(
    themes,
    /\?\? legacyPref\(storage, 'mode', PREF_MODE_KEY\) \?\? DEFAULT_MODE/,
    '已存的明暗偏好必须优先于出厂默认'
  )
  /* 古典主义：灰阶 0 饱和度 + Windows 同款 #0078d4 点缀，亮暗两套都要有 */
  assert.match(themes, /id: 'classic',\s*\n\s*name: '古典主义'/)
  assert.match(
    themes,
    /classic: \{[\s\S]*?primary: '206 100% 42%', \/\/ #0078d4[\s\S]*?radius: '0\.75rem'/,
    '古典主义亮色要落在 PC 默认观感（灰白底 + 系统蓝）'
  )
  const classicBlock = themes.match(/classic: \{[\s\S]*?\n {2}\}/)?.[0] ?? ''
  const classicRadii = [...classicBlock.matchAll(/radius: '([\d.]+)rem'/g)]
  assert.equal(classicRadii.length, 2, '古典主义亮暗两套令牌各带一次 radius')
  /* 设置页：明暗不再是两个并列按钮，而是一枚圆形太阳月亮切换钮 */
  assert.doesNotMatch(settings, />亮色<|>暗色</, '明暗二选一按钮已退役')
  assert.match(settings, /data-testid="mode-toggle"/)
  assert.match(
    settings,
    /rounded-full[\s\S]{0,500}IconSun[\s\S]{0,200}IconMoon/,
    '圆形按钮上图标随模式互换'
  )
  /* 外观三项各自一行（用户 2026-11-13 要求拆开，别挤在同一行）：
   * 明暗圆钮 / 减少动态效果开关 / 不透明度滑条，顺序由 reduce-motion.test.ts 再钉一次 */
  const rowStart = settings.indexOf('{/* 外观三项各自一行')
  assert.ok(rowStart > 0, '外观三项这一块的注释在位')
  const row = settings.slice(rowStart, rowStart + 3600)
  assert.match(row, /data-testid="card-alpha-slider"/, '不透明度滑条在这一块里')
})

test('活立绘结构对齐官网：比例容器 + 内层视差 + 双 canvas，hover/聚焦/选中都亮', () => {
  assert.match(cardsTsx, /className="crew-live"/)
  assert.match(cardsTsx, /className="crew-shift"/)
  assert.match(cardsTsx, /className="crew-gl"/)
  assert.match(cardsTsx, /className="crew-dust"/)
  assert.match(cardsTsx, /'--crew-ar': card\.ar/, '宽度必须由原图比例定，不能写死')
  assert.match(cardsTsx, /'--crew-tone-rgb': card\.toneRgb/, '底部灯光要拿到角色色')
  assert.match(
    cardsTsx,
    /attachCrewLive\(\s*el,\s*index,\s*CREW_TEXTURES\[card\.id\],\s*CREW_MASKS\[card\.id\]\s*\)/,
    '每张卡单独挂动画并领到自己那张内联纹理，不扫全页'
  )
  assert.match(
    cardsTsx,
    /card\.id === hovered \|\| card\.id === focused \|\| card\.id === selected/
  )
  assert.match(cardsTsx, /handle\?\.dispose\(\)/, '切页要收掉 rAF 与监听')
  // 卡里仍然只有展示内容：配置表单留在底部 dock
  assert.doesNotMatch(cardsTsx, /<select|<input|<form/)
})

test('活立绘模块：官网同款着色器 + 静默降级 + 减少动态效果时整个不挂载', () => {
  assert.match(liveTs, /attribute vec2 aPos/)
  assert.match(liveTs, /gl_FragColor = col/)
  assert.match(liveTs, /texImage2D\([\s\S]{0,240}catch/, 'file:// 下纹理被拦要静默降级')
  assert.match(liveTs, /prefers-reduced-motion: reduce/, '减少动态效果时返回 null')
  assert.match(liveTs, /card\.dataset\.live = '1'/, 'WebGL 就绪才接管静态图')
  assert.match(liveTs, /delete card\.dataset\.live/, '移开后还原静态图')
  assert.match(liveTs, /cancelAnimationFrame\(raf\)/)
  assert.match(liveTs, /window\.removeEventListener\('resize', onResize\)/)
  assert.doesNotMatch(liveTs, /document\.querySelectorAll|createPortal/)
})

test('卡的比例与角色色直接取官网，官网改了这边会红灯', () => {
  for (const card of CREW_CARDS) {
    assert.match(card.ar, /^\d+ \/ \d+$/, `${card.name} 缺原图宽高比`)
    assert.match(card.toneRgb, /^\d+, \d+, \d+$/, `${card.name} 缺灯光 RGB 三元组`)
  }
  // 独立官网仓存在时逐张核对；只 clone 了主仓就跳过
  if (existsSync(WEB_INDEX) && existsSync(WEB_CSS)) {
    const webIndex = readFileSync(WEB_INDEX, 'utf8')
    const webCss = readFileSync(WEB_CSS, 'utf8')
    // 角色卡那六个 --ar 排在下载区立绘之前
    const ars = [...webIndex.matchAll(/--ar:\s*(\d+ \/ \d+)/g)].map((m) => m[1]).slice(0, 6)
    const tones = [...webCss.matchAll(/--tone-rgb:\s*([\d, ]+);/g)].map((m) => m[1].trim())
    assert.equal(ars.length, 6)
    assert.equal(tones.length, 6)
    assert.deepEqual(
      CREW_CARDS.map((c) => c.ar),
      ars,
      '立绘比例要和官网逐张一致，否则人物会被拉胖或压瘦'
    )
    assert.deepEqual(
      CREW_CARDS.map((c) => c.toneRgb),
      tones,
      '角色色要和官网逐张一致'
    )
  }
})

test('发丝动效与官网同口径：wind=120，位移系数按 100 基准同步缩小', () => {
  // 官网把 uWind 的量纲从 1.x 改成整数档位（100 为基准，角色卡 120 / 主页与下载区 130），
  // 只改 wind 不改 shader 系数会把发丝位移放大上百倍，整张立绘糊掉。
  assert.match(liveTs, /wind: 120,/, '角色卡发丝强度与官网 initRoleCards 一致')
  assert.match(liveTs, /wave\*0\.000105/)
  assert.match(liveTs, /\*0\.000018/)
  assert.match(liveTs, /-0\.5\)\*0\.000030/)
  assert.doesNotMatch(liveTs, /wave\*0\.0105|\*0\.0030\)/, '旧口径系数不能和 wind=120 混用')
  // 官网新版还叠了 vol 体积权重与左上入射光（uLight）；角色卡 light 恒 0，hero 才开
  assert.match(liveTs, /uTint, uGamma, uOutline, uLight/, 'uniform 要带 uLight')
  assert.match(liveTs, /vol\*1\.2/, 'mask 要含官网新增的体积权重')
  assert.match(liveTs, /light: 0/, '角色卡不入射光')
  // 独立官网仓存在时逐值核对，官网再调档位这边会红灯
  if (existsSync(WEB_MAIN)) {
    const js = readFileSync(WEB_MAIN, 'utf8')
    const role = js.match(
      /function initRoleCards\(cards\)[\s\S]{0,400}?var RENDER = \{ wind: (\d+)/
    )
    assert.ok(role, '官网角色卡 RENDER 没找到')
    assert.equal(Number(role[1]), 120, '官网角色卡 wind 改了，客户端要同步')
    assert.match(js, /vec2\s+disp\s*=\s*vec2\(wave\*0\.000105/, '官网位移系数也要同口径')
    assert.match(js, /var RENDER = \{ wind: 120,[^}]*light: 0 \}/, '官网角色卡 light 口径')
  }
})

test('卡面视觉：主题色灯光、data-live 接管、reduced-motion 收掉画布', () => {
  assert.match(crewCss, /aspect-ratio: var\(--crew-ar/)
  assert.match(crewCss, /perspective: 1200px/)
  assert.match(crewCss, /will-change: transform/, '视差只改内层 .crew-shift')
  assert.match(crewCss, /rgba\(var\(--crew-tone-rgb/, '卡底灯光按角色色铺开')
  assert.match(crewCss, /\.crew-card\[data-live='1'\] \.crew-portrait img/)
  assert.match(crewCss, /\.crew-card\[data-live='1'\] \.crew-gl/)
  assert.match(
    crewCss,
    /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.crew-gl,[\s\S]*?\.crew-dust \{[\s\S]*?display: none/
  )
})

test('打包态纹理：六份内联 data URL 与显示立绘逐张同源，顺序一致', () => {
  // 六个 ?inline 必须是编译期字面量；拼模板字符串 Vite 会跳过编码，file:// 下又白掉
  const inlines = [
    ...texturesTs.matchAll(/^import (\w+) from '\.\.\/assets\/roles\/(\w+)\.webp\?inline'$/gm)
  ]
  assert.equal(inlines.length, 6, '少一张内联副本，那张卡打包后就没有发丝流动')
  assert.deepEqual(
    inlines.map((m) => m[1]),
    inlines.map((m) => m[2]),
    '导入名要和文件名一致，别把角色贴错纹理'
  )
  const portraits = [
    ...dataTs.matchAll(/new URL\('\.\.\/assets\/roles\/([a-z]+)\.webp', import\.meta\.url\)/g)
  ].map((m) => m[1])
  assert.deepEqual(
    inlines.map((m) => m[2]),
    portraits,
    '内联副本必须逐张对应显示用的立绘，且顺序一致（同一张图的两份编码）'
  )
  assert.match(texturesTs, /export const CREW_TEXTURES: Record<CrewRoleId, string>/)
  assert.match(texturesTs, /\[CHIEF_ROLE_ID\]: supervisor/, '总编 id 与立绘文件名不同，走单源常量')
  // 只查真正的 import 语句；注释里解释「显示走 new URL」是允许的
  const fileUrlImports = [...texturesTs.matchAll(/^import .*(?:import\.meta\.url|new URL\()/gm)]
  assert.equal(fileUrlImports.length, 0, '纹理模块不许回头引文件 URL')
  assert.match(texturesTs, /\?inline/, '没有 ?inline 就只是把 webp 当独立文件输出')
})

test('数据层保持零资源 import：node --test 能直接 import，内联模块只挂在 renderer 侧', () => {
  // 只看真正的 import 语句：注释里说明「纹理副本在哪个模块」是允许的
  const badImports = [...dataTs.matchAll(/^import .*(?:\?inline|crew-textures|\.webp)/gm)]
  assert.equal(badImports.length, 0, '把资源 import 写进数据层会让整组 node:test 解析失败')
  assert.match(cardsTsx, /import \{ CREW_MASKS, CREW_TEXTURES \} from '\.\/crew-textures'/)
  assert.match(
    cardsTsx,
    /attachCrewLive\(\s*el,\s*index,\s*CREW_TEXTURES\[card\.id\],\s*CREW_MASKS\[card\.id\]\s*\)/,
    '蒙版要跟立绘一起传进去，缺一张也只是退回程序化近似'
  )
})

test('纹理上传只吃 data URL，绝不拿 DOM 里 file:// 的 <img> 当纹理', () => {
  assert.match(liveTs, /attachCrewLive\([\s\S]{0,240}textureUrl: string/)
  assert.match(liveTs, /const tex = new Image\(\)/)
  assert.match(liveTs, /tex\.src = textureUrl/)
  assert.match(liveTs, /createHairGL\(glEl, tex, maskUrl\)/)
  assert.match(liveTs, /tex\.onerror/, 'data: 解码失败要放行重试、静态图照常')
  assert.doesNotMatch(liveTs, /createHairGL\(glEl, img/, 'DOM 图是 file://，当纹理会被跨源策略拦')
  assert.match(liveTs, /texImage2D\([\s\S]{0,240}catch/, '无 WebGL / shader 失败仍静默降级')
  assert.match(liveTs, /naturalWidth \|\| source\.width/, 'uPx 采样步进要用原图像素')
  assert.match(
    liveTs,
    /if \(running && !exiting\) card\.dataset\.live = '1'/,
    'data URL 解码是异步的，鼠标已移开就别把退出态又点亮'
  )
})

test('逐图头发蒙版：内联进包、缺一张退回程序化，不白屏', () => {
  // 蒙版是后补的（tools/hair-mask-editor.html 画一张才有一张），所以走 glob 收已存在的文件；
  // 写死六条 import 会在文件还没画出来时直接构建失败
  assert.match(
    texturesTs,
    /import\.meta\.glob\('\.\.\/assets\/roles\/\*-hair\.webp'/,
    '蒙版要按文件名模式收集，不能逐条写死 import'
  )
  assert.match(texturesTs, /query: '\?inline'/, '蒙版同样要内联成 data URL，file:// 下才当得了纹理')
  assert.match(
    texturesTs,
    /export const CREW_MASKS: Partial<Record<CrewRoleId, string>>/,
    '允许缺项'
  )
  // 着色器：有蒙版就用蒙版 alpha，没有就 mix 回程序化近似
  assert.match(liveTs, /uniform sampler2D uMask;/)
  assert.match(liveTs, /uniform float uMaskOn;/)
  assert.match(liveTs, /float procedural = clamp\(/)
  assert.match(liveTs, /mix\(procedural, texture2D\(uMask,vUv\)\.a, uMaskOn\)/)
  // 蒙版纹理先塞 1x1 全透明，解码完成才把 uMaskOn 置 1
  assert.match(liveTs, /let maskOn = 0/)
  assert.match(liveTs, /maskImg\.onload[\s\S]{0,240}maskOn = 1/)
  assert.match(liveTs, /uniform1f\(U\.maskOn, maskOn\)/)
})

test('遮罩分工：静态 img 不叠 mask，活性层必须带官网同款底部渐隐', () => {
  // 在 img 上叠 mask-image 会把 filter 的 drop-shadow 一起裁在元素盒子里：
  // 放大破框时下摆出现水平切边、左栏出现被竖直切平的矩形暗斑（用户明确否掉）。
  // 但活性层（gl/dust）接管后静态图的阴影已随 opacity 退场，必须像官网一样
  // 叠底部渐隐，否则立绘源图的硬切底缘在选中态灯光下露馅（用户明确要求）。
  // 同理，活性层自己也不能带 drop-shadow：mask 会把它裁进渐隐区切出硬边——
  // 立体阴影必须统一上移到父层 .crew-shift，CSS 先算完子层 mask 再套该层
  // filter，阴影基于渐隐后的 alpha 轮廓生成，永远不会被裁（用户复现后定稿）。
  // 注释里会解释遮罩分工，先剥掉注释只看真正的声明
  const strip = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, '')
  const imgRule = strip(crewCss.match(/\.crew-portrait img \{([\s\S]*?)\}/)?.[1] ?? '')
  // `.crew-gl,.crew-dust` 有两条规则（共享布局 + 活性层），要取带 opacity:0 的那条
  const layersRule =
    [...crewCss.matchAll(/\.crew-gl,\s*\.crew-dust \{([\s\S]*?)\}/g)]
      .map((m) => strip(m[1]))
      .find((r) => /opacity: 0/.test(r)) ?? ''
  const shiftRule = strip(crewCss.match(/\.crew-shift \{([\s\S]*?)\}/)?.[1] ?? '')
  const glRule = strip(crewCss.match(/\.crew-gl \{([\s\S]*?)\}/)?.[1] ?? '')
  assert.ok(imgRule && layersRule && shiftRule, '找不到立绘/画布/位移层规则')
  assert.doesNotMatch(imgRule, /mask-image/, '静态立绘不许叠 mask')
  // 官网 .role-gl/.role-dust 同款曲线：50% 实、70% 转折、88% 全透明
  const fade =
    /mask-image: linear-gradient\(\s*to bottom,\s*#000 50%,\s*rgba\(0, 0, 0, 0\.6\) 70%,\s*transparent 88%\)/
  assert.match(layersRule, fade, '活性层要有官网同款底部渐隐')
  // 阴影只在 .crew-shift 一层：这一层不带 mask，drop-shadow 永远画得完整
  assert.match(shiftRule, /drop-shadow\(0 22px 34px/, '立体阴影统一由 .crew-shift 出')
  assert.doesNotMatch(imgRule, /drop-shadow/, '静态 img 不许自带阴影（会被 shift 层双重叠加）')
  assert.ok(!glRule || !/drop-shadow/.test(glRule), 'WebGL 层不许自带阴影（mask 会把它裁成硬边）')

  const beforeRule = crewCss.match(/\.crew-card::before \{([\s\S]*?)\}/)?.[1] ?? ''
  assert.match(beforeRule, /background: linear-gradient\(\s*to top/, '底部压暗由 ::before 承担')
  assert.match(beforeRule, /mask-image: linear-gradient\(\s*to right/, '左右羽化，别在卡边切出竖线')
  assert.match(beforeRule, /#000 10px/, '羽化宽度固定 10px，不随卡宽漂移')
  // 全文件只允许两处 mask：::before 的横向羽化一对 + 活性层的底部渐隐一对
  const maskCount = [...crewCss.matchAll(/^\s*(?:-webkit-)?mask-image:/gm)].length
  assert.equal(maskCount, 4, 'mask 只允许出现在 ::before 与活性层上')
})

test('CSP 放行 data: 图片，否则内联纹理会在 <img> 这一层被拦下', () => {
  const csp = rendererHtml.match(
    /http-equiv="Content-Security-Policy"[\s\S]{0,160}?content="([^"]+)"/
  )?.[1]
  assert.ok(csp, 'renderer 的 CSP meta 不见了')
  const imgSrc = csp.match(/img-src\s+([^;]+)/)?.[1]
  assert.ok(imgSrc, 'CSP 缺 img-src 指令')
  assert.match(imgSrc, /(^|\s)data:(\s|$)/, '内联纹理靠 data: 加载，收紧 CSP 会静默失效')
})
