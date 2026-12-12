/**
 * 编辑器背景跟随画面：把当前帧铺满整窗当氛围底。
 *
 * 旧做法是「整窗元素挂 background-image + filter: blur(48px)」。每换一帧，光栅线程就要
 * 重新模糊约 200 万像素、还要重新解码一张 dataURL 图，代价高到只能 1s 刷一次——人看到的
 * 就是背景一格一格跳。这里换成让画布自己「先糊再放大」：
 *
 *   源帧 → 20 像素宽的中间画布（双线性下采样本身就是一次廉价模糊）
 *        → 256 像素宽的显示画布（再放大一次，边缘更柔）
 *        → 合成器一次纹理拉伸铺满整窗（GPU 双线性，几乎免费）
 *
 * 每帧要动的像素从 200 万降到一万出头，30Hz 也基本不占成本，于是可以真正跟着画面走。
 * **别在 CSS 里再加 filter: blur()**：那会把整窗模糊重新挂回来，帧率立刻掉回 1Hz。
 *
 * 第二个关键是**不经过 React state**：push() 直接写画布像素。背景跟着画面跑，
 * StudioPage（136 条节拍线的时间轴在它下面）一次都不重渲染。
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef } from 'react'

export interface AmbientHandle {
  /** 推一帧（JPEG / PNG dataURL）；null = 这一帧没抓到，保留上一帧，别让背景闪黑 */
  push: (dataUrl: string | null) => void
  /** 清空（换工程时用）：别把上一个工程的色调留在新工程底下 */
  clear: () => void
}

/** 显示画布的内部像素宽：铺满整窗后只看色块大形，256 已经够，再大纯属浪费 */
const CANVAS_W = 256
/**
 * 中间画布宽：决定「糊」到什么程度。20 是实测出来与原 48px 高斯**同观感**的值——
 * 再大（28 以上）就开始看得清人形，背景会从氛围光变成一张糊照片，抢画面的注意力。
 */
const SMEAR_W = 20

/**
 * scrim 颜色：让面板文字压在氛围底上仍然可读（原 CSS ::after 那层，35% 的页面底色）。
 * 画进同一块画布而不是留一层 DOM —— 独立的一层每帧都会跟着重绘整窗。
 */
function readScrim(): string {
  try {
    const raw = getComputedStyle(document.documentElement).getPropertyValue('--background').trim()
    const p = raw.split(/\s+/)
    // --background 是裸的 "H S% L%" 三段（不含 hsl() 外壳）
    if (p.length === 3) return `hsla(${p[0]}, ${p[1]}, ${p[2]}, 0.35)`
  } catch {
    // 取不到令牌就用中性黑，氛围底始终只是衬底
  }
  return 'rgba(0, 0, 0, 0.35)'
}

/** 把一帧画进显示画布：源 cover 裁切 → 中间画布糊一道 → 放大铺满 → 压 scrim */
function blit(
  view: HTMLCanvasElement,
  smear: HTMLCanvasElement,
  src: CanvasImageSource,
  sw: number,
  sh: number,
  scrim: string
): void {
  const w = view.width
  const h = view.height
  if (!(sw > 0) || !(sh > 0) || w < 2 || h < 2) return
  // 中间画布按窗口比例取小块：宽固定，高跟着走，放大回去才不会变形
  const bh = Math.max(8, Math.round((SMEAR_W * h) / w))
  if (smear.width !== SMEAR_W || smear.height !== bh) {
    smear.width = SMEAR_W
    smear.height = bh
  }
  const sctx = smear.getContext('2d')
  const vctx = view.getContext('2d')
  if (!sctx || !vctx) return
  const s = Math.max(SMEAR_W / sw, bh / sh)
  const dw = sw * s
  const dh = sh * s
  sctx.imageSmoothingQuality = 'high'
  sctx.clearRect(0, 0, SMEAR_W, bh)
  sctx.drawImage(src, (SMEAR_W - dw) / 2, (bh - dh) / 2, dw, dh)
  vctx.imageSmoothingQuality = 'high'
  vctx.drawImage(smear, 0, 0, SMEAR_W, bh, 0, 0, w, h)
  vctx.fillStyle = scrim
  vctx.fillRect(0, 0, w, h)
}

export const AmbientBackdrop = forwardRef<AmbientHandle>(function AmbientBackdrop(_props, ref) {
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const viewRef = useRef<HTMLCanvasElement | null>(null)
  const smearRef = useRef<HTMLCanvasElement | null>(null)
  const imgRef = useRef<HTMLImageElement | null>(null)
  const scrimRef = useRef('rgba(0, 0, 0, 0.35)')
  /** 解码序号：连推几帧时只让最新那帧落笔，落后的解码结果直接丢 */
  const seqRef = useRef(0)

  /** 量一次窗口比例与 scrim 色（换主题 / 拖窗口才需要，不每帧读 computedStyle） */
  const fit = useCallback((): void => {
    const wrap = wrapRef.current
    const view = viewRef.current
    const smear = smearRef.current
    if (!wrap || !view || !smear) return
    const r = wrap.getBoundingClientRect()
    const aspect = r.width > 8 && r.height > 8 ? r.width / r.height : 16 / 9
    const w = CANVAS_W
    const h = Math.max(24, Math.round(CANVAS_W / aspect))
    scrimRef.current = readScrim()
    if (view.width !== w || view.height !== h) {
      // 改内部尺寸会清空画布：下面马上用上一帧重画，免得拖窗口时背景闪空
      view.width = w
      view.height = h
    }
    const img = imgRef.current
    // 尺寸没变也要重画一次：换主题只改 scrim 色，不重画会一直停在旧颜色上
    if (img && img.complete && img.naturalWidth > 0)
      blit(view, smear, img, img.naturalWidth, img.naturalHeight, scrimRef.current)
  }, [])

  useEffect(() => {
    fit()
    const wrap = wrapRef.current
    if (!wrap) return
    const ro = new ResizeObserver(fit)
    ro.observe(wrap)
    // 主题令牌挂在 documentElement 的 style 上：换主题 / 切亮暗要重算 scrim 色
    const mo = new MutationObserver(fit)
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class'] })
    return () => {
      ro.disconnect()
      mo.disconnect()
    }
  }, [fit])

  const push = useCallback((dataUrl: string | null): void => {
    const view = viewRef.current
    const smear = smearRef.current
    if (!view || !smear || !dataUrl) return
    const seq = seqRef.current + 1
    seqRef.current = seq
    const el = imgRef.current ?? new Image()
    imgRef.current = el
    el.onload = (): void => {
      if (seq !== seqRef.current) return
      blit(view, smear, el, el.naturalWidth, el.naturalHeight, scrimRef.current)
      const wrap = wrapRef.current
      if (wrap) wrap.dataset.live = 'true'
    }
    el.src = dataUrl
  }, [])

  const clear = useCallback((): void => {
    seqRef.current += 1
    const img = imgRef.current
    if (img) {
      img.onload = null
      img.removeAttribute('src')
    }
    const view = viewRef.current
    const ctx = view?.getContext('2d')
    if (view && ctx) ctx.clearRect(0, 0, view.width, view.height)
    const wrap = wrapRef.current
    if (wrap) wrap.dataset.live = 'false'
  }, [])

  useImperativeHandle(ref, () => ({ push, clear }), [push, clear])

  return (
    <div ref={wrapRef} className="editor-ambient" aria-hidden="true">
      {/* 中间画布：只做下采样，不上屏（内联 display:none 压过下面那条 100% 宽高的规则） */}
      <canvas ref={smearRef} width={SMEAR_W} height={18} style={{ display: 'none' }} />
      <canvas ref={viewRef} width={CANVAS_W} height={144} />
    </div>
  )
})
