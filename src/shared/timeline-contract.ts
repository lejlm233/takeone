/**
 * 时间轴形状契约（2026-11-15）。
 *
 * 为什么要有这个文件：`studio/timeline.js` 由 AI 写、由界面**静态只读解析**
 * （`shared/studio-outline.ts`，正则与字符串切分，不 import 不执行）。解析器只认一套字面量形状，
 * 而 AI 会按自己的理解换写法（at/dur、CUTS.map、展开、变量引用、嵌套对象）：源码能落盘，
 * 轨道却是空的，一直到出片前的 preflight 才暴露——那时整条片子已经白做。
 *
 * 所以把「解析器实际支持什么」写成一份契约，三处共用**同一份文字**，不许各自复述：
 *   1. 绑工程系统提示（`main/agent/service.ts` 的 defaultSystemPrompt）
 *   2. `write_studio_file` 的拒写理由（`main/skills/project.ts` 落盘前调 timelineSourceProblem）
 *   3. preflight 的失败文案（`main/skills/preflight.ts`）
 * 并在 `test/timeline-contract.test.ts` 里把契约样例与每一条禁令喂回解析器：
 * 契约说能写的必须解析得出来，契约说会掉条目的必须真掉——两边一分家，测试立刻红。
 *
 * 节点：node-free（主进程 / renderer / node:test 直吃），只读文本。
 */
import { hasStyleSetDeclaration, parseTimelineSource } from './studio-outline.ts'

/** 给人和 AI 看的那份契约。改这里等于改三处口径，别再在提示词里另写一段。 */
export const TIMELINE_CONTRACT_TEXT = [
  'timeline.js 的形状是硬契约：界面按它静态解析（不执行你的代码），写偏了轨道就是空的。',
  '1. 分镜：export const SHOTS = [ { id: "hook", t0: 0, t1: 2.5 }, ... ];',
  '   只能写字面量数组：不许 .map / .filter / 展开 / 引用别的变量；字段就是 id / t0 / t1，',
  '   不要写成 start-end、at-dur。分镜对象可以带额外字段（kind / asset / focus 等），但值要扁平，别再嵌对象。',
  '2. 时间只认四种写法：数字秒（0、2.5）、b(4) 拍号、bar(2) 小节号、最后一镜的 t1: DUR。',
  '   算不出来的表达式（如 b(4.5) + i * BEAT）会被跳过，那条镜头等于没写。',
  '3. 音效：export const CUES = [ { t: 2, sfx: "pop" }, ... ]; 同样逐条字面量。',
  '   用 .map 批量造拍点音效，混音照做，轨道上一条也看不见。',
  '4. 总时长：export const DUR = 8;（或 DUR = b(16)），也可在文件头写一行注释「全片 8.000s」。',
  '5. 旁白：export const NARRATION = [ { id, start, end, text } ];（段可以写 start + dur，数组名 VO 也认）',
  '   text 必须是真实台词：不许 TBD / TODO / 待补 之类占位符。声音走音频、字幕走镜头表都不读它，',
  '   但时间轴的旁白卡片直接显示 text——占位符会原样显示在用户眼前。',
  '6. BPM / FPS / HOLDS / DROPS / ACK_WARNS 可留空数组；配乐与真实音效仍由 score.mjs 出。',
  '7. 风格锁：export const STYLE_LOCK = { slug, palette: [...], type: [...], subtitle, moves: [...], signature, transitions: [...] };',
  '   slug 用选定风格目录名；palette 至少 3 个色值；moves 至少 4 种、signature 必须在这 4 种里；',
  '   每个分镜再带 move / composition 两个扁平字符串字段（move 只能取 moves 里的值）。',
  '   没有 STYLE_LOCK 的片子出片前体检会判 fail：默认卡片 + 弹入 + fade 就是这么回来的。',
  '8. 混用（可选）：需要按镜头换画面语法时才写',
  '   export const STYLE_SET = { scene: { slug, palette: [...], type: [...], subtitle, moves: [...], signature, transitions: [...] } };',
  '   key 就是分镜的 style 值：{ id, t0, t1, move, composition, style: "scene" }；不写 style 的镜头归主风格。',
  '   最多 3 种、每种至少 2 镜；镜头 move 只能取它自己那套的 moves；混用风格之间至少共享一个色值或一种字体。'
].join('\n')

/**
 * 一句话版：给「位置很窄」的地方用（preflight 的检查行、单行提示）。
 * 与全文同源——改口径先改上面那段，这里只许跟着收短，别另写一套。
 */
export const TIMELINE_SHAPE_HINT =
  '分镜与音效必须逐条字面量：SHOTS 写 { id, t0, t1 }、CUES 写 { t, sfx }，时间只认数字秒 / b(n) / bar(n) / t1: DUR（.map、展开、变量引用都读不到）'

/**
 * 契约的完整可编译样例：AI 照着抄就能过解析，测试拿它当「契约没写错」的锚。
 * 三镜、六条音效（chime 提示 / whoosh 转场 / tick 节奏 / thud 落点 / swoosh 轻移）、
 * 两句旁白、总长 8 秒（BPM 120，16 拍）。
 */
export const TIMELINE_CONTRACT_SAMPLE = `export const BPM = 120;
export const BEAT = 60 / BPM;
export const BAR = BEAT * 4;
export const b = (n) => n * BEAT;

export const DUR = b(16);

export const STYLE_LOCK = {
  slug: 'starter',
  palette: ['#ECE8E1', '#121212', '#FF4A1C'],
  type: ['Archivo Black', 'Arial Black'],
  subtitle: 'bottom-center, 32px, paper on ink',
  moves: ['push', 'wipe', 'spring-type', 'loop'],
  signature: 'wipe',
  transitions: ['cut', 'flash-invert'],
};

export const SHOTS = [
  { id: 'hook', t0: b(0), t1: b(4), move: 'spring-type', composition: 'centered' },
  { id: 'word', t0: b(4), t1: b(11), move: 'wipe', composition: 'center-band' },
  { id: 'resolve', t0: b(11), t1: DUR, move: 'loop', composition: 'centered' },
];

export const CUES = [
  { t: b(0.5), sfx: 'chime' },
  { t: b(4), sfx: 'whoosh' },
  { t: b(4.5), sfx: 'tick' },
  { t: b(5), sfx: 'tick' },
  { t: b(11), sfx: 'thud' },
  { t: b(13), sfx: 'swoosh' },
];

export const NARRATION = [
  { id: 'v1', start: 0, end: 2, text: '第一句' },
  { id: 'v2', start: b(4), end: b(11), text: '第二句' },
];

export const HOLDS = [];
export const DROPS = [];
export const ACK_WARNS = [];
`

/** 取 `export const NAME` 之后、下一个 `export const` 之前的那一段（与解析器同口径） */
function blockOf(text: string, name: string): string {
  const m = new RegExp(`export\\s+const\\s+${name}\\b`).exec(text)
  if (!m) return ''
  const rest = text.slice(m.index + m[0].length)
  const next = rest.search(/export\s+const\s+/)
  return next >= 0 ? rest.slice(0, next) : rest
}

/** 拒绝时统一带上契约全文：AI 当轮就能照着重写，不用再问一遍「该怎么写」 */
function refused(reason: string): string {
  return `timeline.js 写不进去：${reason}\n\n${TIMELINE_CONTRACT_TEXT}`
}

/**
 * 落盘前的时间轴形状检查：返回 null = 能读；返回字符串 = 拒写理由（已含契约）。
 *
 * 只审 `timeline.js`（含长片章节里的同名文件），别的源码不看——index.html / motion.js 是自由代码。
 * 三条红线，都是「轨道会空掉」的直接成因：
 *   1. 没有 `export const SHOTS`：界面靠它画时间轴，缺了整条轨道是空的；
 *   2. SHOTS 里有 t0 的镜头比能解析出来的多：换个写法就掉条目（弱于事实，比全空更危险）；
 *   3. CUES 声明的 sfx 条目比解析出来的多：混音按全量执行，轨上只显示一部分。
 */
export function timelineSourceProblem(rel: string, text: string): string | null {
  const base = rel.replace(/\\/g, '/').split('/').pop()?.toLowerCase() ?? ''
  if (base !== 'timeline.js') return null

  const shotsBlock = blockOf(text, 'SHOTS')
  if (!shotsBlock) {
    return refused(
      '没有 export const SHOTS = [ ... ]。分镜表是时间轴唯一的事实源，缺了它用户的轨道就是空的。'
    )
  }

  const outline = parseTimelineSource(text)
  const parsedShots = outline.shots.length
  const declaredShots = (shotsBlock.match(/\bt0["']?\s*:/g) ?? []).length
  const otherTimeKeys = /\b(?:start|end|at|dur|from|to)\s*:/.test(shotsBlock)
  const batched =
    /\.(?:map|flatMap|filter|concat|reduce)\s*\(|\{\s*\.\.\.|\.\.\.\s*[A-Za-z_$]/.test(shotsBlock)

  if (parsedShots === 0) {
    if (batched)
      return refused(
        'SHOTS 里有 .map / 展开 / 变量引用：解析器只读字面量数组，这样写一条镜头都读不到。把每个镜头直接写出来。'
      )
    if (declaredShots === 0)
      return refused(
        otherTimeKeys
          ? 'SHOTS 里的时间字段不是 t0 / t1（看起来写了 start-end 或 at-dur）。字段名必须完全一致：{ id, t0, t1 }。'
          : 'SHOTS 里没有可解析的镜头：每条要有 id / t0 / t1 三个字段，且值是字面量（如 { id: "hook", t0: 0, t1: 2.5 }）。'
      )
    return refused(
      `SHOTS 里有 ${declaredShots} 个带 t0 的镜头，但一条都算不出时间：t0 / t1 只认数字秒、b(n)、bar(n) 与 t1: DUR；` +
        '嵌套对象（focus: { x: 0.5 }）也会让整条读不出来，把额外字段写成扁平值。'
    )
  }
  if (parsedShots < declaredShots)
    return refused(
      `SHOTS 里声明了 ${declaredShots} 个镜头，只读出 ${parsedShots} 个：读不出的那几条时间写法静态算不了` +
        `（表达式 / 变量 / 嵌套对象），改成数字秒或 b(n) / bar(n)。掉条目的时间轴比空白更容易让人看错。`
    )
  // 零长度镜头：t1 算不出来（表达式 / 变量）时解析器回落到 t0，轨上就是一帧都看不见的那一格。
  // 这条比「整条空」更隐蔽——分镜数对得上，画面却少一段。
  const zero = outline.shots.filter((s) => s.t1 <= s.t0)
  if (zero.length)
    return refused(
      `${zero.map((s) => s.id).join(' / ')} 的 t1 算不出来或小于 t0（零长度镜头，画面上那一格是空的）：` +
        `t1 只认数字秒、b(n)、bar(n) 与 DUR，别写 b(2) + BEAT / 2 这类表达式。`
    )

  const cueBlock = blockOf(text, 'CUES')
  if (cueBlock) {
    const declaredCues = (cueBlock.match(/\bsfx["']?\s*:/g) ?? []).length
    if (declaredCues > outline.cues.length)
      return refused(
        `CUES 里声明了 ${declaredCues} 处音效，只解析出 ${outline.cues.length} 条：` +
          `只认 { t: 数字或 b(n), sfx: "字面量" } 逐条写出，.map / 展开造出来的拍点音效读不到。`
      )
  }
  // 旁白同样要拦：混音按 score.mjs / NARRATION 全量出声，轨道只画能静态读出来的那几句。
  // 2026-11-16 真机：六个 `{ start, end, text }`（没有 id）过去能写进去、旁白轨全空——
  // 现在 id 可以省，但 start/end 与 text 必须能静态读，读不全就不许落盘。
  const narBlock = blockOf(text, 'NARRATION') || blockOf(text, 'VO')
  if (narBlock && /\bstart["']?\s*:/.test(narBlock)) {
    const declaredNarration = (narBlock.match(/\bstart["']?\s*:/g) ?? []).length
    if (declaredNarration > outline.narration.length)
      return refused(
        `NARRATION 里声明了 ${declaredNarration} 段旁白，只解析出 ${outline.narration.length} 段：` +
          `每段都要能读出 start 与 end（或 start + dur），值是数字秒或 b(n) / bar(n)，text 用字面量字符串；` +
          `id 可省（省了按 n1、n2 编号），但时间与文案不能省。`
      )
    // 占位符门禁：旁白卡片的文案直接取 text。TBD/TODO/待补 这类占位会原样显示在时间轴上，
    // 但配音与字幕走的是 score.mjs 的音频和 SHOTS.sub，不读这个字段——于是「声音正常、
    // 卡片全是 TBD」这种错很容易漏到出片之后（2026-11-17 真机）。写盘前就拦下来。
    const PLACEHOLDER = /^(?:tbd|todo|tba|待补|待定|待写|占位|xxx+|[.。…\-—_]+)$/i
    const bad = outline.narration.filter((n) => PLACEHOLDER.test(n.text.trim()))
    if (bad.length)
      return refused(
        `旁白文案里还有 ${bad.length} 段占位符（${bad.map((n) => n.id).join(' / ')}）：` +
          `text 写成了 TBD / TODO / 待补 之类。声音走音频文件、字幕走镜头表，都不会读这个字段，` +
          `但时间轴的旁白卡片直接显示它——请把每段的 text 换成真实台词。`
      )
  }
  // 混用（STYLE_SET）：注册表读不出来 = 混用没写；分镜的 style 读不出来 = 归属丢了。
  // 两种都会让「这一镜用哪套风格」退回画面代码里的口头约定，落盘前就拦住。
  if (hasStyleSetDeclaration(text)) {
    if (outline.styleSet.length === 0)
      return refused(
        'STYLE_SET 一条都读不出来：只认字面量对象 `{ scene: { slug, palette: [...], ... } }`，' +
          'key 不能是变量、不能展开；每套风格的字段与 STYLE_LOCK 同构。'
      )
    const declaredStyles = (shotsBlock.match(/\bstyle["']?\s*:/g) ?? []).length
    const parsedStyles = outline.shots.filter((s) => s.style).length
    if (declaredStyles > parsedStyles)
      return refused(
        `SHOTS 里有 ${declaredStyles} 个镜头写了 style，只读出 ${parsedStyles} 个：` +
          'style 的值必须是引号字面量（如 style: "scene"），不能是变量或字符串拼接。'
      )
  }
  return null
}
