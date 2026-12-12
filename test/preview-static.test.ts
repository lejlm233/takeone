/**
 * P1-F 预览静态托管：只发技能工程里的网页与媒体，`index.html?host=takeone` 要带预览桥。
 * 这里同时钉住三件事：注入位置、后缀白名单、路径围栏（穿越一律拒）。
 */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LoopbackApi } from '../src/main/http.ts'
import { registerBuildRoutes } from '../src/main/skills/build-routes.ts'
import type { StudioService } from '../src/main/skills/project.ts'
import { idleBuildStatus } from '../src/shared/skill-protocol.ts'
import { injectPreviewBridge, PREVIEW_BRIDGE_SCRIPT } from '../src/main/skills/preview-bridge.ts'

test('injectPreviewBridge：插在 </body> 前；没有 body 就追加', () => {
  const html = '<html><body><canvas></canvas></body></html>'
  const out = injectPreviewBridge(html)
  assert.ok(out.includes(PREVIEW_BRIDGE_SCRIPT))
  assert.ok(out.indexOf('<script>') < out.lastIndexOf('</body>'), '脚本要在 body 内')
  assert.ok(out.startsWith('<html><body><canvas></canvas>'))
  const noBody = '<canvas></canvas>'
  assert.ok(injectPreviewBridge(noBody).startsWith(noBody), '没有 body 就原样接在后面')
  assert.match(PREVIEW_BRIDGE_SCRIPT, /__takeoneBridge/, '桥要有防重入标记')
  assert.ok(
    !PREVIEW_BRIDGE_SCRIPT.includes('</script'),
    '脚本里不能出现 </script：会提前闭合注入的标签'
  )
  // 注入的是字符串，语法错只会在用户的窗口里炸；这里先让 JS 引擎过一遍
  assert.doesNotThrow(() => new Function(PREVIEW_BRIDGE_SCRIPT), '桥脚本必须能解析')
})

test('监视器：ready 不是永久在线；桥静默要自动重连，重载入口不能被错误文案挡住', () => {
  const src = readFileSync(
    fileURLToPath(new URL('../src/renderer/src/editor/Monitor.tsx', import.meta.url)),
    'utf8'
  )
  // 前提：非 bare 桥播放中推 time、暂停时每秒补 heartbeat，父窗口才敢用「静默」判失联
  assert.match(PREVIEW_BRIDGE_SCRIPT, /if \(bare \|\| !api\) return;/, '桥要持续回报播放头')
  assert.match(
    PREVIEW_BRIDGE_SCRIPT,
    /type: 'heartbeat'/,
    '暂停时播放头不动，没有心跳就会被误判断线、把好端端的预览页重载掉'
  )
  assert.match(src, /BRIDGE_SILENT_MS/, '要有静默阈值，不能只信一次 ready')
  assert.match(src, /lastBridgeAt\.current = performance\.now\(\)/, '每条回报都要刷新存活时刻')
  assert.match(src, /if \(bridgeBare\.current\) return/, 'bare 兜底暂停时不推 time，不能误判断线')
  assert.match(src, /setReloadSeq\(\(n\) => n \+ 1\)/, '断线要换 src 重跑整页')
  assert.ok(
    !src.includes('previewSlow && !previewErr'),
    '有错误文案时也必须留着「重新载入预览」按钮：旧版把唯一自救入口挡没了'
  )
  assert.ok(
    !src.includes('多半是画面源码报了错'),
    '不许再写一个猜出来的误导原因，原因只能来自桥或看门狗'
  )
})

test('预览播放：音频被浏览器拦截时只降级为静音，不许把画面锁死', () => {
  const starter = fileURLToPath(
    new URL('../resources/motion-showreel/assets/starter/preview.js', import.meta.url)
  )
  const src = readFileSync(starter, 'utf8')
  const monitor = readFileSync(
    fileURLToPath(new URL('../src/renderer/src/editor/Monitor.tsx', import.meta.url)),
    'utf8'
  )
  const play = src.slice(src.indexOf('var audioStall'), src.indexOf('async function step('))
  assert.ok(play.length > 100, '要能切出音频时钟与 play() 的实现')
  assert.match(play, /audio\?\.pause\(\); audio = null/, 'audio.play() 被拒要丢掉音频主时钟')
  assert.ok(!play.includes('fail(e)'), '播放被拒不是致命错误：error 一置上 play() 就永久 return')
  const playBody = src.slice(
    src.indexOf('async function play()'),
    src.indexOf('async function step(')
  )
  assert.ok(
    playBody.indexOf('requestAnimationFrame(tick)') > playBody.indexOf('void startAudioClock()'),
    '画面时钟必须在音频降级路径之外照常启动，不能被慢启动的 audio.play() 拖住'
  )
  assert.match(playBody, /void startAudioClock\(\);/, '音频启动不 await，画面时钟立即走')
  assert.ok(
    !/addEventListener\('error', \(\) => fail\(/.test(src),
    '音频加载出错也不能 fail() 把画面一起锁死'
  )
  assert.match(
    monitor,
    /allow="autoplay"/,
    'iframe 要授予自动播放权限：跨文档 postMessage 带不过用户手势'
  )
})

test('预览播放：迟到音频 / 时钟停住 / 桥升级 / 页面重载都不能把播放吞掉', () => {
  const starter = fileURLToPath(
    new URL('../resources/motion-showreel/assets/starter/preview.js', import.meta.url)
  )
  const src = readFileSync(starter, 'utf8')
  const monitor = readFileSync(
    fileURLToPath(new URL('../src/renderer/src/editor/Monitor.tsx', import.meta.url)),
    'utf8'
  )
  // ready 不等音频，迟到挂上来的那一路最容易留一个 paused 的 <audio> 当主时钟
  assert.match(
    src,
    /if \(playing\) void startAudioClock\(\)/,
    '迟到音频必须和 play() 共用静音降级入口'
  )
  assert.match(src, /audioStall > 12/, '音频时钟停住要自动降级为画面时钟，不能画面冻住')
  assert.match(src, /originTime = time; originNow = now/, '切回画面时钟不能把播放头拽回起点')
  // 主进程注入的桥：存量工程不用重 scaffold 也要能自愈
  assert.match(PREVIEW_BRIDGE_SCRIPT, /attach\(a, wasPlaying\)/, 'bare 升级要把播放态带过去')
  assert.match(PREVIEW_BRIDGE_SCRIPT, /keepPlaying && typeof a\.play/, '升级后要续播')
  assert.match(PREVIEW_BRIDGE_SCRIPT, /Date\.now\(\) - stallSince > 1200/, '播放头卡住要有看门狗')
  // 父窗口的播放意图：重载后自动续播，用户按过暂停就不补
  assert.match(monitor, /const wantPlay = useRef\(false\)/, '意图真源要在父窗口')
  assert.match(monitor, /if \(wantPlay\.current\) post\(\{ cmd: 'play' \}\)/, 'ready 后要补播')
  assert.ok(
    monitor.indexOf("if (wantPlay.current) post({ cmd: 'play' })") >
      monitor.indexOf("if (d.type === 'ready')"),
    '补播只能发生在 ready 分支里，不能每条 time 帧都重发'
  )
  assert.doesNotThrow(() => new Function(PREVIEW_BRIDGE_SCRIPT), '桥脚本必须能解析')
})

test('预览就绪不等音频：画完首帧就 ready，音频后台挂载（卡重载的根因修复）', () => {
  const starter = fileURLToPath(
    new URL('../resources/motion-showreel/assets/starter/preview.js', import.meta.url)
  )
  const src = readFileSync(starter, 'utf8')
  const readyAt = src.indexOf("dispatchEvent(new CustomEvent('showreel-preview-ready'")
  const probeAt = src.indexOf('audioInfo = await findAudio')
  assert.ok(readyAt > 0 && probeAt > 0, '要能定位 ready 发出与音频探测')
  assert.ok(
    readyAt < probeAt,
    'ready 必须在音频探测之前发出：否则 396 秒音频 metadata 卡住会让监视器停在「重新载入预览」'
  )
  const drawAt = src.lastIndexOf('await draw(time)')
  assert.ok(drawAt > 0 && drawAt < readyAt, 'ready 之前要画好首帧，不能先报就绪再画')
  // 音频挂上后要能无缝接管主时钟；挂不上静音降级但画面照常
  assert.match(src, /audioInfo = await findAudio\(query\.get\('audio'\)\)\.catch\(\(\) => null\)/)
  assert.match(src, /if \(!audio\) startAudioProbe\(\)/, '音频没挂上要后台每 3s 重探')
  // 重探必须可重入：音频丢过一次还能自己找回来（重建重写 music.wav 的实战修复）
  const probeBody = src.slice(
    src.indexOf('function startAudioProbe()'),
    src.indexOf('if (!audio) startAudioProbe()')
  )
  assert.ok(probeBody.length > 100, '要能切出 startAudioProbe() 的实现')
  assert.match(
    probeBody,
    /if \(audioRetry \|\| destroyed \|\| audio\) return/,
    '重探要防重入，不能叠出多个定时器'
  )
  assert.match(
    probeBody,
    /catch \{ startAudioProbe\(\); \}/,
    'metadata 偶发失败要重启探测，不能断在半路'
  )
  assert.match(
    src,
    /音频不可用[\s\S]{0,120}startAudioProbe\(\)/,
    '音频元素报错（文件被重建重写）要重探，否则静音到重启为止'
  )
  assert.match(src, /音频时钟停住[\s\S]{0,120}startAudioProbe\(\)/, '看门狗丢掉音频时钟也要重探')
  // autoplay 策略拒绝是唯一不重探的出口：文件是好的，重探只会死循环
  const blocked = src.indexOf('浏览器拦截了音频自动播放')
  assert.ok(blocked > 0, '要能定位策略拒绝分支')
  assert.ok(
    src.slice(blocked, blocked + 300).indexOf('startAudioProbe') === -1,
    '策略拒绝分支不许重探：挂上-被拒-再挂上会变成 3s 死循环'
  )
})

test('导演视图：AI 拿到的当前帧必须是纯成片画面，且不往 DOM 加画布', () => {
  assert.match(
    PREVIEW_BRIDGE_SCRIPT,
    /__takeoneCleanCanvas/,
    '桥要优先取纯画面离屏画布，否则抓帧会把编辑器 UI 当成画面'
  )
  const starter = fileURLToPath(
    new URL('../resources/motion-showreel/assets/starter/preview.js', import.meta.url)
  )
  const src = readFileSync(starter, 'utf8')
  assert.match(src, /window\.__takeoneCleanCanvas = clean/, '模板要把纯帧指针交给桥')
  assert.match(src, /cg\.drawImage\(c, 0, 0\)/, '辅助层绘制前要先把主画布复制进离屏画布')
  assert.ok(
    src.indexOf('cg.drawImage(c, 0, 0)') < src.indexOf("const g = c.getContext('2d'), lw"),
    '存档必须发生在画虚线框 / 角标之前，否则存的还是带 UI 的画面'
  )
  assert.ok(
    !src.includes('appendChild(overlay)') && !src.includes('data-takeone-overlay'),
    '不许再往 body 挂 fixed overlay canvas：真机上出现过黑屏（2026-11-12）'
  )
  // 注入的是字符串，语法错只会在用户的窗口里炸；这里先让 JS 引擎过一遍模板
  assert.doesNotThrow(() => new Function(src.replace(/^export /gm, '')), '模板必须能解析')
})

test('监视器默认落在预览：先确认画面，出片是之后的事', () => {
  const monitor = readFileSync(
    fileURLToPath(new URL('../src/renderer/src/editor/Monitor.tsx', import.meta.url)),
    'utf8'
  )
  assert.match(
    monitor,
    /useState<'preview' \| 'video' \| 'cover'>\('preview'\)/,
    '默认页签必须是预览，不能一进工程就停在成片'
  )
  assert.ok(!monitor.includes('pickedVideo'), '不许再按「上次切过成片」决定新工程的默认页签')
  assert.match(
    monitor,
    /\{isPreview && !previewReady && \(/,
    '预览还没就绪时重载入口要一直可见，不能只在慢加载时才出现'
  )
  assert.ok(
    !/<iframe\s+key=\{reloadSeq\}/.test(monitor),
    '别用 key 重建预览 iframe：重建会让桥发给旧 window，ready 永远收不到'
  )
})

test('预览必须音画双全：桥认 api.audio，音量按钮才不会是死的', () => {
  const bridge = PREVIEW_BRIDGE_SCRIPT
  assert.match(bridge, /api\.audio/, '桥要把音量/静音写进 api.audio，否则预览静音且按钮无效')
  assert.match(bridge, /api\.audio\.volume\s*=/, '音量要落到真实 <audio> 元素')
  assert.match(bridge, /api\.audio\.muted\s*=/, '静音要落到真实 <audio> 元素')
})

let userData = ''
let base = ''
const api = new LoopbackApi()

before(async () => {
  userData = mkdtempSync(join(tmpdir(), 'takeone-preview-'))
  const studioDir = join(userData, 'studio')
  mkdirSync(join(studioDir, 'audio'), { recursive: true })
  writeFileSync(
    join(studioDir, 'index.html'),
    '<!doctype html><html><body><canvas id="c"></canvas></body></html>',
    'utf8'
  )
  writeFileSync(join(studioDir, 'motion.js'), 'export const x = 1\n', 'utf8')
  writeFileSync(join(studioDir, 'build.sh'), '#!/bin/sh\n', 'utf8')
  // 中文文件名：浏览器发的是百分号编码路径，路由必须先解码再查盘（成片渲染走技能
  // 自己的静态服务会解码，只有工作台监视器走这条路由，漏解码就「成片有、预览无」）。
  mkdirSync(join(userData, 'media'), { recursive: true })
  writeFileSync(join(userData, 'media', '哭穷的表情包.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]))
  writeFileSync(join(userData, 'secret.txt'), '不该被读到', 'utf8')
  const stub = {
    status: () => ({
      skill: { ready: true },
      projectDir: userData,
      studioDir,
      scaffolded: true,
      studio: null,
      deliverable: null,
      build: idleBuildStatus()
    }),
    deliverableFile: () => null
  } as unknown as StudioService
  registerBuildRoutes(api, { studio: stub })
  base = `http://127.0.0.1:${await api.listen()}`
})

after(() => {
  api.close()
  if (userData) rmSync(userData, { recursive: true, force: true })
})

test('集成：预览只发网页与媒体，带 host 才注入桥，穿越与脚本一律拒', async () => {
  const html = await fetch(`${base}/studio/preview/index.html?host=takeone&preview=1`)
  assert.equal(html.status, 200)
  assert.match(html.headers.get('content-type') ?? '', /text\/html/)
  assert.equal(html.headers.get('cache-control'), 'no-store, must-revalidate')
  assert.ok((await html.text()).includes('__takeoneBridge'), '父窗口要能 seek，就得有桥')

  const plain = await fetch(`${base}/studio/preview/index.html`)
  assert.equal(plain.status, 200)
  assert.ok(!(await plain.text()).includes('__takeoneBridge'), '不带 host 原样发，方便人直接看')

  const js = await fetch(`${base}/studio/preview/motion.js`)
  assert.equal(js.status, 200)
  assert.match(js.headers.get('content-type') ?? '', /javascript/)

  const head = await fetch(`${base}/studio/preview/index.html`, { method: 'HEAD' })
  assert.equal(head.status, 200)
  assert.equal(await head.text(), '')

  for (const [path, status] of [
    ['build.sh', 404],
    ['../secret.txt', 404],
    ['/etc/passwd', 404],
    ['audio/missing.wav', 404]
  ] as Array<[string, number]>) {
    const r = await fetch(`${base}/studio/preview/${path}`)
    assert.equal(r.status, status, `path=${path} 应回 ${status}`)
  }
})

test('集成：中文文件名素材要能加载——工作台预览走编码后的 URL，路由必须先解码', async () => {
  // /studio/media/哭穷的表情包.jpg 浏览器实际发 %E5%93%AD…，不解码就是 404：
  // 成片里有这张表情包，工作台监视器里却没有，用户以为素材没加上。
  const encoded = encodeURIComponent('哭穷的表情包.jpg')
  const r = await fetch(`${base}/studio/media/${encoded}`)
  assert.equal(r.status, 200)
  assert.match(r.headers.get('content-type') ?? '', /image\/jpeg/)
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), Buffer.from([0xff, 0xd8, 0xff, 0xd9]))
  const head = await fetch(`${base}/studio/media/${encoded}`, { method: 'HEAD' })
  assert.equal(head.status, 200)
  // 坏编码不能变成 500；解码后的路径仍要过围栏
  const bad = await fetch(`${base}/studio/media/%E0%A4%A`)
  assert.equal(bad.status, 404)
})

test('集成：音频要回 206 Range——preview.js 拿 <audio> 当主时钟，不可 seek 音频会把播放头拽回 0', async () => {
  writeFileSync(join(userData, 'studio', 'audio', 'music.wav'), Buffer.alloc(1024, 7))
  const full = await fetch(`${base}/studio/preview/audio/music.wav`)
  assert.equal(full.status, 200)
  assert.equal(full.headers.get('accept-ranges'), 'bytes', '全量响应也要声明可分段')

  const part = await fetch(`${base}/studio/preview/audio/music.wav`, {
    headers: { range: 'bytes=100-199' }
  })
  assert.equal(part.status, 206)
  assert.equal(part.headers.get('content-range'), 'bytes 100-199/1024')
  assert.equal(Number(part.headers.get('content-length')), 100)
  const buf = Buffer.from(await part.arrayBuffer())
  assert.equal(buf.length, 100)
  assert.equal(buf[0], 7, '切片内容要从指定偏移开始')

  const openEnded = await fetch(`${base}/studio/preview/audio/music.wav`, {
    headers: { range: 'bytes=1000-' }
  })
  assert.equal(openEnded.status, 206)
  assert.equal(openEnded.headers.get('content-range'), 'bytes 1000-1023/1024')

  const bad = await fetch(`${base}/studio/preview/audio/music.wav`, {
    headers: { range: 'bytes=99999-' }
  })
  assert.equal(bad.status, 416, '起点越过文件就 416，别假装 200')
})

test('集成：老工程缺 kit.js 时，预览托管第一次来就回填；只认主链与章工程两种位置', async () => {
  const calls: Array<[string, string]> = []
  const seeded = join(userData, 'studio-seeded')
  mkdirSync(seeded, { recursive: true })
  const stub = {
    status: () => ({
      skill: { ready: true },
      projectDir: userData,
      studioDir: seeded,
      scaffolded: true,
      studio: null,
      deliverable: null,
      build: idleBuildStatus()
    }),
    deliverableFile: () => null,
    // 只记录「谁让补到哪」并照最小语义补一份；补库本身的纪律在 studio-files.test.ts 验
    seedKit: (dir: string, target: string) => {
      calls.push([dir, target])
      writeFileSync(join(target, 'kit.js'), 'export const SEEDED = 1\n', 'utf8')
      return true
    }
  } as unknown as StudioService
  const api2 = new LoopbackApi()
  registerBuildRoutes(api2, { studio: stub })
  const b = `http://127.0.0.1:${await api2.listen()}`
  try {
    const js = await fetch(`${b}/studio/preview/kit.js`)
    assert.equal(js.status, 200, '画面从 ./kit.js 取技法，缺了整页模块都加载不了')
    assert.equal(await js.text(), 'export const SEEDED = 1\n')
    assert.deepEqual(calls, [[userData, seeded]], '补到当前工程的技能工程根，不猜别的目录')
    assert.equal((await fetch(`${b}/studio/preview/kit.js`)).status, 200)
    assert.equal(calls.length, 1, '已存在就不再调：幂等')

    // 章工程：目标落在章目录；真 seedKit 判「这一章还没 scaffold」会拒，这里 stub 补不上 → 照旧 404
    const chapter = await fetch(`${b}/studio/preview/long/chapters/ch1/kit.js`)
    assert.equal(chapter.status, 404)
    assert.deepEqual(calls[1], [userData, join(seeded, 'long', 'chapters', 'ch1')])

    // 别的位置不认：这不是把 starter 变成万能兜底（`..` 段会被 URL 规范化吃掉，到不了这里）
    for (const path of ['audio/kit.js', 'kit.js/kit.js', 'fonts/kit.js']) {
      const r = await fetch(`${b}/studio/preview/${path}`)
      assert.equal(r.status, 404, `path=${path} 不该回填也不该 200`)
    }
    assert.equal(calls.length, 2)
  } finally {
    api2.close()
  }
})
