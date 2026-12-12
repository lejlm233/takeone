/**
 * 设置页角色卡的「活立绘」：与官网 02 THE CREW 同一套 WebGL 发丝流动 + 流光、
 * 光尘粒子、鼠标视差与呼吸。只在悬停 / 聚焦 / 选中那一张卡上跑 rAF。
 *
 * 着色器与循环从官网 assets/js/main.js 原样搬来（HAIR_VS / HAIR_FS / initRoleCards），
 * 客户端只改三点：
 * 1. 选中态也算「活」——点开的卡要一直亮着，而不是只在鼠标掠过时亮；
 * 2. 纹理**只**取自 crew-textures.ts 的内联 data URL（同源、origin-clean）：
 *    打包态 renderer 走 file://，用 DOM 里那张 <img> 的 file:// 源上传纹理会被
 *    Chromium 判为跨源而抛 SecurityError。data: 副本由 Vite 构建期从同一张图编码，
 *    所以桌面端打包成片后发丝流动仍然一定生效。其余失败（无 WebGL / shader 编译失败 /
 *    data 解码失败）一律静默降级：静态彩色立绘 + 光尘 + 视差照常，不抛错、不白屏；
 * 3. prefers-reduced-motion 时整个模块不挂载，保留纯 CSS 的静态选中效果。
 *
 * 动画是命令式的：每帧只改 .crew-shift 的 transform / canvas 像素，不触发 React 重渲染。
 */

const HAIR_VS = `
    attribute vec2 aPos;
    varying vec2 vUv;
    void main(){
      vUv = vec2(aPos.x*0.5+0.5, 1.0-(aPos.y*0.5+0.5));
      gl_Position = vec4(aPos,0.0,1.0);
    }`

const HAIR_FS = `
    precision highp float;
    varying vec2 vUv;
    uniform sampler2D uTex;
    uniform sampler2D uMask;
    uniform float uMaskOn;
    uniform float uTime, uWind, uSweep;
    uniform vec3  uTheme;
    uniform float uTint, uGamma, uOutline, uLight;
    uniform vec2  uPx;
    float hash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453123); }
    float noise(vec2 p){
      vec2 i=floor(p), f=fract(p); vec2 u=f*f*(3.0-2.0*f);
      return mix(mix(hash(i),hash(i+vec2(1.,0.)),u.x),
                 mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.,1.)),u.x),u.y);
    }
    void main(){
      // 采样整张纹理，边缘摆动由 clamp 兜住；右侧发梢由容器蒙版渐隐
      vec2 uv = vUv;
      float a0 = texture2D(uTex,uv).a;

      // 半透明像素 = 发丝细边；发丝项不乘纵向衰减：角色卡的头发都在画面上部，
      // 乘上 vert 后权重趋近 0，风再大也看不出摆动
      float strand = (1.0-smoothstep(0.30,0.94,a0)) * smoothstep(0.01,0.16,a0);
      strand      *= 1.0-smoothstep(0.72,1.0,vUv.y);
      float vert   = smoothstep(0.14,0.92,vUv.y);
      float side   = smoothstep(0.06,0.38,abs(vUv.x-0.5));
      vec2  d      = (vUv-vec2(0.46,0.30))/vec2(0.21,0.17);
      float face   = 1.0-exp(-dot(d,d)*1.7);
      float body   = vert*vert*0.13*face;
      // 立绘头发基本是不透明的，只有边缘抗锯齿像素算 strand；再叠一层上半身的体积权重，
      // 让整块头发跟着采样位移，否则只有 1px 边在变、看起来像没动
      float upper  = smoothstep(0.80,0.18,vUv.y);
      float vol    = upper*mix(0.2,1.0,side)*face;
      float procedural = clamp(strand*mix(0.35,1.0,side)*face + body + vol*1.2,0.0,1.0);
      // 有逐图蒙版就以蒙版为准（白 = 允许流动，见 tools/hair-mask-editor.html），
      // 没有就退回上面这套按 alpha 细边 + 上半身体积估出来的近似
      float mask   = mix(procedural, texture2D(uMask,vUv).a, uMaskOn);

      float t     = uTime;
      float gust  = 0.62+0.38*sin(t*0.37+vUv.y*2.1);
      float n     = noise(vec2(vUv.y*4.2,t*0.24));
      float wave  = sin(vUv.y*9.0-t*1.15+n*3.0);
      // uWind 以 100 为基准强度（角色卡 120 / 主页和下载区 130，对应旧口径的 1.2 / 1.3），
      // 位移系数同步缩小 100 倍，wind 才能用整数档位微调而不必纠结小数精度
      vec2  disp  = vec2(wave*0.000105, sin(vUv.y*7.0-t*0.82)*0.000018)*gust;
      disp.x     += (noise(vUv*42.0+t*0.45)-0.5)*0.000030;
      disp       *= mask*uWind;

      vec4 col = texture2D(uTex, clamp(uv+disp,0.0,1.0));

      // 边缘按 alpha 曲线染成主题色：纹理是预乘的，主题色先乘 alpha 再混合
      float edge = 1.0-smoothstep(0.04,0.78,col.a);
      edge = pow(edge,uGamma);
      col.rgb = mix(col.rgb, uTheme*col.a, edge*uTint);

      // 轮廓外侧补一圈主题色（8 邻域采样近似膨胀）
      if(uOutline > 0.001){
        vec2 base = clamp(uv+disp,0.0,1.0);
        vec2 o = uPx*2.5;
        float am = col.a;
        am = max(am, texture2D(uTex,clamp(base+vec2( o.x,0.0),0.0,1.0)).a);
        am = max(am, texture2D(uTex,clamp(base+vec2(-o.x,0.0),0.0,1.0)).a);
        am = max(am, texture2D(uTex,clamp(base+vec2(0.0, o.y),0.0,1.0)).a);
        am = max(am, texture2D(uTex,clamp(base+vec2(0.0,-o.y),0.0,1.0)).a);
        am = max(am, texture2D(uTex,clamp(base+o*vec2( 0.7, 0.7),0.0,1.0)).a);
        am = max(am, texture2D(uTex,clamp(base+o*vec2(-0.7, 0.7),0.0,1.0)).a);
        am = max(am, texture2D(uTex,clamp(base+o*vec2( 0.7,-0.7),0.0,1.0)).a);
        am = max(am, texture2D(uTex,clamp(base+o*vec2(-0.7,-0.7),0.0,1.0)).a);
        float rim = clamp(am-col.a,0.0,1.0)*(1.0-col.a)*uOutline;
        col.rgb += uTheme*rim;
        col.a    = min(1.0, col.a+rim);
      }

      // 很淡的对角流光，只作用在人物像素上，颜色跟随主题色
      float p = fract(t*0.055)*2.0-0.35;
      float s = exp(-pow((vUv.x+vUv.y*0.62-p)*7.0,2.0))*0.12*uSweep;
      col.rgb += uTheme*s*col.a;

      // 左上入射光：越靠左上越亮，冷紫色温，只作用在人物像素上
      float lit  = clamp(1.0-(vUv.x*0.72+vUv.y*1.05),0.0,1.0);
      float wash = pow(lit,2.0)*0.26*uLight;
      col.rgb += vec3(0.72,0.68,1.0)*wash*col.a;
      gl_FragColor = col;
    }`

interface RenderParams {
  wind: number
  sweep: number
  theme: number[]
  tint: number
  gamma: number
  outline: number
  light: number
}

/** 角色卡统一用白色流光、不染色；主题色留给卡底灯光；关掉左上入射光（官网 hero 才开）。
 *  wind 与官网 initRoleCards 同口径（100 为基准）：角色卡 120 / 主页与下载区 130，
 *  对应旧口径 1.2 / 1.3，官网再调档位时测试会比对。 */
const RENDER: RenderParams = {
  wind: 120,
  sweep: 1,
  theme: [1, 1, 1],
  tint: 0,
  gamma: 2.0,
  outline: 0,
  light: 0
}

export interface CrewLiveHandle {
  engage: () => void
  disengage: () => void
  dispose: () => void
}

interface HairGL {
  resize: (w: number, h: number, dpr: number) => void
  render: (t: number, p: RenderParams) => void
}

interface Dust {
  x: number
  y: number
  r: number
  vy: number
  drift: number
  a: number
  ph: number
}

/** 每帧复用的光点贴图，只生成一次 */
function createDustSprite(): HTMLCanvasElement {
  const sprite = document.createElement('canvas')
  sprite.width = 64
  sprite.height = 64
  const sc = sprite.getContext('2d')
  if (sc) {
    const grd = sc.createRadialGradient(32, 32, 0, 32, 32, 32)
    grd.addColorStop(0, 'rgba(255,255,255,1)')
    grd.addColorStop(0.25, 'rgba(226,220,255,.65)')
    grd.addColorStop(1, 'rgba(190,200,255,0)')
    sc.fillStyle = grd
    sc.fillRect(0, 0, 64, 64)
  }
  return sprite
}

/** 有些环境连 getContext('webgl') 都会抛，单独兜一层，别把整张卡带崩 */
function webglContext(canvas: HTMLCanvasElement): WebGLRenderingContext | null {
  try {
    return canvas.getContext('webgl', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: true,
      depth: false
    }) as WebGLRenderingContext | null
  } catch {
    return null
  }
}

/** 立绘纹理 + 着色器；WebGL 不可用或纹理上传被拒都返回 null，页面保留静态图 */
function createHairGL(
  canvas: HTMLCanvasElement,
  source: HTMLImageElement,
  maskUrl?: string
): HairGL | null {
  const gl = webglContext(canvas)
  if (!gl) return null
  const ctx = gl

  function sh(type: number, src: string): WebGLShader | null {
    const s = ctx.createShader(type)
    if (!s) return null
    ctx.shaderSource(s, src)
    ctx.compileShader(s)
    return ctx.getShaderParameter(s, ctx.COMPILE_STATUS) ? s : null
  }

  const vs = sh(ctx.VERTEX_SHADER, HAIR_VS)
  const fs = sh(ctx.FRAGMENT_SHADER, HAIR_FS)
  if (!vs || !fs) return null
  const prog = ctx.createProgram()
  if (!prog) return null
  ctx.attachShader(prog, vs)
  ctx.attachShader(prog, fs)
  ctx.linkProgram(prog)
  if (!ctx.getProgramParameter(prog, ctx.LINK_STATUS)) return null
  ctx.useProgram(prog)

  const buf = ctx.createBuffer()
  ctx.bindBuffer(ctx.ARRAY_BUFFER, buf)
  ctx.bufferData(ctx.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), ctx.STATIC_DRAW)
  const loc = ctx.getAttribLocation(prog, 'aPos')
  ctx.enableVertexAttribArray(loc)
  ctx.vertexAttribPointer(loc, 2, ctx.FLOAT, false, 0, 0)

  const tex = ctx.createTexture()
  ctx.bindTexture(ctx.TEXTURE_2D, tex)
  ctx.pixelStorei(ctx.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
  ctx.pixelStorei(ctx.UNPACK_FLIP_Y_WEBGL, false)
  try {
    ctx.texImage2D(ctx.TEXTURE_2D, 0, ctx.RGBA, ctx.RGBA, ctx.UNSIGNED_BYTE, source)
  } catch {
    return null
  }
  ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_MIN_FILTER, ctx.LINEAR)
  ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_MAG_FILTER, ctx.LINEAR)
  ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_WRAP_S, ctx.CLAMP_TO_EDGE)
  ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_WRAP_T, ctx.CLAMP_TO_EDGE)
  ctx.uniform1i(ctx.getUniformLocation(prog, 'uTex'), 0)
  // 头发蒙版贴到纹理单元 1：先放一张 1x1 全透明，蒙版没加载完 / 这张图还没画蒙版时
  // uMaskOn 保持 0，着色器走程序化近似，不会出现「蒙版没到、整片头发冻结」的中间态
  const maskTex = ctx.createTexture()
  ctx.activeTexture(ctx.TEXTURE1)
  ctx.bindTexture(ctx.TEXTURE_2D, maskTex)
  ctx.texImage2D(
    ctx.TEXTURE_2D,
    0,
    ctx.RGBA,
    1,
    1,
    0,
    ctx.RGBA,
    ctx.UNSIGNED_BYTE,
    new Uint8Array(4)
  )
  ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_MIN_FILTER, ctx.LINEAR)
  ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_MAG_FILTER, ctx.LINEAR)
  ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_WRAP_S, ctx.CLAMP_TO_EDGE)
  ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_WRAP_T, ctx.CLAMP_TO_EDGE)
  ctx.uniform1i(ctx.getUniformLocation(prog, 'uMask'), 1)
  ctx.activeTexture(ctx.TEXTURE0)

  // 蒙版同样是 data URL（crew-textures.ts 的 ?inline 副本），加载完才置 1
  let maskOn = 0
  if (maskUrl) {
    const maskImg = new Image()
    maskImg.onload = (): void => {
      ctx.activeTexture(ctx.TEXTURE1)
      ctx.bindTexture(ctx.TEXTURE_2D, maskTex)
      ctx.texImage2D(ctx.TEXTURE_2D, 0, ctx.RGBA, ctx.RGBA, ctx.UNSIGNED_BYTE, maskImg)
      ctx.activeTexture(ctx.TEXTURE0)
      maskOn = 1
    }
    maskImg.src = maskUrl
  }
  // 用原图像素而非布局宽度：纹理是 new Image() 加载的 data URL，没进 DOM，
  // .width 未定义时仍可能等于渲染宽度，naturalWidth 才是采样步进的准绳。
  const texW = source.naturalWidth || source.width
  const texH = source.naturalHeight || source.height
  ctx.uniform2f(ctx.getUniformLocation(prog, 'uPx'), 1 / texW, 1 / texH)
  ctx.clearColor(0, 0, 0, 0)

  const U = {
    time: ctx.getUniformLocation(prog, 'uTime'),
    wind: ctx.getUniformLocation(prog, 'uWind'),
    sweep: ctx.getUniformLocation(prog, 'uSweep'),
    theme: ctx.getUniformLocation(prog, 'uTheme'),
    tint: ctx.getUniformLocation(prog, 'uTint'),
    gamma: ctx.getUniformLocation(prog, 'uGamma'),
    outline: ctx.getUniformLocation(prog, 'uOutline'),
    light: ctx.getUniformLocation(prog, 'uLight'),
    maskOn: ctx.getUniformLocation(prog, 'uMaskOn')
  }

  return {
    resize(w: number, h: number, dpr: number): void {
      const pw = Math.max(1, Math.round(w * dpr))
      const ph = Math.max(1, Math.round(h * dpr))
      if (canvas.width !== pw || canvas.height !== ph) {
        canvas.width = pw
        canvas.height = ph
      }
      ctx.viewport(0, 0, pw, ph)
    },
    render(t: number, p: RenderParams): void {
      ctx.clear(ctx.COLOR_BUFFER_BIT)
      ctx.uniform1f(U.time, t)
      ctx.uniform1f(U.wind, p.wind)
      ctx.uniform1f(U.sweep, p.sweep)
      ctx.uniform3fv(U.theme, p.theme)
      ctx.uniform1f(U.tint, p.tint)
      ctx.uniform1f(U.gamma, p.gamma)
      ctx.uniform1f(U.outline, p.outline)
      ctx.uniform1f(U.light, p.light)
      ctx.uniform1f(U.maskOn, maskOn)
      ctx.drawArrays(ctx.TRIANGLE_STRIP, 0, 4)
    }
  }
}

/**
 * 给一张角色卡挂上动画。返回 null 表示「这卡只走静态 CSS」：
 * 减少动态效果偏好、DOM 不齐或 2D canvas 不可用。
 * data-live 由这里管理（不写 className），避免 React 重渲染把状态抹掉。
 *
 * @param textureUrl 该角色立绘的 data: URL（见 crew-textures.ts）。绝不能传 file:// 地址，
 *                   否则打包态纹理上传会被跨源策略拦下，发丝流动静默消失。
 * @param maskUrl 该立绘的头发蒙版 data: URL（工具导出的 xxx-hair.webp，同样必须内联）。
 *                缺省/解码失败时着色器退回程序化近似，不会白屏。
 */
export function attachCrewLive(
  card: HTMLElement,
  index: number,
  textureUrl: string,
  maskUrl?: string
): CrewLiveHandle | null {
  if (typeof window === 'undefined') return null
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return null

  const liveEl = card.querySelector<HTMLElement>('.crew-live')
  const shift = card.querySelector<HTMLElement>('.crew-shift')
  const img = card.querySelector<HTMLImageElement>('.crew-portrait img')
  const glCanvas = card.querySelector<HTMLCanvasElement>('.crew-gl')
  const dustCanvas = card.querySelector<HTMLCanvasElement>('.crew-dust')
  if (!liveEl || !shift || !img || !glCanvas || !dustCanvas) return null
  const dustCtx = dustCanvas.getContext('2d')
  if (!dustCtx) return null

  const live: HTMLElement = liveEl
  const shiftEl: HTMLElement = shift
  // img 只用来确认静态兜底图存在；纹理不走它，见 ensureGL
  const glEl: HTMLCanvasElement = glCanvas
  const dustEl: HTMLCanvasElement = dustCanvas
  const ctx: CanvasRenderingContext2D = dustCtx
  const sprite = createDustSprite()

  let glLive: HairGL | null = null
  let glTried = false
  let running = false
  let exiting = false
  let disposed = false
  let exitTimer: ReturnType<typeof setTimeout> | undefined
  let resizeTimer: ReturnType<typeof setTimeout> | undefined
  let raf = 0
  let last = 0
  let time = index * 1.9
  let mx = 0
  let my = 0
  let tx = 0
  let ty = 0
  let W = 1
  let H = 1
  let DPR = 1
  let bobScale = 1
  let dust: Dust[] = []

  // 光尘用归一化坐标，卡长高时不用重新播种
  function seedDust(): void {
    const count = Math.round(Math.min(24, Math.max(8, W / 18)))
    dust = []
    for (let i = 0; i < count; i++) {
      dust.push({
        x: Math.random(),
        y: Math.random(),
        r: 0.6 + Math.random() * 1.7,
        vy: 0.015 + Math.random() * 0.045,
        drift: 5 + Math.random() * 12,
        a: 0.16 + Math.random() * 0.42,
        ph: Math.random() * Math.PI * 2
      })
    }
  }

  function sizeCanvases(): void {
    DPR = Math.min(window.devicePixelRatio || 1, 2)
    W = Math.max(1, live.clientWidth)
    H = Math.max(1, live.clientHeight)
    const cw = Math.round(W * DPR)
    const ch = Math.round(H * DPR)
    if (dustEl.width !== cw || dustEl.height !== ch) {
      dustEl.width = cw
      dustEl.height = ch
    }
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0)
    if (glLive) glLive.resize(W, H, DPR)
  }

  // 首次选中才解码 data URL 并建 WebGL 纹理：六张卡不抢页面加载时的资源。
  // data: 图片天然 origin-clean，file:// 下也不会被 Chromium 判成跨源纹理。
  function ensureGL(): void {
    if (glTried || disposed || !textureUrl) return
    glTried = true
    const tex = new Image()
    tex.onload = (): void => {
      if (disposed) return
      glLive = createHairGL(glEl, tex, maskUrl)
      if (!glLive) return // 无 WebGL / shader 失败：静态图照常，不反复重试
      sizeCanvases()
      // load 是异步的，engage() 早已返回；只有此刻仍处于激活态才接管静态图，
      // 避免鼠标已经移开时又把 data-live 点亮，造成退出动画闪一下。
      if (running && !exiting) card.dataset.live = '1'
    }
    tex.onerror = (): void => {
      // data: 解码失败理论上不会发生；真发生了就放行下次 engage 再试，静态图照常
      if (!disposed) glTried = false
    }
    tex.src = textureUrl
  }

  function drawDust(dt: number): void {
    ctx.clearRect(0, 0, W, H)
    ctx.globalCompositeOperation = 'lighter'
    for (const p of dust) {
      p.y -= p.vy * dt
      if (p.y < -0.05) {
        p.y = 1.05
        p.x = Math.random()
      }
      const x = p.x * W + Math.sin(time * 0.5 + p.ph) * p.drift
      const y = p.y * H
      const tw = 0.62 + 0.38 * Math.sin(time * 1.4 + p.ph * 2)
      const R = p.r * 3
      ctx.globalAlpha = Math.max(0, p.a * tw)
      ctx.drawImage(sprite, x - R, y - R, R * 2, R * 2)
    }
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'source-over'
  }

  function frame(now: number): void {
    const dt = Math.min((now - last) / 1000, 0.05)
    last = now
    time += dt

    if (exiting) bobScale += (0 - bobScale) * Math.min(1, dt * 6)
    else bobScale = 1
    tx += (mx * 11 - tx) * Math.min(1, dt * 6)
    ty += (my * 7 - ty) * Math.min(1, dt * 6)
    const bob = Math.sin(time * 1.14) * 4 * bobScale
    shiftEl.style.transform =
      'translate3d(' +
      tx.toFixed(2) +
      'px,' +
      (ty + bob).toFixed(2) +
      'px,0) rotateY(' +
      (tx * 0.16).toFixed(2) +
      'deg) rotateX(' +
      (-ty * 0.12).toFixed(2) +
      'deg)'

    if (glLive) glLive.render(time, RENDER)
    drawDust(dt)
    raf = requestAnimationFrame(frame)
  }

  function start(): void {
    if (disposed) return
    exiting = false
    clearTimeout(exitTimer)
    if (running) return
    running = true
    sizeCanvases()
    last = performance.now()
    raf = requestAnimationFrame(frame)
  }

  // 移开后让视差/呼吸缓回原位，等画布淡出结束再收帧
  function finish(): void {
    running = false
    exiting = false
    if (raf) cancelAnimationFrame(raf)
    raf = 0
    mx = 0
    my = 0
    tx = 0
    ty = 0
    bobScale = 1
    shiftEl.style.transform = ''
    delete card.dataset.live
    ctx.clearRect(0, 0, W, H)
  }

  function stop(): void {
    if (disposed) return
    mx = 0
    my = 0
    exiting = true
    delete card.dataset.live
    clearTimeout(exitTimer)
    exitTimer = setTimeout(finish, 480)
  }

  const onPointerMove = (e: PointerEvent): void => {
    if (e.pointerType && e.pointerType !== 'mouse') return
    const r = card.getBoundingClientRect()
    mx = ((e.clientX - r.left) / r.width - 0.5) * 2
    my = ((e.clientY - r.top) / r.height - 0.5) * 2
  }
  const onTransitionEnd = (e: TransitionEvent): void => {
    if (e.propertyName === 'height' && running) sizeCanvases()
  }
  const onResize = (): void => {
    clearTimeout(resizeTimer)
    resizeTimer = setTimeout(sizeCanvases, 160)
  }
  card.addEventListener('pointermove', onPointerMove)
  card.addEventListener('transitionend', onTransitionEnd)
  window.addEventListener('resize', onResize)
  sizeCanvases()
  seedDust()

  return {
    engage(): void {
      if (disposed) return
      ensureGL()
      if (glLive) card.dataset.live = '1'
      start()
    },
    disengage(): void {
      stop()
    },
    dispose(): void {
      disposed = true
      running = false
      if (raf) cancelAnimationFrame(raf)
      clearTimeout(exitTimer)
      clearTimeout(resizeTimer)
      card.removeEventListener('pointermove', onPointerMove)
      card.removeEventListener('transitionend', onTransitionEnd)
      window.removeEventListener('resize', onResize)
      delete card.dataset.live
      ctx.clearRect(0, 0, W, H)
    }
  }
}
