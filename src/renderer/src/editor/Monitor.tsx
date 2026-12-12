/**
 * 监视器：自己实现的预览窗口（P1-F：三态分离后，**预览是默认态**；2026-11-12 加封面态）。
 *
 * 三路画面，同一套外壳：
 * - **预览**（默认，零确认）：iframe 加载 `/studio/preview/index.html?host=takeone&preview=1`，
 *   画面由技能工程自己的 `window.render(t)` 实时画——AI 改完源码，页面重载就能看见，不产出 mp4。
 *   父窗口与 iframe 不同源，靠 `preview-bridge.ts` 注入的桥通信：seek / play / pause / step / snapshot。
 * - **成片**：`GET /studio/file?kind=mp4`（Range 已支持），只有用户明确要求出片后才有。
 *   画面整块是拖拽源，缩略图从 `<video>` 抓真帧。
 * - **封面**：iframe 加载同一技能工程的 `cover.html`（**静态一张**，没有播放头）。
 *   封面是第二份画面源码，不是片子的某一帧；所以这一态没有进度条、没有播放键，
 *   取而代之的是「标记」：静态画面上秒数失效，坐标才是唯一定位手段（见 CoverMark）。
 *
 * 三条路都支持：
 * - 按住画面拖到指令框 → `[frame:秒数]` 时间卡（封面态是 `[cover]`，由父级决定怎么落 token）；
 * - hover 左下缩略图弹放大浮窗（同一帧、同一拖源，不变成死区）；
 * - 自绘播放 / 暂停、可拖进度条（封面态整条控制条换成标记工具）。
 *
 * 预览态的缩略图不是抓 canvas（跨源拿不到像素），而是让桥在同源一侧抓一张 JPEG 回来——
 * 这也是「拖帧」在预览态仍然看得到自己拖的是哪一帧的原因。
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import {
  IconArrowsMaximize,
  IconArrowsMinimize,
  IconChevronLeft,
  IconChevronRight,
  IconMovie,
  IconPhoto,
  IconPlayerPause,
  IconPlayerPlay,
  IconVolume,
  IconVolumeOff
} from '@tabler/icons-react'
import {
  FRAME_DRAG_MIME,
  frameDragText,
  type FrameDragPayload
} from '../../../shared/frame-drag.ts'
import { AMBIENT_FPS_FULL } from '../theme/themes'

export interface FrameDrag {
  /** 播放头落在哪个镜头里；没解析出时间轴 / 落在间隙时为 null */
  shotId: string | null
  sec: number
}

/** 监视器给外部的命令面：编辑器的键盘快捷键（空格 / 方向键）从这里调，播放状态不出组件 */
export interface MonitorApi {
  togglePlay: () => void
  stepFrame: (dir: 1 | -1) => void
  /** 抓当前合成画面为 JPEG dataURL（512 宽）：给内外 AI 看的「这个画面」，不是素材原片 */
  captureFrame: () => Promise<string | null>
  /**
   * 抓封面（1920 长边以内的 JPEG dataURL），**连同标记圈一起画进去**：
   * 静态画面里「这里」只能靠坐标说清，AI 看带圈的那张比看裸图少一轮来回。
   * 不在封面态 / 封面页没就绪时回 null，调用方别把 null 当成「封面是黑的」。
   */
  captureCover: () => Promise<string | null>
  /**
   * 此刻监视器停在哪个面：`cover` = 封面态（用户在看/在改封面），其余都算 `video`。
   * 焦点上报靠它决定「这一轮指的是片子还是封面」——猜不得，猜错就改错文件。
   */
  surfaceNow: () => 'video' | 'cover'
}

/**
 * 封面上的一个标记：**归一化坐标（0 到 1），相对成片画面而不是 iframe**。
 *
 * 为什么必须归一化：监视器会随窗口缩放，封面还会按 1x / 2x 出图；存像素坐标的话
 * 换一次窗口大小，所有标记就全偏了。相对「画面」而不是「容器」是因为画面在容器里是
 * contain（可能有黑边），黑边不属于封面内容。
 *
 * 有 w/h 就是框选（用户圈了一块），没有就是点选（用户指了一个位置）。
 */
export interface CoverMark {
  id: string
  x: number
  y: number
  w?: number
  h?: number
}

/**
 * 封面最大放大倍率。
 * 封面是照 1080 短边设计的矢量画面，4 倍已经是在逐像素挑字距了；再往上没有更多信息，
 * 只会把抗锯齿的边放大成台阶。1x = 整张放进预览区（fit），不是 100% 原始像素。
 */
const COVER_ZOOM_MAX = 4

interface MonitorProps {
  videoRef: React.RefObject<HTMLVideoElement | null>
  src: string | null
  poster: string | null
  /** 预览页地址；null = 还没生成技能工程（退回成片占位） */
  previewUrl: string | null
  /** 封面页地址；null = 这个工程还没有 cover.html（老工程），封面态按钮不出现 */
  coverUrl?: string | null
  /** 成片逻辑画幅：标记层按它算 contain 后的画面框，与 cover.js 的 layout 同一套算法 */
  filmSize?: { w: number; h: number }
  /** 预览舞台的宽高比（对齐出片画幅）；浮窗比例兜底用，缺省 9:16 竖屏 */
  previewRatio?: number
  /** 出片画幅（只读展示）：画幅已锁定，点标签只弹说明卡，不再有切换器 */
  filmSizeLabel?: string
  onSizeInfo?: () => void
  nowSec: number
  duration: number | null
  frameDrag: FrameDrag | null
  onTimeChange: (sec: number) => void
  onDuration: (sec: number) => void
  onSeek: (sec: number) => void
  /** 父级给的回填槽：每帧渲染后把最新的 togglePlay / stepFrame 挂上去（键盘快捷键用） */
  apiRef?: React.MutableRefObject<MonitorApi | null>
  /** 打板庆祝代数：有新值就放一次「出片成功」打板动效，500ms 跑完即卸（StudioPage 只在真出片时 +1） */
  celebrateKey?: number
  /** 背景跟随画面开关（StudioPage 持有）：开时按画面帧率抓低分辨率帧回传，做逐帧氛围底 */
  ambientEnabled?: boolean
  /**
   * 背景跟随的取样上限（Hz）：默认 30（跟得上 24-30 帧的工程）。
   * 设置页打开「减少动态效果」时父级传 15，氛围底变成两帧一换，省一半抓帧与编码
   */
  ambientFps?: number
  /** 低分辨率当前帧（JPEG dataUrl）；预览桥与成片 video 共用；null = 抓不到 */
  onAmbient?: (dataUrl: string | null) => void
  /** 播放态上抛：父级用 true 变 false 判定「用户停下来了」，据此钉一次焦点 */
  onPlayState?: (playing: boolean) => void
  /**
   * 设置页盖上来时编辑器仍挂载，但画面与音频要停住、看门狗要歇着；
   * 回来还停在原来那一帧（不重置播放头，也不重跑 iframe）。
   */
  suspended?: boolean
  /** 封面标记变化：父级拿去拼 token / 上报焦点；空数组表示用户清空了标记 */
  onCoverMarks?: (marks: CoverMark[]) => void
  /**
   * 监视器换面了（成片/预览 与 封面 之间）：父级据此重钉一次焦点。
   * 封面态没有播放动作、`onPlayState` 不会响，不显式通知的话 AI 会以为用户还在看片子。
   */
  onSurfaceChange?: (surface: 'video' | 'cover') => void
  /**
   * 已登记的封面指纹：null = 这个工程还没生成过封面。
   * 出图由 AI 写完 `cover.js` 后自动触发（主进程 watcher），这里只用来显示状态——
   * 界面不提供「生成 / 重载」按钮：用户不该为了看自己的封面点两下。
   */
  coverStamp?: string | null
  /**
   * 上次**自动出图**失败的原因（主进程内存态，成功一次就清空）。
   * 出图没有按钮、也没有进度条：不把失败原因摆出来，用户只会看到卡面没更新却不知道为什么。
   */
  coverError?: string | null
  /** 预览自动混音失败原因：没有它，用户只会看到"预览没声音"却不知道为什么 */
  audioError?: string | null
}

/**
 * 背景跟随的最小取样间隔 = 1000 / ambientFps。
 * 缺省 30Hz 是「跟得上」与「不空转」的折中：工程帧率一般 24-30，再密的取样也只是
 * 同一张画面重复编码；设置页打开「减少动态效果」后父级传 15。
 */
/** 桥静默超过这个时长就认为失联（非 bare 桥 120ms 一帧，4s 足够宽松） */
const BRIDGE_SILENT_MS = 4000

/** 桥的回报帧：只认 types，别的消息一律不理 */
interface BridgeFrame {
  __takeone?: string
  type?: 'ready' | 'time' | 'heartbeat' | 'snapshot' | 'error' | 'stats'
  t?: number
  playing?: boolean
  duration?: number
  id?: string
  dataUrl?: string | null
  message?: string
  bare?: boolean
}

function fmtSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0.0s'
  return sec >= 60
    ? `${Math.floor(sec / 60)}:${(sec % 60).toFixed(1).padStart(4, '0')}`
    : `${sec.toFixed(1)}s`
}

/**
 * 把标记圈画进封面截图：AI 收到的是「带序号的图 + 一段坐标文字」，两样互相校验。
 *
 * 为什么在父窗口画而不是让封面页画：标记是**编辑器状态**，不属于画面源码。
 * 画进画面源码就等于把编辑器 UI 烤进交付物（成片出图会带着圈），这条线不能破。
 * 这里画的是一份**临时副本**，只给 AI 看，不落盘、不进 deliverable。
 */
async function overlayMarks(
  url: string,
  marks: CoverMark[],
  w: number,
  h: number
): Promise<string> {
  // 没有标记也要过一遍画布：焦点槽只收 JPEG，而桥抓回来的快照可能是 PNG。
  // 顺手统一成同一份编码，AI 那边就只需要处理一种字节。
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const g = canvas.getContext('2d')
    if (!g) return url
    g.drawImage(img, 0, 0, w, h)
    const font = Math.max(12, Math.round(Math.min(w, h) * 0.055))
    const line = Math.max(2, Math.round(font * 0.16))
    marks.forEach((m, i) => {
      const x = m.x * w
      const y = m.y * h
      g.strokeStyle = '#FF4A1C'
      g.lineWidth = line
      if (m.w && m.h) {
        const bw = m.w * w
        const bh = m.h * h
        g.fillStyle = 'rgba(255,74,28,0.14)'
        g.fillRect(x, y, bw, bh)
        g.strokeRect(x, y, bw, bh)
      } else {
        g.fillStyle = 'rgba(255,74,28,0.16)'
        g.beginPath()
        g.arc(x, y, font * 1.6, 0, Math.PI * 2)
        g.fill()
        g.stroke()
      }
      // 序号块：实心主色 + 白字，压在任何画面上都读得出（AI 也靠它把文字与位置对上）
      const label = String(i + 1)
      g.font = `700 ${font}px system-ui, -apple-system, sans-serif`
      const tw = g.measureText(label).width
      const bw = Math.max(font * 0.9, tw + font * 0.4)
      const bx = Math.min(w - bw - 4, Math.max(4, x - bw / 2))
      const by = Math.min(h - font * 1.4 - 4, Math.max(4, y - font * 2))
      g.fillStyle = '#FF4A1C'
      g.fillRect(bx, by, bw, font * 1.2)
      g.fillStyle = '#fff'
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.fillText(label, bx + bw / 2, by + font * 0.62)
    })
    return canvas.toDataURL('image/jpeg', 0.82)
  } catch {
    // 解码失败就回原图：宁可让 AI 少看见圈，也别让「抓封面」整个失败
    return url
  }
}

export function Monitor({
  videoRef,
  src,
  poster,
  previewUrl,
  coverUrl = null,
  filmSize,
  previewRatio = 9 / 16,
  filmSizeLabel = '',
  onSizeInfo,
  nowSec,
  duration,
  frameDrag,
  onTimeChange,
  onDuration,
  onSeek,
  apiRef,
  celebrateKey = 0,
  ambientEnabled = false,
  ambientFps = AMBIENT_FPS_FULL,
  onAmbient,
  onPlayState,
  suspended = false,
  onCoverMarks,
  onSurfaceChange,
  coverStamp = null,
  coverError = null,
  audioError = null
}: MonitorProps): React.JSX.Element {
  const [broken, setBroken] = useState(false)
  /**
   * 播放状态按路各存一份，别共用一个 bool：预览 iframe 常驻挂载（切成片也不卸载），
   * 后台预览的桥照常发 time 帧；两路共用一个状态时，一边的回报会把另一边的按钮改错——
   * 「预览里在播，切成片按钮却显示暂停中」就是这么来的。按钮永远读当前 mode 的那份。
   */
  const [previewPlaying, setPreviewPlaying] = useState(false)
  const [videoPlaying, setVideoPlaying] = useState(false)
  const [stillHover, setStillHover] = useState(false)
  const [videoRatio, setVideoRatio] = useState<number | null>(null)
  /** 音量/静音/全屏：两路画面共用一套控制条（预览的音量由桥写进页面里的 audio） */
  const [volume, setVolume] = useState(1)
  const [muted, setMuted] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const panelRef = useRef<HTMLElement | null>(null)
  const stillRef = useRef<HTMLCanvasElement | null>(null)
  const popRef = useRef<HTMLCanvasElement | null>(null)
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const stillImgRef = useRef<HTMLImageElement | null>(null)
  const popImgRef = useRef<HTMLImageElement | null>(null)
  /** 封面 iframe：与预览同源托管、同一套桥，只是页面是 cover.html（静态） */
  const coverFrameRef = useRef<HTMLIFrameElement | null>(null)
  const [coverReady, setCoverReady] = useState(false)
  const [coverErr, setCoverErr] = useState<string | null>(null)
  /** 封面抓帧的在途回调：与焦点抓帧同一套超时收尾，别把出图或 AI 卡住 */
  const coverPending = useRef<((url: string | null) => void) | null>(null)
  /** 用户打的标记：点（x,y）或框（x,y,w,h），全部归一化到成片画面 */
  const [marks, setMarks] = useState<CoverMark[]>([])
  /**
   * 标记的镜像。抓帧是 useCallback，直接依赖 marks 会让 React Compiler 判「依赖可能被改」，
   * 整个组件的 memoization 一起失效；抓帧只需要"此刻最新的那组"，用 ref 读更诚实。
   */
  const marksRef = useRef<CoverMark[]>([])
  const markSeq = useRef(0)
  /** 框选过程中的临时矩形（相对 stage 的像素）；null = 没在拖 */
  const [drawing, setDrawing] = useState<{
    x0: number
    y0: number
    x1: number
    y1: number
  } | null>(null)
  /** 切换代数：只用来重放一次快门动效，不参与任何状态判断 */
  const [flashKey, setFlashKey] = useState(0)
  /** 正在拖标记的起点（相对 stage）；null = 没在拖。用 ref 是因为 pointermove 太密，不能走 state */
  const markDrag = useRef<{ id: number; x: number; y: number } | null>(null)

  /**
   * 三态：预览 / 成片 / 封面。默认落在**预览**：工作流是先确认画面没问题、再由人决定出片，
   * 所以一进工程就该看到实时画面；成片是出片之后才去看的结果，不是默认落点。
   * 预览与封面都由人自己切。封面页与预览页一样**常驻挂载**——
   * 卸载再挂要重跑整页（字体、素材、首帧），切来切去会一直闪。
   */
  const [mode, setMode] = useState<'preview' | 'video' | 'cover'>('preview')
  const [previewReady, setPreviewReady] = useState(false)
  const [previewErr, setPreviewErr] = useState<string | null>(null)
  /** 预览页迟迟不报 ready：遮罩常显就是一片黑，得给人原因和一键重载 */
  const [previewSlow, setPreviewSlow] = useState(false)
  const [reloadSeq, setReloadSeq] = useState(0)

  /**
   * 封面视口：缩放与平移。
   *
   * **放大不是 CSS transform 拉伸 iframe**——那样只是把小图拉糊，看不清字距和描边。
   * 这里改的是 iframe 的**真实像素尺寸**（容器 × 倍率），封面页收到 resize 会按新尺寸
   * 重新排版重画，所以 400% 时看到的是重新算出来的线条，不是插值出来的方块。
   *
   * 1x = 整张封面放进预览区（fit）。cover 只用倍率 ≥ 1：缩小到看不清没有意义。
   */
  const [coverZoom, setCoverZoom] = useState(1)
  const [coverPan, setCoverPan] = useState({ x: 0, y: 0 })
  /**
   * 封面态的工具，互斥二选一：
   * - `mark`：单击打点 / 按住拖框（默认，这是封面最常用的事）；
   * - `pan`：放大后按住画面拖动，看边角细节。
   * 为什么不合并成「按住空格拖」：这个窗口里空格是播放键，且用户不会去记修饰键。
   */
  const [coverTool, setCoverTool] = useState<'mark' | 'pan'>('mark')
  /** 事件里读最新视口：state 回流慢一帧，拖起来会「粘手」，所以 ref 是唯一真源 */
  const coverView = useRef({ zoom: 1, panX: 0, panY: 0 })
  /** 预览区自己的像素尺寸：iframe 要按它 × 倍率改成真实大小 */
  const stageSizeRef = useRef({ w: 0, h: 0 })
  const [stageSize, setStageSize] = useState({ w: 0, h: 0 })
  const panDrag = useRef<{ id: number; x: number; y: number; panX: number; panY: number } | null>(
    null
  )
  const [panning, setPanning] = useState(false)
  const [still, setStill] = useState<string | null>(null)
  const [popSnap, setPopSnap] = useState<string | null>(null)
  /** 已放完的打板代数：animationend 后记下，遮罩随即卸载；下一个代数来了再放一次 */
  const [clapDone, setClapDone] = useState(0)

  const showVideo = Boolean(src) && !broken
  const isPreview = mode === 'preview' && Boolean(previewUrl)
  /** 封面态：没有封面页就永远不是（老工程 / 还没 scaffold），按钮也不出现 */
  const isCover = mode === 'cover' && Boolean(coverUrl)
  /** 按钮和 title 只看当前 mode 的那份播放状态；封面是静态图，恒为暂停 */
  const playing = isCover ? false : isPreview ? previewPlaying : videoPlaying
  const total = duration && Number.isFinite(duration) && duration > 0 ? duration : 0
  const pct = total > 0 ? Math.max(0, Math.min(100, (nowSec / total) * 100)) : 0
  /** 换片时要把播放头与播放状态带过去：只在事件里写，不在渲染期读 DOM */
  const lastTime = useRef(0)
  const wasPlaying = useRef(false)
  const prevSrc = useRef<string | null>(null)
  const reported = useRef(0)
  /** 背景跟随：取样节流时钟 + 在途 / 待补标记（桥编码跟不上时只补一张，不排队积压） */
  const lastAmbientAt = useRef(0)
  /** 画面逻辑画幅：拆成两个数字当依赖，别让一个每渲染都新建的对象把 memoization 全部作废 */
  const filmW = filmSize?.w ?? 0
  const filmH = filmSize?.h ?? 0
  const ambientBusy = useRef(false)
  const ambientPending = useRef(false)
  const ambientCanvas = useRef<HTMLCanvasElement | null>(null)
  /** 焦点抓帧的在途回调：一次 snapshot 换一个 Promise，3s 没回来自己收尾，别把 AI 卡住 */
  const focusPending = useRef<((url: string | null) => void) | null>(null)
  /** 画面容器（iframe 的定位父级）：量它的真实尺寸，决定什么时候才允许 iframe 开始加载 */
  const stageRef = useRef<HTMLDivElement | null>(null)
  /**
   * iframe 是否已经可以挂载。**这是「预览黑屏」的根治点**，别退回成「有地址就挂」：
   * 技能工程的 preview.js 在**加载那一刻**读一次 innerWidth/innerHeight 当舞台尺寸（闭包常量），
   * 再把 body 写成 fixed + 那一对宽高 + scale；画面侧 stageSize() 也照它建 canvas。
   * 所以只要 iframe 在容器还没高度时开始加载（冷启动首帧、flex 未撑开、display:none），
   * 舞台就被定成 0×0，之后 resize 也救不回来（宽高是常量）——进度条照走、画面全黑、零报错。
   * 这条闸等到容器真的有尺寸才放行，加载时量到的就是真值。一旦挂上就不再卸（切模式不重跑整页）。
   */
  const [frameMounted, setFrameMounted] = useState(false)
  /**
   * 桥最近一次回报的时刻。**ready 只是一次性握手，不能当永久在线**：
   * 非 bare 桥每 120ms 推一条 time，所以只要它还活着，这里就一直在更新。
   * 实战里主进程热重启 / iframe 被导航到错误页之后，桥没了而父窗口的 previewReady
   * 还停在 true —— 播放、拖动、抓帧的指令全部石沉大海，遮罩也不出现（因为 ready=true），
   * 用户只看到一片黑和点不动的按钮。用静默时长把这种「假在线」抓出来并自动重连。
   */
  const lastBridgeAt = useRef(0)
  /**
   * 「我想播」的意图真源，独立于桥回报的 previewPlaying。
   *
   * 冷启动 / AI 改完源码 / 桥自动重连都会让 iframe 重新报 ready，而 ready 只带时长不带播放态；
   * 旧版把这次握手当成「从暂停起步」，用户明明点了播放，重载完却停在那一帧。
   * 意图放在父窗口就不会丢：每次 ready 后补一条 play，用户自己按暂停则立刻清掉。
   */
  const wantPlay = useRef(false)
  /** bare 兜底桥只在播放中推 time，暂停时静默是正常行为，不能用静默判失联 */
  const bridgeBare = useRef(false)
  /** 自动重连次数上限：坏工程不能无限刷 iframe，两次之后交给人手动重载 */
  const autoReloads = useRef(0)

  useEffect(() => {
    if (!previewUrl || frameMounted) return
    const el = stageRef.current
    if (!el) return
    // useEffect 在本次渲染的布局之后跑，这里读 rect 会强制一次同步布局，拿到的就是真实尺寸
    const bigEnough = (): boolean => {
      const r = el.getBoundingClientRect()
      return r.width >= 64 && r.height >= 48
    }
    if (bigEnough()) {
      setFrameMounted(true)
      return
    }
    // 还没有尺寸（数据未到 / 窗口最小化 / 首帧未布局）：等它长出来再挂
    const ro = new ResizeObserver(() => {
      if (!bigEnough()) return
      ro.disconnect()
      setFrameMounted(true)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [previewUrl, isPreview, frameMounted])

  /**
   * 上一条闸的兜底：容器若一直量不到尺寸（最小化 / 布局塌陷），不能让 iframe 永不挂载——
   * 那样播放按钮和进度条全是死的，界面上连一句原因都没有。2.5s 后放行真挂上去，
   * 舞台万一真是 0 尺寸，桥的 checkStage 会明确报出来。
   */
  useEffect(() => {
    if (!previewUrl || frameMounted) return
    const timer = window.setTimeout(() => setFrameMounted(true), 2500)
    return () => window.clearTimeout(timer)
  }, [previewUrl, frameMounted])

  /**
   * 预览页一直不报 ready（静态资源 404、页面脚本报错、主进程重启后工程没接上）时，
   * 85% 黑底的遮罩就会永远盖着。10s 给原因和重载入口，18s 才自动重跑整页：
   * 首帧要预载照片与字体，真机上 8s 才 ready 是正常速度，太早重载反而把慢加载打断。
   * 旧版在 10s 写一句凭空猜测的错误原因，把真正的桥问题带偏了，已去掉。
   */
  useEffect(() => {
    // 设置页期间不要在背后倒计时、自动重载整页：回来还要接着用这一份 iframe
    if (suspended) return
    if (!isPreview || !frameMounted || previewReady) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- 条件翻转时复位一次
      setPreviewSlow(false)
      return
    }
    if (previewErr) {
      // 已经有明确原因（桥报错 / 重连中）：马上给可操作的重载入口，别再让人干等 10s。
      // 旧版把 previewErr 当成「不用显示按钮」，结果错误文字挡住了唯一的自救入口。
      setPreviewSlow(true)
      return
    }
    const slowTimer = window.setTimeout(() => setPreviewSlow(true), 10_000)
    const reloadTimer = window.setTimeout(() => {
      // 18s 还没 ready：自动重跑一次整页（AI 改源码 / 热重启后常见）。
      // 两次为上限，仍不行就停在明确原因上，等人手动点重载，不无限刷 iframe。
      if (autoReloads.current >= 2) return
      autoReloads.current += 1
      lastBridgeAt.current = performance.now()
      setPreviewErr(`预览页没就绪，正在自动重载（第 ${autoReloads.current} 次）…`)
      setReloadSeq((n) => n + 1)
    }, 18_000)
    return () => {
      window.clearTimeout(slowTimer)
      window.clearTimeout(reloadTimer)
    }
  }, [suspended, isPreview, frameMounted, previewReady, previewErr, previewUrl, reloadSeq])

  /**
   * 新工程进来时默认落在**预览态**。**只在「没有预览 → 有预览」这一刻判一次**。
   *
   * 早先的写法是 previewUrl 一变就判，而 AI 改完画面源码会让 previewUrl 带上新的 `?v=`
   * （封面页也用同一个纪元），于是用户正看着封面、AI 一动手，mode 就被按回 preview——
   * 「改完不留在封面」就是这么来的。所以用 hadPreview 守住「只在工程换进来那一刻」。
   *
   * 不再按「上次切过成片」决定默认：出片流程的默认落点就是预览，用户上次切过成片
   * 不该让下一个工程一进来就停在成片。主动切成片是本次会话的选择，切工程即从预览开始。
   */
  const hadPreview = useRef(false)
  useEffect(() => {
    if (!previewUrl) {
      hadPreview.current = false
      wantPlay.current = false
      // eslint-disable-next-line react-hooks/set-state-in-effect -- 没有预览页（还没 scaffold / 工程换掉）才退回成片占位
      setMode('video')
      videoRef.current?.pause()
      setVideoPlaying(false)
      setPreviewPlaying(false)
      return
    }
    if (hadPreview.current) return
    hadPreview.current = true
    setMode('preview')
  }, [previewUrl, videoRef])

  /**
   * 切换预览 / 成片 / 封面：切走的一路先停下、播放头对齐到当前秒数，到达的一路从暂停态起步。
   * 不这样做的话两边各播各的：后台照播、按钮显示错、播放头在切过去的一瞬间跳回旧位置。
   * 播放头对齐是单向的——以切换瞬间的 nowSec 为准，两边永远停在同一个时刻。
   *
   * 封面是静态图：切过去必须把两路播放都停住（后台还在响是纯粹的噪音），
   * 并且只在这一进一出放一次快门动效——预览与成片之间切换是同一块画面的两种来源，不该闪。
   */
  const switchMode = (next: 'preview' | 'video' | 'cover'): void => {
    if (next === mode) return
    if (next === 'cover' && !coverUrl) return
    wantPlay.current = false
    post({ cmd: 'pause' })
    setPreviewPlaying(false)
    videoRef.current?.pause()
    setVideoPlaying(false)
    if (next === 'video') {
      const v = videoRef.current
      if (v && Number.isFinite(v.duration) && v.duration > 0)
        v.currentTime = Math.min(nowSec, Math.max(0, v.duration - 0.05))
    }
    if (next === 'cover' || mode === 'cover') setFlashKey((k) => k + 1)
    setMode(next)
  }

  /**
   * 出片覆盖 final.mp4 后 StudioPage 给一个新 ?v= 的 src。React 改 src 属性不足以让
   * Chromium 丢掉已解码的旧媒体，必须显式 load()；加载完把播放头放回原处、原来在播就继续播。
   */
  useEffect(() => {
    const v = videoRef.current
    if (!v || !src) return
    if (prevSrc.current === null) {
      prevSrc.current = src
      return
    }
    if (prevSrc.current === src) return
    prevSrc.current = src
    const keep = lastTime.current
    const resume = wasPlaying.current
    setBroken(false)
    v.load()
    const onReady = (): void => {
      if (Number.isFinite(keep) && keep > 0 && Number.isFinite(v.duration) && v.duration > 0)
        v.currentTime = Math.min(keep, Math.max(0, v.duration - 0.05))
      if (resume) void v.play().catch(() => undefined)
    }
    v.addEventListener('loadedmetadata', onReady, { once: true })
    return () => v.removeEventListener('loadedmetadata', onReady)
  }, [src, videoRef])

  /** 向 iframe 发一条指令（桥收到才动；iframe 还没加载完时静默丢弃，ready 后会补 seek） */
  const post = useCallback((msg: Record<string, unknown>): void => {
    iframeRef.current?.contentWindow?.postMessage({ __takeone: 'preview', ...msg }, '*')
  }, [])

  /**
   * 盖设置页 = 把片子停在那一帧，不是关掉它。
   *
   * 编辑器整块保留在 DOM 里（App 那边不卸载），所以 `lastTime` / `nowSec` / iframe 全都在，
   * 回来自然是原来的位置。这里只做三件事：停掉两路播放、别让音频在设置页背后继续响、
   * 回来时补一次 seek 强制重画（隐藏期间 Chromium 可能没合成新帧）并给桥看门狗一段宽限期。
   * 暂停会上抛一次 onPlayState(false)，焦点因此钉在离开前那一帧，跟「停下来再说」的语义一致。
   */
  /* eslint-disable react-hooks/set-state-in-effect -- 页面被盖住是一次性外部事件，把两路播放态清成暂停；回来不自动续播 */
  useEffect(() => {
    if (suspended) {
      wantPlay.current = false
      if (isPreview && previewReady) post({ cmd: 'pause' })
      setPreviewPlaying(false)
      videoRef.current?.pause()
      setVideoPlaying(false)
      return
    }
    lastBridgeAt.current = performance.now()
    if (isPreview && previewReady) post({ cmd: 'seek', t: lastTime.current })
  }, [suspended, isPreview, previewReady, post, videoRef])
  /* eslint-enable react-hooks/set-state-in-effect */

  /**
   * 背景跟随取样（预览态）：**由桥的 time 帧驱动**，不再挂在 React 的播放头 state 上。
   *
   * 播放头 state 被 StudioPage 节流到 10Hz（它一动整页就重渲染），而画面是 fps 级在变；
   * 挂在它上面最多也就 10Hz，还和整页重渲染绑在一起。桥的 time 帧本来就是每帧一条，
   * 在这里顺手要一张 96x54 小图，背景才真的跟着画面走。
   *
   * 在途标记保证一次只挂一张：桥那边编码没跟上时跳过这次，而不是排队积压。
   */
  const requestAmbient = useCallback((): void => {
    if (!ambientEnabled || !isPreview || !previewReady) return
    if (ambientBusy.current) {
      // 上一张还没回来：只记一行，回来后再补一张（不排队，最多补一张）
      ambientPending.current = true
      return
    }
    const now = performance.now()
    if (now - lastAmbientAt.current < 1000 / ambientFps) return
    lastAmbientAt.current = now
    ambientBusy.current = true
    post({ cmd: 'snapshot', id: 'ambient', w: 96, h: 54 })
  }, [ambientEnabled, ambientFps, isPreview, previewReady, post])

  // 桥的回报：就绪 / 播放头 / 快照 / 出错。只认自家 iframe 的消息，别把同一页面的别的消息当指令。
  // time 帧只在预览态消费：预览 iframe 常驻挂载，切成片后它还在后台跑、照常发帧，
  // 不加闸就会把成片态的播放头和按钮状态持续覆盖掉（「切成片进度乱跳」的根源）。
  useEffect(() => {
    const onMsg = (e: MessageEvent): void => {
      const win = iframeRef.current?.contentWindow
      if (!win || e.source !== win) return
      const d = e.data as BridgeFrame | null
      if (!d || d.__takeone !== 'preview') return
      // 任何一条回报都算「桥还活着」：ready 只握手一次，time 才是持续心跳
      lastBridgeAt.current = performance.now()
      if (d.type === 'ready') {
        bridgeBare.current = Boolean(d.bare)
        autoReloads.current = 0
        setPreviewReady(true)
        setPreviewErr(null)
        setPreviewSlow(false)
        // 页面重载过（AI 改了源码）：在途标记跟着作废，否则背景会一直停在上一帧
        ambientBusy.current = false
        ambientPending.current = false
        const dur = Number(d.duration ?? 0)
        if (Number.isFinite(dur) && dur > 0) onDuration(dur)
        post({ cmd: 'seek', t: lastTime.current })
        // iframe 换了新页面（重载 / 桥重连 / AI 改源码）不等于用户按了暂停。
        // 意图在父窗口手里，补一条 play 接着播；用户自己停过的话 wantPlay 已是 false。
        if (wantPlay.current) post({ cmd: 'play' })
        return
      }
      if (d.type === 'time' && typeof d.t === 'number') {
        // 设置页期间的后台回报不回灌：不许把刚停下的按钮又点亮，也不许把播放头悄悄带走
        if (!isPreview || suspended) return
        reported.current = d.t
        lastTime.current = d.t
        onTimeChange(d.t)
        setPreviewPlaying(Boolean(d.playing))
        // 到片尾是「播完了」不是「用户暂停」：意图也要清掉，
        // 否则下一次点画面会先发一条空暂停，看着像点了两下才播。
        if (!d.playing && total > 0 && d.t >= total - 0.05) wantPlay.current = false
        // 桥每帧都会推一条 time：背景就在这里取样，跟着画面走（内部按 ambientFps 与在途标记节流）
        requestAmbient()
        return
      }
      if (d.type === 'snapshot') {
        const url = typeof d.dataUrl === 'string' ? d.dataUrl : null
        if (d.id === 'focus') {
          focusPending.current?.(url)
          focusPending.current = null
        }
        if (d.id === 'still') setStill(url)
        if (d.id === 'pop') setPopSnap(url)
        if (d.id === 'ambient') {
          ambientBusy.current = false
          onAmbient?.(url)
          // 在途期间被挡下的取样，回来这一刻补上（只补一张，不追帧）
          if (ambientPending.current) {
            ambientPending.current = false
            requestAmbient()
          }
        }
        return
      }
      if (d.type === 'error') setPreviewErr(d.message ?? '预览页报错')
    }
    window.addEventListener('message', onMsg)
    return () => window.removeEventListener('message', onMsg)
  }, [suspended, isPreview, total, onAmbient, onDuration, onTimeChange, post, requestAmbient])

  /**
   * 桥看门狗：`ready` 只是一次握手，不代表 iframe 一直活着。非 bare 桥播放中每 120ms 推 time、
   * 暂停时每秒推一条 heartbeat，静默 4s 就说明这一侧已经接不到指令了——此时界面还停在
   * 「已就绪」的黑屏上，播放 / 拖动 / 抓帧全部无效且没有任何报错。这里换 src 重跑整页自动重连，
   * 超过两次就交给人手动重载。设置页盖着时整块歇着：隐藏 iframe 的定时器可能被节流，
   * 拿「静默」判失联会把一份好好挂着的预览页给重载掉。
   */
  useEffect(() => {
    if (suspended || !isPreview || !frameMounted || !previewReady) return
    const timer = window.setInterval(() => {
      if (bridgeBare.current) return
      if (performance.now() - lastBridgeAt.current < BRIDGE_SILENT_MS) return
      if (autoReloads.current >= 2) {
        setPreviewErr('预览连接已中断：自动重连两次都没成功，点「重新载入预览」再试一次')
        setPreviewReady(false)
        setPreviewSlow(true)
        return
      }
      autoReloads.current += 1
      lastBridgeAt.current = performance.now()
      setPreviewErr(`预览连接中断，正在自动重连（第 ${autoReloads.current} 次）…`)
      setPreviewReady(false)
      setPreviewSlow(true)
      setReloadSeq((n) => n + 1)
    }, 1000)
    return () => window.clearInterval(timer)
  }, [suspended, isPreview, frameMounted, previewReady])

  /** 播放头从外面（时间轴 / 拖拽 / 键盘）挪了才回灌给 iframe，别和桥自己报的秒数打架 */
  useEffect(() => {
    if (!isPreview || !previewReady) return
    if (Math.abs(nowSec - reported.current) < 0.12) return
    reported.current = nowSec
    post({ cmd: 'seek', t: nowSec })
  }, [isPreview, nowSec, previewReady, post])

  /** 缩略图：预览态让桥在同源一侧抓一张；成片态从 <video> 画 */
  useEffect(() => {
    if (!isPreview || !previewReady) return
    const timer = setTimeout(() => post({ cmd: 'snapshot', id: 'still', w: 320, h: 180 }), 120)
    return () => clearTimeout(timer)
  }, [isPreview, previewReady, nowSec, stillHover, post])

  // 放大浮窗是 hover 后才挂载的：补抓一次大图，否则暂停状态下弹出来是空的
  useEffect(() => {
    if (!isPreview) return
    if (!stillHover) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- 关掉浮窗就丢掉大图，别攒着占内存
      setPopSnap(null)
      return
    }
    post({ cmd: 'snapshot', id: 'pop', w: 540, h: 540 })
  }, [isPreview, stillHover, nowSec, post])

  /**
   * 背景跟随（预览态）的补取样：播放时由桥的 time 帧逐帧驱动（见 requestAmbient）；
   * 暂停 / 拖进度条时桥不推 time（非 bare 分支只在播放中推），只能靠播放头变化补一张。
   * 延后 140ms 再要：seek 是异步的，立刻抓会抓到上一帧；播放中不补，别和 time 帧抢。
   */
  useEffect(() => {
    if (previewPlaying) return
    const timer = setTimeout(() => requestAmbient(), 140)
    return () => clearTimeout(timer)
  }, [nowSec, previewPlaying, requestAmbient])

  // 成片比例：预览态没有 <video>，浮窗按出片画幅兜底（previewRatio 由 StudioPage 按 project.json 画幅算）
  const POP_W = 272
  const ratio = videoRatio ?? (isPreview ? previewRatio : 0)
  const ratioOk = ratio > 0 && Number.isFinite(ratio)
  const popH = ratioOk ? Math.max(100, Math.min(260, Math.round(POP_W / ratio))) : 153
  const popDrawW = ratioOk ? Math.max(1, Math.round(popH * ratio)) : POP_W

  /**
   * 焦点抓帧：给 AI 看的「用户正停着的那一帧」必须是合成后的画面，不是素材原片。
   * 预览态让桥从舞台画布取（导演视图按成片框 contain，构图与成片一致）；
   * 成片态直接画 <video>。512 宽 JPEG 约 40-120KB，一次本地回环足够。
   */
  const captureFrame = useCallback((): Promise<string | null> => {
    const W = 512
    const H = ratioOk ? Math.max(2, Math.round(W / ratio)) : 288
    if (!isPreview) {
      const v = videoRef.current
      if (!v || v.readyState < 2 || !v.videoWidth || !v.videoHeight) return Promise.resolve(null)
      try {
        const c = document.createElement('canvas')
        c.width = W
        c.height = Math.max(2, Math.round((W * v.videoHeight) / v.videoWidth))
        c.getContext('2d')?.drawImage(v, 0, 0, c.width, c.height)
        return Promise.resolve(c.toDataURL('image/jpeg', 0.75))
      } catch {
        return Promise.resolve(null)
      }
    }
    if (!previewReady) return Promise.resolve(null)
    return new Promise<string | null>((resolve) => {
      focusPending.current = resolve
      post({ cmd: 'snapshot', id: 'focus', w: W, h: H })
      // 点发送时要等这一张，超时别拖到让用户觉得按钮卡住：1.2s 还没回来就只报位置
      window.setTimeout(() => {
        if (focusPending.current === resolve) {
          focusPending.current = null
          resolve(null)
        }
      }, 1200)
    })
  }, [isPreview, previewReady, ratio, ratioOk, post, videoRef])

  /**
   * 画面框（相对监视器容器）的像素值：**渲染用这一份，事件里另算一份实时的**。
   * 渲染期不能读 DOM（每次 render 都强制同步布局，时间轴 136 条节拍线会跟着抖），
   * 所以这里用 ResizeObserver 把尺寸收进 state；拖标记的那一刻另调 filmRectNow() 拿真值。
   */
  const [filmBox, setFilmBox] = useState({ x: 0, y: 0, w: 0, h: 0 })
  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const measure = (): void => {
      const r = el.getBoundingClientRect()
      stageSizeRef.current = { w: r.width, h: r.height }
      setStageSize((prev) =>
        Math.abs(prev.w - r.width) < 0.5 && Math.abs(prev.h - r.height) < 0.5
          ? prev
          : { w: r.width, h: r.height }
      )
      // 封面态量**封面 iframe 本身**，不拿容器算：iframe 会随缩放变成更大的真实像素，
      // 用容器尺寸套 contain 会把标记框算到放大前的旧位置上（缩放后标记全错位）。
      const host = isCover ? coverFrameRef.current : null
      const hr = host ? host.getBoundingClientRect() : null
      const bx = hr ? hr.left - r.left : 0
      const by = hr ? hr.top - r.top : 0
      const bw = hr ? hr.width : r.width
      const bh = hr ? hr.height : r.height
      // 没有 filmSize（老调用方）时按 previewRatio 兜底：至少标记不会全挤在一个点上
      const fw = filmW > 0 ? filmW : previewRatio * 1000
      const fh = filmH > 0 ? filmH : 1000
      if (!(fw > 0 && fh > 0 && bw > 0 && bh > 0)) return
      const s = Math.min(bw / fw, bh / fh)
      const w = fw * s
      const h = fh * s
      setFilmBox((prev) =>
        Math.abs(prev.x - (bx + (bw - w) / 2)) < 0.5 &&
        Math.abs(prev.y - (by + (bh - h) / 2)) < 0.5 &&
        Math.abs(prev.w - w) < 0.5 &&
        Math.abs(prev.h - h) < 0.5
          ? prev
          : { x: bx + (bw - w) / 2, y: by + (bh - h) / 2, w, h }
      )
    }
    measure()
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    ro?.observe(el)
    // iframe 尺寸会因缩放变化，也要观察；平移只改 transform，靠下面的依赖重算
    if (coverFrameRef.current) ro?.observe(coverFrameRef.current)
    return () => ro?.disconnect()
  }, [filmW, filmH, previewRatio, isCover, coverZoom, coverPan.x, coverPan.y])

  /** 事件里用的实时画面框：拖拽结束那一刻必须拿到当前真实值，不能等 state 回流 */
  const filmRectNow = useCallback((): { x: number; y: number; w: number; h: number } => {
    const el = stageRef.current
    if (!el) return { x: 0, y: 0, w: 0, h: 0 }
    const r = el.getBoundingClientRect()
    const host = isCover ? coverFrameRef.current : null
    const hr = host ? host.getBoundingClientRect() : null
    const bx = hr ? hr.left - r.left : 0
    const by = hr ? hr.top - r.top : 0
    const bw = hr ? hr.width : r.width
    const bh = hr ? hr.height : r.height
    const fw = filmW > 0 ? filmW : previewRatio * 1000
    const fh = filmH > 0 ? filmH : 1000
    const s = Math.min(bw / fw, bh / fh)
    const w = fw * s
    const h = fh * s
    return { x: bx + (bw - w) / 2, y: by + (bh - h) / 2, w, h }
  }, [filmW, filmH, previewRatio, isCover])

  /**
   * 落一次封面视口：先按容器夹住平移，再**先写 ref 后写 state**。
   * 顺序是故意的——pointermove / wheel 里紧接着还要读 ref 算下一步，
   * 等 state 回流再算，快速拖动会一顿一顿。
   *
   * 夹取规则：放大后可以在画面里走，但不许把画面拖出预览区。
   * 允许拖出就会变成「一张图凭空消失、只剩黑背景」，用户第一反应是出 bug 了。
   */
  const applyCoverView = useCallback((zoom: number, panX: number, panY: number): void => {
    const { w, h } = stageSizeRef.current
    const z = Math.max(1, Math.min(COVER_ZOOM_MAX, zoom))
    let x = 0
    let y = 0
    if (z > 1.001 && w > 0 && h > 0) {
      x = Math.min(0, Math.max(w - w * z, panX))
      y = Math.min(0, Math.max(h - h * z, panY))
    }
    coverView.current = { zoom: z, panX: x, panY: y }
    setCoverZoom(z)
    setCoverPan({ x, y })
  }, [])

  /**
   * 封面滚轮缩放。监听挂在 stage 上而不是 iframe 里：跨源拿不到 iframe 内部事件。
   * `passive: false` 是必须的——不 preventDefault，Chromium 会连带把整个页面滚起来。
   */
  useEffect(() => {
    const el = stageRef.current
    if (!el || !isCover) return
    const onWheel = (e: WheelEvent): void => {
      // 触控板双指捏合在 Chromium 里就是 ctrlKey + wheel：同样当成缩放封面。
      // 不拦的话它会去缩放整个应用界面（Electron 默认行为），在编辑器里没人想要那个。
      e.preventDefault()
      const box = el.getBoundingClientRect()
      const px = e.clientX - box.left
      const py = e.clientY - box.top
      const v = coverView.current
      const next = v.zoom * Math.exp(-e.deltaY * 0.0016)
      // 以**光标为锚点**缩放：光标下那块画面缩放前后停在原地，
      // 否则放大一次就得先找刚才在看哪儿（看图工具的通用手感）。
      const k = next / v.zoom
      applyCoverView(next, px - (px - v.panX) * k, py - (py - v.panY) * k)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [isCover, applyCoverView])

  /**
   * 封面桥的回报：只认封面 iframe 自己的消息（预览 iframe 的消息走上面那条 effect，
   * 两者 source 不同，所以同一个 snapshot id 不会串台）。
   * 封面页没有播放头，只有 ready / error / snapshot 三种有用。
   */
  useEffect(() => {
    const onMsg = (e: MessageEvent): void => {
      const win = coverFrameRef.current?.contentWindow
      if (!win || e.source !== win) return
      const d = e.data as BridgeFrame | null
      if (!d || d.__takeone !== 'preview') return
      if (d.type === 'ready') {
        setCoverReady(true)
        setCoverErr(null)
        return
      }
      if (d.type === 'snapshot') {
        const url = typeof d.dataUrl === 'string' ? d.dataUrl : null
        if (d.id === 'cover') {
          coverPending.current?.(url)
          coverPending.current = null
        }
        return
      }
      if (d.type === 'error') setCoverErr(d.message ?? '封面页报错')
    }
    window.addEventListener('message', onMsg)
    return () => window.removeEventListener('message', onMsg)
  }, [])

  /**
   * 封面页看门狗：iframe 的 load 事件对 404 也会触发，而 404 的页面永远不会发 ready，
   * 于是「正在载入封面…」会一直转、生成按钮一直禁用，用户除了猜什么也做不了。
   * 8 秒还没报到就点名——极大概率是 cover.js 有语法错，或工程里那份 cover.html 被改坏了。
   */
  useEffect(() => {
    if (!coverUrl || coverReady) return
    const timer = setTimeout(() => {
      setCoverErr('封面页没有响应：检查 studio/cover.js 有没有报错')
    }, 8000)
    return () => clearTimeout(timer)
  }, [coverUrl, coverReady])

  /**
   * 封面页地址一变（AI 改了 cover.js，父级给的 v 就变）就回到「载入中」。
   * 不重置的话新页面还在加载、旧画面却仍在显示，用户会以为 AI 没动过手。
   */
  useEffect(() => {
    /* eslint-disable react-hooks/set-state-in-effect -- 封面换页是外部事件，重置载入态只能在 effect 里做 */
    setCoverReady(false)
    setCoverErr(null)
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [coverUrl])

  /** 给封面 iframe 发一条桥指令（跨源，只能 postMessage） */
  const coverPost = useCallback((msg: Record<string, unknown>): void => {
    coverFrameRef.current?.contentWindow?.postMessage({ __takeone: 'preview', ...msg }, '*')
  }, [])

  /**
   * 抓封面（带标记圈）：封面页就绪才抓，1.5s 没回来就只回 null——
   * 这条路上游是「出图 / 交给 AI」，卡住比失败更糟。
   */
  const captureCover = useCallback((): Promise<string | null> => {
    if (!isCover || !coverReady) return Promise.resolve(null)
    const W = 960
    const r = filmH > 0 ? filmW / filmH : previewRatio
    const H = Math.max(2, Math.round(W / (r > 0 ? r : 16 / 9)))
    return new Promise<string | null>((resolve) => {
      coverPending.current = resolve
      coverPost({ cmd: 'snapshot', id: 'cover', w: W, h: H })
      window.setTimeout(() => {
        if (coverPending.current === resolve) {
          coverPending.current = null
          resolve(null)
        }
      }, 1500)
    }).then((url) => (url ? overlayMarks(url, marksRef.current, W, H) : null))
  }, [isCover, coverReady, filmW, filmH, previewRatio, coverPost])

  /** 播放态上抛：父级用 true 变 false 判定「用户停下来了」，据此钉一次焦点。封面态不报 */
  useEffect(() => {
    if (isCover) return
    onPlayState?.(playing)
  }, [playing, onPlayState, isCover])

  /** 换面上抛：进/出封面各钉一次焦点（封面态没有播放动作，没人会替它报） */
  useEffect(() => {
    onSurfaceChange?.(isCover ? 'cover' : 'video')
  }, [isCover, onSurfaceChange])

  /** 成片态：把 video 当前帧画进两块 canvas（缩略图裁切铺满，浮窗完整显示） */
  const paintStill = useCallback((): void => {
    const v = videoRef.current
    if (!v || v.readyState < 2 || !v.videoWidth || !v.videoHeight) return
    const paint = (c: HTMLCanvasElement | null, contain: boolean): void => {
      if (!c) return
      const ctx = c.getContext('2d')
      if (!ctx) return
      try {
        const scale = contain
          ? Math.min(c.width / v.videoWidth, c.height / v.videoHeight)
          : Math.max(c.width / v.videoWidth, c.height / v.videoHeight)
        const dw = v.videoWidth * scale
        const dh = v.videoHeight * scale
        ctx.fillStyle = '#000'
        ctx.fillRect(0, 0, c.width, c.height)
        ctx.drawImage(v, (c.width - dw) / 2, (c.height - dh) / 2, dw, dh)
      } catch {
        // 跨源画布 / 解码中途：画不出来就算了，拖帧本身不依赖它
      }
    }
    paint(stillRef.current, false)
    paint(popRef.current, true)
  }, [videoRef])

  useEffect(() => {
    if (stillHover) paintStill()
  }, [stillHover, paintStill])

  /** 成片态背景跟随：把当前帧压到 96×54 回传（画布放大后足够），按 ambientFps 节流 */
  const paintAmbient = useCallback((): void => {
    if (!ambientEnabled || !onAmbient) return
    const v = videoRef.current
    if (!v || v.readyState < 2 || !v.videoWidth || !v.videoHeight) return
    const now = performance.now()
    if (now - lastAmbientAt.current < 1000 / ambientFps) return
    lastAmbientAt.current = now
    let c = ambientCanvas.current
    if (!c) {
      c = document.createElement('canvas')
      c.width = 96
      c.height = 54
      ambientCanvas.current = c
    }
    const ctx = c.getContext('2d')
    if (!ctx) return
    try {
      const s = Math.max(96 / v.videoWidth, 54 / v.videoHeight)
      const dw = v.videoWidth * s
      const dh = v.videoHeight * s
      ctx.drawImage(v, (96 - dw) / 2, (54 - dh) / 2, dw, dh)
      onAmbient(c.toDataURL('image/jpeg', 0.6))
    } catch {
      // 跨源 / 解码中途抓不到：保留上一帧氛围，不影响播放
    }
  }, [ambientEnabled, ambientFps, onAmbient, videoRef])

  // 切到成片 / 刚开开关时视频常是暂停的：先抓一张，别等开播才出氛围底
  useEffect(() => {
    if (ambientEnabled && !isPreview) paintAmbient()
  }, [ambientEnabled, isPreview, paintAmbient])

  /**
   * 成片态背景跟随的驱动：按视频帧取样。
   * `onTimeUpdate` 只有约 4Hz（HTML 规范给的粒度），照它取样背景就是一顿一顿的；
   * requestVideoFrameCallback 每解出一帧才回调一次，天然与成片同帧率，没有就退回 rAF。
   */
  useEffect(() => {
    if (!ambientEnabled || isPreview || !videoPlaying) return
    const v = videoRef.current as
      | (HTMLVideoElement & {
          requestVideoFrameCallback?: (cb: () => void) => number
          cancelVideoFrameCallback?: (id: number) => void
        })
      | null
    if (!v) return
    let raf = 0
    let handle = 0
    const tick = (): void => {
      paintAmbient()
      if (typeof v.requestVideoFrameCallback === 'function')
        handle = v.requestVideoFrameCallback(tick)
      else raf = requestAnimationFrame(tick)
    }
    if (typeof v.requestVideoFrameCallback === 'function')
      handle = v.requestVideoFrameCallback(tick)
    else raf = requestAnimationFrame(tick)
    return () => {
      if (raf) cancelAnimationFrame(raf)
      if (handle) v.cancelVideoFrameCallback?.(handle)
    }
  }, [ambientEnabled, isPreview, videoPlaying, paintAmbient, videoRef])

  /** 音量落到当前路：成片写 video，预览发桥指令（桥再写页面里 preview.js 的 audio） */
  useEffect(() => {
    const v = videoRef.current
    if (v) {
      v.volume = volume
      v.muted = muted
    }
    if (isPreview && previewReady) post({ cmd: 'volume', v: volume, muted })
  }, [videoRef, volume, muted, isPreview, previewReady, post])

  useEffect(() => {
    const onFs = (): void => setFullscreen(document.fullscreenElement === panelRef.current)
    document.addEventListener('fullscreenchange', onFs)
    return () => document.removeEventListener('fullscreenchange', onFs)
  }, [])

  const changeVolume = (v: number): void => {
    setVolume(v)
    if (v > 0) setMuted(false)
  }

  const toggleMute = (): void => setMuted((m) => !m)

  /** 全屏整块面板（而不是只放画面）：控制条跟着留在屏内，Esc 仍可退出 */
  const toggleFullscreen = (): void => {
    if (document.fullscreenElement) {
      void document.exitFullscreen()
      return
    }
    void panelRef.current?.requestFullscreen()
  }

  const togglePlay = (): void => {
    // 封面是静态图：空格 / 点画面都不该让隐藏的 video 在后台偷偷播起来
    if (isCover) return
    if (isPreview) {
      if (!previewReady) return
      // 读意图 ref 而不是 state：桥回报与乐观更新可能差一帧，连点两下不能发错指令
      const next = !wantPlay.current
      wantPlay.current = next
      post({ cmd: next ? 'play' : 'pause' })
      setPreviewPlaying(next)
      return
    }
    const v = videoRef.current
    if (!v) return
    if (v.paused) void v.play().catch(() => undefined)
    else v.pause()
  }

  const stepFrame = (dir: 1 | -1): void => {
    if (isPreview) {
      wantPlay.current = false
      post({ cmd: 'step', dir })
      return
    }
    const v = videoRef.current
    if (!v || !total) return
    v.pause()
    v.currentTime = Math.max(0, Math.min(total, v.currentTime + dir / 30))
  }

  /** 把最新的命令面回填给父级：每次渲染都刷新，闭包永远是新的（键盘快捷键与焦点上报靠它） */
  useEffect(() => {
    if (apiRef)
      apiRef.current = {
        togglePlay,
        stepFrame,
        captureFrame,
        captureCover,
        surfaceNow: () => (isCover ? 'cover' : 'video')
      }
  })

  /** 拖进度条 = 拖动即暂停，松手停在落点：两路行为一致，拖完按钮永远显示「播放」 */
  const scrub = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (total <= 0) return
    const r = e.currentTarget.getBoundingClientRect()
    if (r.width <= 0) return
    const ratioPos = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width))
    if (isPreview) {
      wantPlay.current = false
      post({ cmd: 'pause' })
      setPreviewPlaying(false)
    } else {
      videoRef.current?.pause()
    }
    onSeek(ratioPos * total)
  }

  /**
   * 标记：静态封面上「这里」只能靠坐标说清，所以点一下就是一条证据。
   *
   * 交互两档（不设模式开关，靠位移自己判断，少一次选择）：
   * - 单击 = 点标记（指位置：「这个字太小」）
   * - 按住拖 = 框标记（圈范围：「这块太挤」）
   *
   * 坐标一律先落到**画面框**里再归一化：落在黑边上的点击直接忽略——
   * 黑边不属于封面内容，记下来只会让 AI 去改一块根本不存在的区域。
   */
  const onMarkDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (!isCover) return
    // 拖拽模式：只平移画面，绝不产生标记（两个动作在同一块画面上，必须互斥）
    if (coverTool === 'pan') {
      const v = coverView.current
      if (v.zoom <= 1.001) return
      e.currentTarget.setPointerCapture(e.pointerId)
      panDrag.current = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        panX: v.panX,
        panY: v.panY
      }
      setPanning(true)
      return
    }
    const el = stageRef.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const x = e.clientX - r.left
    const y = e.clientY - r.top
    const film = filmRectNow()
    if (x < film.x || x > film.x + film.w || y < film.y || y > film.y + film.h) return
    e.currentTarget.setPointerCapture(e.pointerId)
    markDrag.current = { id: e.pointerId, x, y }
    setDrawing({ x0: x, y0: y, x1: x, y1: y })
  }

  const onMarkMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    const pan = panDrag.current
    if (pan && pan.id === e.pointerId) {
      applyCoverView(
        coverView.current.zoom,
        pan.panX + (e.clientX - pan.x),
        pan.panY + (e.clientY - pan.y)
      )
      return
    }
    const p = markDrag.current
    if (!p || p.id !== e.pointerId) return
    const el = stageRef.current
    if (!el) return
    const r = el.getBoundingClientRect()
    setDrawing({ x0: p.x, y0: p.y, x1: e.clientX - r.left, y1: e.clientY - r.top })
  }

  const onMarkUp = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (panDrag.current) {
      panDrag.current = null
      setPanning(false)
      return
    }
    const p = markDrag.current
    if (!p) return
    markDrag.current = null
    setDrawing(null)
    const el = stageRef.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const x1 = e.clientX - r.left
    const y1 = e.clientY - r.top
    const film = filmRectNow()
    if (film.w <= 0 || film.h <= 0) return
    const clamp = (v: number): number => Math.max(0, Math.min(1, v))
    const dx = x1 - p.x
    const dy = y1 - p.y
    markSeq.current += 1
    const id = `m${markSeq.current}`
    const next: CoverMark =
      Math.abs(dx) > 10 && Math.abs(dy) > 10
        ? {
            id,
            x: clamp((Math.min(p.x, x1) - film.x) / film.w),
            y: clamp((Math.min(p.y, y1) - film.y) / film.h),
            w: clamp(Math.abs(dx) / film.w),
            h: clamp(Math.abs(dy) / film.h)
          }
        : {
            id,
            x: clamp((p.x - film.x) / film.w),
            y: clamp((p.y - film.y) / film.h)
          }
    // ref 是唯一真源，state 只是渲染镜像：抓帧（captureCover）要读到"此刻最新的那组"，
    // 而它不该因为 marks 变化重建；顺带避免在 setState 的 updater 里做副作用。
    const nextMarks = [...marksRef.current, next]
    marksRef.current = nextMarks
    setMarks(nextMarks)
    onCoverMarks?.(nextMarks)
  }

  const removeMark = (id: string): void => {
    const nextMarks = marksRef.current.filter((m) => m.id !== id)
    marksRef.current = nextMarks
    setMarks(nextMarks)
    onCoverMarks?.(nextMarks)
  }

  const clearMarks = (): void => {
    marksRef.current = []
    setMarks([])
    onCoverMarks?.([])
  }

  /** 画面与缩略图浮窗共用这一个拖源（拖住画面即「拖这一帧」）：text/plain 兜底是合法 token，双保险 */
  const startFrameDrag = (e: React.DragEvent): void => {
    if (!frameDrag) {
      e.preventDefault()
      return
    }
    const payload: FrameDragPayload = {
      sec: Math.max(0, Number(frameDrag.sec.toFixed(2))),
      shotId: frameDrag.shotId
    }
    e.dataTransfer.setData(FRAME_DRAG_MIME, JSON.stringify(payload))
    e.dataTransfer.setData('text/plain', frameDragText(payload))
    e.dataTransfer.effectAllowed = 'copy'
    if (isPreview) {
      const img = stillImgRef.current
      if (img) e.dataTransfer.setDragImage(img, 24, 14)
      return
    }
    paintStill()
    if (stillRef.current) e.dataTransfer.setDragImage(stillRef.current, 24, 14)
  }

  const canPlay = isPreview ? previewReady : showVideo
  /** 本地重载序号：只换 iframe 的 src，不用惊动 StudioPage 的 previewEpoch */
  const frameSrc = previewUrl ? `${previewUrl}&r=${reloadSeq}` : null
  /**
   * 封面页地址就是父级给的 coverUrl，版本号在 v 上（封面自己的纪元）。
   *
   * 不要再拼出图戳记：出图（产物 PNG）变化不该让画面重载一次——画面是 cover.js 现画的，
   * 源码没变就没必要重跑整页；而「AI 改完立刻看到新的一张」由 v 负责。
   */
  const coverSrc = coverUrl
  /**
   * 封面 iframe 的尺寸与位移：**放大是真改像素，不是 scale 一张小图**。
   * iframe 宽高 = 预览区 × 倍率，封面页收到 resize 后按这个尺寸重排重画，
   * 所以 4 倍时字距与描边是重新算出来的，而不是糊成一团。
   * 首帧还没量到容器尺寸时退回 inset-0，避免出现 1px 宽的怪图。
   */
  const coverSized = isCover && stageSize.w > 0 && stageSize.h > 0
  const coverFrameStyle = coverSized
    ? {
        left: 0,
        top: 0,
        width: `${Math.round(stageSize.w * coverZoom)}px`,
        height: `${Math.round(stageSize.h * coverZoom)}px`,
        transform: `translate3d(${coverPan.x}px, ${coverPan.y}px, 0)`,
        transformOrigin: '0 0'
      }
    : undefined
  const volumePct = muted ? 0 : Math.round(volume * 100)
  const emptyHint = isPreview
    ? (previewErr ?? '预览页还没就绪（技能工程可能还在生成）')
    : broken
      ? '成片读不出来（文件可能被覆盖或还没写完）'
      : '还没有成片'

  return (
    <section
      ref={panelRef}
      className="monitor-panel flex h-full min-h-0 flex-col gap-2 rounded-lg card-glass p-3"
    >
      <h2 className="flex shrink-0 items-center gap-1.5 text-sm font-medium text-muted-foreground">
        <IconPlayerPlay size={15} stroke={1.8} /> 监视器
        {previewUrl && (
          <span className="ml-2 flex overflow-hidden rounded border text-[10px]">
            <button
              type="button"
              onClick={() => switchMode('preview')}
              className={`px-1.5 py-0.5 transition-colors ${
                isPreview ? 'bg-accent font-medium text-accent-foreground' : 'hover:bg-accent/60'
              }`}
              data-testid="monitor-mode-preview"
            >
              预览
            </button>
            <button
              type="button"
              onClick={() => switchMode('video')}
              className={`px-1.5 py-0.5 transition-colors ${
                !isPreview && !isCover
                  ? 'bg-accent font-medium text-accent-foreground'
                  : 'hover:bg-accent/60'
              }`}
              data-testid="monitor-mode-video"
            >
              成片
            </button>
            {coverUrl && (
              <button
                type="button"
                onClick={() => switchMode('cover')}
                className={`px-1.5 py-0.5 transition-colors ${
                  isCover ? 'bg-accent font-medium text-accent-foreground' : 'hover:bg-accent/60'
                }`}
                data-testid="monitor-mode-cover"
              >
                封面
              </button>
            )}
          </span>
        )}
        {onSizeInfo && (
          <button
            type="button"
            onClick={onSizeInfo}
            className="ml-auto shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            title="画幅已锁定：换横竖屏不是裁切，要复制成新工程让 AI 按新画幅重新排版"
            aria-label="出片画幅说明"
            data-testid="monitor-size-info"
          >
            <span className="font-display">{filmSizeLabel}</span> · 画幅已锁定
          </button>
        )}
      </h2>

      <div
        ref={stageRef}
        className="monitor-stage relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-md bg-black/80"
      >
        {/* 预览 iframe 常驻挂载（切到成片也不卸载）：重载一次要重跑整页，切来切去会一直闪。
            挂载时机由 frameMounted 把关（容器量到真实尺寸才给地址），原因见上面那段注释；
            隐藏用 visibility 不用 display:none——隐藏态也要保留布局尺寸。
            allow="autoplay" 是必须的：播放键在父窗口，指令经 postMessage 进 iframe，
            用户手势不会跟着过去；不授权 Chromium 会以 NotAllowedError 拒掉 audio.play()，
            preview.js 据此 fail() 后 play() 永久失效，画面停在 0 秒黑帧。 */}
        {previewUrl && frameMounted && (
          <iframe
            ref={iframeRef}
            src={frameSrc ?? undefined}
            title="技能工程实时预览"
            sandbox="allow-scripts allow-same-origin"
            allow="autoplay"
            className={
              isPreview
                ? 'absolute inset-0 h-full w-full border-0'
                : 'pointer-events-none invisible absolute inset-0 h-full w-full border-0'
            }
            data-testid="monitor-preview-frame"
            onLoad={() => {
              // 新页面从这一刻起算宽限：别让上一段桥的静默时长立刻触发看门狗
              lastBridgeAt.current = performance.now()
              setPreviewReady(false)
              setPreviewErr(null)
              post({ cmd: 'seek', t: lastTime.current })
            }}
          />
        )}
        {/* 封面 iframe：同样常驻挂载（卸载再挂要重跑字体与首帧）。封面页只有一张静态画布，
            所以不需要 allow="autoplay"——它没有音频，也永远不播。 */}
        {coverUrl && frameMounted && (
          <iframe
            ref={coverFrameRef}
            src={coverSrc ?? undefined}
            title="视频封面（静态）"
            sandbox="allow-scripts allow-same-origin"
            style={coverFrameStyle}
            className={`absolute border-0 ${
              coverSized
                ? ''
                : isCover
                  ? 'inset-0 h-full w-full'
                  : 'pointer-events-none invisible inset-0 h-full w-full'
            }`}
            data-testid="monitor-cover-frame"
            onLoad={() => {
              setCoverReady(false)
              setCoverErr(null)
            }}
          />
        )}
        {/* 载入遮罩：预览页报到 ready 之前只有一块黑底，别让人对着空框猜是不是坏了。
            不设固定时长——ready 就淡出，慢就一直在原地，失败时把原因留在屏幕上。
            盖在 iframe 之上但 pointer-events-none：加载中点到画面照样能播，不会变成死区。 */}
        <div
          aria-hidden={previewReady}
          className={`pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/85 px-8 text-center transition-opacity duration-300 ${
            isPreview && !previewReady ? 'opacity-100' : 'opacity-0'
          }`}
          data-testid="monitor-loading"
        >
          <IconMovie
            size={30}
            stroke={1.3}
            className={`text-muted-foreground ${previewErr ? '' : 'animate-pulse'}`}
          />
          <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
            {previewErr ??
              (previewSlow
                ? frameMounted
                  ? '预览页迟迟没回应：画面脚本没跑起来，或工程素材还没准备好。点下面重载一次。'
                  : '预览区还没量到尺寸，画面没能开始加载。点下面重载一次。'
                : frameMounted
                  ? '正在载入画面…'
                  : '正在准备画面区域…')}
          </p>
          {!previewErr && !previewSlow && (
            <p className="text-[10px] text-muted-foreground/60">
              首次进工程要读时间轴与素材，通常几秒
            </p>
          )}
          {isPreview && !previewReady && (
            <button
              type="button"
              className="pointer-events-auto rounded border border-white/20 px-2.5 py-1 text-[11px] text-foreground transition-colors hover:bg-white/10"
              onClick={() => {
                setPreviewSlow(false)
                setPreviewReady(false)
                setPreviewErr(null)
                autoReloads.current = 0
                lastBridgeAt.current = performance.now()
                setReloadSeq((n) => n + 1)
              }}
            >
              重新载入预览
            </button>
          )}
        </div>
        {/* 封面遮罩：封面页只画一张图，正常 1 秒内 ready；没 ready 就把原因留在屏幕上。
            老工程没有 cover.html 时「封面」按钮根本不出现，走不到这里。 */}
        <div
          aria-hidden={coverReady}
          className={`pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-black/85 px-8 text-center transition-opacity duration-300 ${
            isCover && !coverReady ? 'opacity-100' : 'opacity-0'
          }`}
          data-testid="monitor-cover-loading"
        >
          <IconPhoto
            size={30}
            stroke={1.3}
            className={coverErr ? 'text-muted-foreground' : 'animate-pulse text-muted-foreground'}
          />
          <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
            {coverErr ?? '正在载入封面…'}
          </p>
        </div>
        <video
          ref={videoRef}
          src={src ?? undefined}
          poster={poster ?? undefined}
          crossOrigin="anonymous"
          preload="metadata"
          playsInline
          draggable={false}
          className={
            !isPreview && !isCover && showVideo ? 'max-h-full max-w-full select-none' : 'hidden'
          }
          onLoadedMetadata={(e) => {
            const v = e.currentTarget
            onDuration(v.duration)
            if (v.videoWidth > 0 && v.videoHeight > 0) setVideoRatio(v.videoWidth / v.videoHeight)
          }}
          onLoadedData={() => {
            paintStill()
            paintAmbient()
          }}
          onSeeked={() => {
            paintStill()
            paintAmbient()
          }}
          onTimeUpdate={(e) => {
            lastTime.current = e.currentTarget.currentTime
            onTimeChange(e.currentTarget.currentTime)
            paintStill()
            paintAmbient()
          }}
          onPlay={() => {
            wasPlaying.current = true
            setVideoPlaying(true)
          }}
          onPause={() => {
            wasPlaying.current = false
            setVideoPlaying(false)
          }}
          onError={() => setBroken(true)}
        />

        {isCover ? (
          /* 封面态：整块画面就是标记区。单击打点、按住拖框，标记随封面一起交给 AI。 */
          <div
            className={`absolute inset-0 z-10 touch-none ${
              coverTool === 'pan'
                ? coverZoom > 1.001
                  ? panning
                    ? 'cursor-grabbing'
                    : 'cursor-grab'
                  : 'cursor-default'
                : 'cursor-crosshair'
            }`}
            onPointerDown={onMarkDown}
            onPointerMove={onMarkMove}
            onPointerUp={onMarkUp}
            onPointerCancel={onMarkUp}
            onDoubleClick={coverTool === 'pan' ? () => applyCoverView(1, 0, 0) : undefined}
            title={
              coverTool === 'pan'
                ? '拖拽模式：按住画面平移；滚轮缩放；双击回到整张'
                : '标记模式：单击标记一个位置，按住拖可圈出一块；标记会跟着封面一起交给 AI。点标记本身可移除'
            }
            data-testid="monitor-cover-marks"
          >
            {marks.map((m, i) => {
              const left = filmBox.x + m.x * filmBox.w
              const top = filmBox.y + m.y * filmBox.h
              if (m.w && m.h) {
                return (
                  <div
                    key={m.id}
                    role="button"
                    tabIndex={-1}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => removeMark(m.id)}
                    title="点一下移除这个标记"
                    className="absolute cursor-pointer rounded-sm border-2 border-primary bg-primary/15"
                    style={{ left, top, width: m.w * filmBox.w, height: m.h * filmBox.h }}
                  >
                    <span className="absolute -left-2.5 -top-2.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-medium text-primary-foreground">
                      {i + 1}
                    </span>
                  </div>
                )
              }
              return (
                <div
                  key={m.id}
                  role="button"
                  tabIndex={-1}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => removeMark(m.id)}
                  title="点一下移除这个标记"
                  className="absolute -translate-x-1/2 -translate-y-1/2 cursor-pointer"
                  style={{ left, top }}
                >
                  <span className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-primary bg-primary/80 text-[11px] font-medium text-primary-foreground shadow">
                    {i + 1}
                  </span>
                </div>
              )
            })}
            {drawing && (
              <div
                className="pointer-events-none absolute border border-dashed border-primary bg-primary/10"
                style={{
                  left: Math.min(drawing.x0, drawing.x1),
                  top: Math.min(drawing.y0, drawing.y1),
                  width: Math.abs(drawing.x1 - drawing.x0),
                  height: Math.abs(drawing.y1 - drawing.y0)
                }}
              />
            )}
          </div>
        ) : isPreview ? (
          <div
            draggable={Boolean(frameDrag)}
            onDragStart={startFrameDrag}
            onClick={togglePlay}
            title="按住画面拖到指令框 = 把这一帧交给 AI；单击播放 / 暂停"
            data-testid="monitor-frame-drag"
            className="absolute inset-0 cursor-grab active:cursor-grabbing"
          />
        ) : showVideo ? (
          <div
            draggable={Boolean(frameDrag)}
            onDragStart={startFrameDrag}
            onClick={togglePlay}
            title="按住画面拖到指令框 = 把这一帧交给 AI；单击播放 / 暂停"
            data-testid="monitor-frame-drag"
            className="absolute inset-0 cursor-grab active:cursor-grabbing"
          />
        ) : (
          <div className="flex flex-col items-center gap-2 px-6 text-center text-xs text-muted-foreground">
            <IconMovie size={28} stroke={1.3} />
            <p className="leading-relaxed">
              {emptyHint}
              <br />
              预览不用出片：AI 改完源码，画面会在这里自己变。
            </p>
          </div>
        )}
        {/* 封面态的两层纯装饰：相纸细边（告诉人「这是一张静帧，不是播放中的画面」）
            与一次快门（进出封面时闪一下）。都只碰 opacity / transform，不挂 filter。 */}
        {isCover && <div key={`matte-${flashKey}`} className="cover-matte" aria-hidden />}
        {flashKey > 0 && <div key={`flash-${flashKey}`} className="monitor-shutter" aria-hidden />}
        {celebrateKey > 0 && celebrateKey !== clapDone && (
          <div
            key={celebrateKey}
            className="clapper-burst"
            data-testid="monitor-clapper"
            onAnimationEnd={(e) => {
              if (e.animationName === 'clap-veil') setClapDone(celebrateKey)
            }}
          >
            <div className="clapper-board">
              <div className="clapper-stick" />
              <div className="clapper-slate">
                <span className="font-display text-sm tracking-wide text-primary">TAKE ONE</span>
                <span className="text-[10px] text-muted-foreground">出片成功</span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 自绘控制条：缩略图 / 播放 / 逐帧 / 进度 / 时间，不依赖原生 controls。
          封面是静态图，没有播放头可拖，整条换成标记工具（见下）。 */}
      <div className={isCover ? 'hidden' : 'flex shrink-0 items-center gap-2'}>
        <div
          className="relative shrink-0"
          onMouseEnter={() => setStillHover(true)}
          onMouseLeave={() => setStillHover(false)}
          data-testid="monitor-still-wrap"
        >
          {isPreview ? (
            still ? (
              <img
                ref={stillImgRef}
                src={still}
                alt="当前帧缩略图"
                title="移上来放大看这一帧"
                className="h-7 w-12 shrink-0 rounded border border-border bg-black object-cover"
              />
            ) : (
              <div className="h-7 w-12 shrink-0 rounded border border-border bg-black" />
            )
          ) : (
            <canvas
              ref={stillRef}
              width={160}
              height={90}
              aria-label="当前帧缩略图"
              title="移上来放大看这一帧"
              className="h-7 w-12 shrink-0 rounded border border-border bg-black object-cover transition-colors hover:border-primary"
            />
          )}
          {stillHover && (
            <div
              className="absolute bottom-full left-0 z-50 pb-2"
              data-testid="monitor-still-popover"
            >
              <div
                draggable={Boolean(frameDrag)}
                onDragStart={startFrameDrag}
                className={`w-72 max-w-[calc(100vw-2rem)] rounded-lg border bg-card p-2 shadow-2xl ${
                  frameDrag ? 'cursor-grab active:cursor-grabbing' : ''
                }`}
              >
                {isPreview ? (
                  popSnap ? (
                    <img
                      ref={popImgRef}
                      src={popSnap}
                      alt="当前帧放大预览"
                      data-testid="monitor-still-popover-canvas"
                      className="mx-auto block rounded bg-black"
                      style={{ maxWidth: popDrawW, maxHeight: popH }}
                    />
                  ) : (
                    <div className="flex h-[120px] items-center justify-center rounded bg-black/80 text-[11px] text-muted-foreground">
                      正在抓这一帧…
                    </div>
                  )
                ) : showVideo ? (
                  <canvas
                    ref={popRef}
                    width={popDrawW * 2}
                    height={popH * 2}
                    style={{ width: popDrawW, height: popH }}
                    aria-label="当前帧放大预览"
                    data-testid="monitor-still-popover-canvas"
                    className="mx-auto block rounded bg-black"
                  />
                ) : (
                  <div className="flex h-[120px] items-center justify-center rounded bg-black/80 px-4 text-center text-[11px] leading-relaxed text-muted-foreground">
                    还没有画面：生成技能工程后预览会出现在这里
                  </div>
                )}
                <div className="mt-1.5 flex items-center gap-1.5 text-[11px]">
                  <span className="timecode shrink-0 font-display tabular-nums text-foreground">
                    {fmtSec(nowSec)}
                  </span>
                  <span className="truncate text-muted-foreground">
                    {frameDrag?.shotId ? `镜头 ${frameDrag.shotId}` : '当前帧'}
                  </span>
                </div>
                <p className="mt-0.5 text-[10px] leading-snug text-muted-foreground">
                  放大预览 · 按住画面或这里拖到指令框，就能点名这一帧
                </p>
              </div>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={togglePlay}
          disabled={!canPlay}
          aria-label={playing ? '暂停' : '播放'}
          title={playing ? '暂停（空格）' : '播放（空格；← / → 走一秒）'}
          className="rounded-md border p-1 text-muted-foreground transition-colors hover:border-primary hover:text-foreground disabled:opacity-40"
        >
          {playing ? <IconPlayerPause size={14} /> : <IconPlayerPlay size={14} />}
        </button>
        <button
          type="button"
          onClick={() => stepFrame(-1)}
          disabled={!canPlay}
          aria-label="上一帧"
          title="上一帧（Shift + ←）"
          className="rounded-md border p-1 text-muted-foreground transition-colors hover:border-primary hover:text-foreground disabled:opacity-40"
        >
          <IconChevronLeft size={13} />
        </button>
        <button
          type="button"
          onClick={() => stepFrame(1)}
          disabled={!canPlay}
          aria-label="下一帧"
          title="下一帧（Shift + →）"
          className="rounded-md border p-1 text-muted-foreground transition-colors hover:border-primary hover:text-foreground disabled:opacity-40"
        >
          <IconChevronRight size={13} />
        </button>
        <div
          role="slider"
          aria-label="播放进度"
          title="拖动调播放头；← / → 走一秒，Shift + ←/→ 逐帧"
          aria-valuemin={0}
          aria-valuemax={Math.round(total)}
          aria-valuenow={Math.round(nowSec)}
          tabIndex={-1}
          onPointerDown={(e) => {
            if (total <= 0) return
            e.currentTarget.setPointerCapture(e.pointerId)
            scrub(e)
          }}
          onPointerMove={(e) => {
            if (total > 0 && (e.buttons & 1) === 1) scrub(e)
          }}
          className="relative h-2 min-w-0 flex-1 cursor-pointer touch-none rounded-full bg-muted"
        >
          <div
            className="absolute inset-y-0 left-0 rounded-full bg-primary/70"
            style={{ width: `${pct}%` }}
          />
          <div
            className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary"
            style={{ left: `${pct}%` }}
          />
        </div>
        <span className="timecode shrink-0 font-display text-[10px] tabular-nums text-muted-foreground">
          {total > 0 ? `${fmtSec(nowSec)} / ${fmtSec(total)}` : '-- / --'}
        </span>
        <button
          type="button"
          onClick={toggleMute}
          disabled={!canPlay}
          aria-label={muted ? '取消静音' : '静音'}
          title={muted ? '取消静音' : '静音'}
          data-testid="monitor-mute"
          className="rounded-md border p-1 text-muted-foreground transition-colors hover:border-primary hover:text-foreground disabled:opacity-40"
        >
          {muted || volume === 0 ? (
            <IconVolumeOff size={14} stroke={1.8} />
          ) : (
            <IconVolume size={14} stroke={1.8} />
          )}
        </button>
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={volumePct}
          onChange={(e) => changeVolume(Number(e.target.value) / 100)}
          disabled={!canPlay}
          aria-label="音量"
          title="音量"
          data-testid="monitor-volume"
          className="range-slider w-16 shrink-0"
          style={{ '--range-fill': `${volumePct}%` } as CSSProperties}
        />
        <button
          type="button"
          onClick={toggleFullscreen}
          disabled={!canPlay}
          aria-label={fullscreen ? '退出全屏' : '全屏'}
          title={fullscreen ? '退出全屏（Esc）' : '全屏'}
          data-testid="monitor-fullscreen"
          className="rounded-md border p-1 text-muted-foreground transition-colors hover:border-primary hover:text-foreground disabled:opacity-40"
        >
          {fullscreen ? (
            <IconArrowsMinimize size={14} stroke={1.8} />
          ) : (
            <IconArrowsMaximize size={14} stroke={1.8} />
          )}
        </button>
      </div>

      {/* 封面工具条：只有「标记」这一个动作。静态画面上没有播放头可拖，
          所以要给的是「我指的是哪一块」的证据，而不是播放控制。 */}
      {isCover && (
        <div
          className="flex shrink-0 flex-wrap items-center gap-2 text-[11px] text-muted-foreground"
          data-testid="monitor-cover-bar"
        >
          {/* 标记 / 拖拽 二选一：同一块画面上不能同时「点下去打标记」和「按住拖画面」，
              所以给一个显式开关，而不是靠修饰键——这个窗口里空格是播放键，没人会去记 Shift。 */}
          <div
            className="flex shrink-0 overflow-hidden rounded border"
            role="group"
            aria-label="封面工具"
          >
            <button
              type="button"
              onClick={() => setCoverTool('mark')}
              aria-pressed={coverTool === 'mark'}
              title="标记模式：单击打点、按住拖框，标记随封面一起交给 AI"
              className={`px-1.5 py-0.5 transition-colors ${
                coverTool === 'mark'
                  ? 'bg-accent font-medium text-accent-foreground'
                  : 'hover:bg-accent/60'
              }`}
              data-testid="monitor-cover-tool-mark"
            >
              标记
            </button>
            <button
              type="button"
              onClick={() => setCoverTool('pan')}
              aria-pressed={coverTool === 'pan'}
              title="拖拽模式：放大后按住画面平移（滚轮缩放，双击回到整张）"
              className={`px-1.5 py-0.5 transition-colors ${
                coverTool === 'pan'
                  ? 'bg-accent font-medium text-accent-foreground'
                  : 'hover:bg-accent/60'
              }`}
              data-testid="monitor-cover-tool-pan"
            >
              拖拽
            </button>
          </div>
          <span className="tabular-nums" data-testid="monitor-cover-zoom">
            {Math.round(coverZoom * 100)}%
          </span>
          {coverZoom > 1.001 && (
            <button
              type="button"
              onClick={() => applyCoverView(1, 0, 0)}
              className="rounded border px-1.5 py-0.5 transition-colors hover:border-primary hover:text-foreground"
              title="回到整张（也可以双击画面）"
              data-testid="monitor-cover-fit"
            >
              适应
            </button>
          )}
          <span className="tabular-nums">
            {marks.length > 0 ? `${marks.length} 个标记` : '还没有标记'}
          </span>
          {marks.length > 0 && (
            <button
              type="button"
              onClick={clearMarks}
              className="rounded border px-1.5 py-0.5 transition-colors hover:border-primary hover:text-foreground"
              data-testid="monitor-cover-clear"
            >
              清空标记
            </button>
          )}
          <span
            className={`ml-auto max-w-[50%] truncate text-[10px] ${
              coverError && !coverErr ? 'text-destructive' : 'text-muted-foreground/70'
            }`}
            title={coverError ?? undefined}
            data-testid="monitor-cover-state"
          >
            {coverErr ??
              (coverReady
                ? coverError
                  ? `出图失败：${coverError}`
                  : coverStamp
                    ? '已同步到工程卡面'
                    : '封面已就绪'
                : '封面载入中…')}
          </span>
        </div>
      )}

      <div className="flex shrink-0 items-center gap-2 text-[11px] text-muted-foreground">
        {isPreview && audioError && (
          <span className="text-destructive" title={audioError}>
            自动混音失败：{audioError}
          </span>
        )}
        <span className="mr-auto">
          {isCover
            ? coverTool === 'pan'
              ? '拖拽模式：滚轮放大 → 按住画面平移；双击或「适应」回到整张'
              : '标记模式：单击打点、按住拖框；滚轮可放大看细节，标记会随封面交给 AI'
            : isPreview
              ? '可拖动画面预览至指令框'
              : '按住画面拖到指令框 = 点名这一帧；拖时间轴条块 = 点名镜头或旁白'}
        </span>
      </div>
    </section>
  )
}
