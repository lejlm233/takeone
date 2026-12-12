// timeline.js —— 时间轴上唯一的事实源：画面（index.html）与声音（score.mjs）都从这里取时间，
// 所以每个切点、每个落点、每个音效都落在同一个数上。普通 ES module：不碰 DOM、不碰 Node API。
//
// 这个文件同时被启镜的界面**静态读取**（只读文本、不执行代码）来画时间轴与轨道。
// 写法偏了，界面一条都读不到——轨道是空的，用户看不见你写了什么。所以守这几条：
//   · SHOTS / CUES 只能是字面量数组，逐条写出来；不要 .map / .filter / 展开 / 引用别的变量。
//   · 时间只认四种：数字秒（2.5）、b(n) 拍号、bar(n) 小节号、最后一镜的 t1: DUR。
//   · 分镜字段名就是 id / t0 / t1，不要 start-end、at-dur；额外字段（kind / asset / focus）值要扁平，别再嵌对象。
//   · 旁白数组叫 NARRATION 或 VO，段用 { id, start, end, text }。
// 任何一条写偏，write_studio_file 会当场拒收，并回一份该写成什么样的契约。

export const BPM = 120;
export const BEAT = 60 / BPM;
export const BAR = BEAT * 4;
/** 拍号换算成秒（可以带小数：b(4.5) 就是第 5 拍的反拍） */
export const b = n => n * BEAT;
/** 小节号换算成秒：画面侧（index.html）的落点尽量写 b(n) / bar(n)，别手写裸秒——
 *  SHOTS 挪动时裸秒会静默指错位置。配乐侧不用 import 这些：session 上的 S.beat(n) / S.bar(n) 同源。 */
export const bar = n => n * BAR;
/** 转场要在落点上「刚好露出新画面」：把起手时间提前一点。
 *  reveal = 新画面在转场里第几成时开始可见（0 = 立刻，0.3 = 三分之一后才开）。
 *  按拍点起手、露得晚，看起来就像「声音先到」那种错位。 */
export const revealOn = (hit, dur, reveal = 0) => hit - reveal * dur;

export const DUR = b(16); // 8 秒：整片时长写在这里（按小节取整，配乐与循环都好对）

// 风格锁：这条片子的运动语言只从这里取。写的是能直接引用的值，不是形容词。
// preflight 会查：至少 3 个色值、4 种 move、签名动作必须在 moves 里、至少 2 种转场。
export const STYLE_LOCK = {
  slug: 'starter',
  palette: ['#ECE8E1', '#121212', '#FF4A1C'],
  type: ['Archivo Black', 'Arial Black'],
  subtitle: 'bottom-center, 32px, 纸色压在墨色上',
  moves: ['push', 'wipe', 'spring-type', 'loop'],
  signature: 'wipe',
  transitions: ['cut', 'flash-invert'],
};

// 分镜：按拍网格排。这是示例，换成你这条片子的镜头表。
// 每镜都写 move / composition：move 只能取 STYLE_LOCK.moves 里的值。
export const SHOTS = [
  { id: 'hook', t0: b(0), t1: b(4), move: 'spring-type', composition: 'centered' },
  { id: 'word', t0: b(4), t1: b(11), move: 'wipe', composition: 'center-band' },
  { id: 'resolve', t0: b(11), t1: b(16), move: 'loop', composition: 'centered' },
];

// 旁白表：有配音时逐句写实测时间 { id, start, end, text }；没有配音就留空数组。
// score.mjs 把它交给 S.narration()：整句持续压低 BGM，短气口自动桥接，只在整段说完后释放；
// 真实声音轨还会用侧链兜底，两者取更深的压低量，不会叠成两次。
export const NARRATION = [];

// 要出声的画面事件：页面用它做闪白与落点，score.mjs 用它出音效。
// 每条都逐字写出来——用 .map 批量造拍点音效，声音照做，轨道上一条也看不见。
// 按「画面发生了什么」挑音效，别默认堆 impact / shimmer：真正的重落点才用低频（impact / thud / boom），
// 轻量移动用 swoosh / swipe，信息出现用 chime / pop / tick，复古质感用 vhs / glitch。
export const CUES = [
  { t: b(0.5), sfx: 'chime' },
  { t: b(4), sfx: 'whoosh' },
  { t: b(4.5), sfx: 'tick' },
  { t: b(5), sfx: 'tick' },
  { t: b(5.5), sfx: 'tick' },
  { t: b(6), sfx: 'tick' },
  { t: b(6.5), sfx: 'tick' },
  { t: b(7), sfx: 'tick' },
  { t: b(11), sfx: 'thud' },
  { t: b(13), sfx: 'swoosh' },
];

// 以下三个是给验收工具看的（inspect.mjs / audio.mjs 会从这个文件里读），都可以留空数组。
// 故意留白的时刻，如片尾卡 [[b(28), DUR]]：算「有意留白」，不算死气。
export const HOLDS = [];
// 该在落点前留一口气的大落点，如 [b(24)]：音频检查会量它前面的下沉与落点上的抬起。
export const DROPS = [];
// 你认账的风格告警，如 ['thin-low', 'drop-breath']：打印成 ACK 而不是 WARN。
// id：loudness / true-peak / clip / boomy / thin-low / dull / harsh / silences / drop-breath / drop-lift
// ——只有真是风格选择时才声明，绝不用来盖掉缺陷。
export const ACK_WARNS = [];
// 你认账的画幅外元素，如 ['vignette', 'parallax']：bounds 审计里匹配到的切边/画外元素降级为 ACK。
export const ACK_BOUNDS = [];
