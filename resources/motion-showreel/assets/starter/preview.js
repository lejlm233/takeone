// Optional preview controls. Import this module freely: render=1 never touches the DOM.
// ?preview=1&audio=audio/final.wav&fps=30&t=2
const query = new URLSearchParams(location.search);
const enabled = query.get('preview') === '1' && query.get('render') !== '1';
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));

function localAudio(value) {
  if (typeof value !== 'string' || !value || value.startsWith('/') || value.includes('\\') || /^[a-z][a-z\d+.-]*:/i.test(value) || value.split('/').some(s => s === '..') || /[?#]/.test(value)) throw new Error('Audio must be a project-relative file path');
  return new URL(value.split('/').map(encodeURIComponent).join('/'), location.href);
}

async function waitForPicture() {
  const deadline = performance.now() + 180000;
  while (typeof window.render !== 'function' || window.READY === false || !(Number.isFinite(window.DUR) && window.DUR > 0)) {
    if (performance.now() > deadline) throw new Error('Preview needs window.render(t), window.DUR, and loaded assets');
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  if (document.fonts) await document.fonts.ready;
}

async function findAudio(explicit) {
  const candidates = explicit ? [explicit] : ['audio/final.wav', 'audio/narration.wav', 'audio/music.wav'];
  for (const candidate of candidates) {
    const url = localAudio(candidate);
    const response = await fetch(url, { method: 'HEAD', cache: 'no-store' }).catch(() => null);
    if (response?.ok) return { url: url.href, label: candidate };
  }
  if (explicit) throw new Error(`Audio file not found: ${explicit}`);
  return null;
}

function fitPicture(host, onRelayout = null) {
  // Scale the complete scene, rather than individual canvases. Keeping the original
  // DOM tree also keeps body > ... selectors and retained canvas/WebGL references.
  // Individual CSS scale leaves the scene's own transform property untouched.
  // Director view (?film=W,H): the canvas itself covers the viewport (motion.js
  // layoutDirectorCanvas) — the body fills the pane 1:1 and resize re-lays the canvas
  // out instead of scaling, so the preview fills the monitor and stays pixel-crisp.
  const director = Boolean(query.get('film'));
  const width = +query.get('w') || innerWidth, height = +query.get('h') || innerHeight;
  const body = document.body, original = body.getAttribute('data-showreel-preview-stage');
  const style = document.createElement('style'); style.id = 'showreel-preview-fit';
  body.setAttribute('data-showreel-preview-stage', ''); document.head.appendChild(style);
  const relayout = () => {
    if (!director || !onRelayout) return;
    try { onRelayout(); } catch { /* a broken relayout must not kill the fit loop */ }
  };
  const fit = () => {
    if (director) {
      const css = 'html{overflow:hidden!important}body[data-showreel-preview-stage]{position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;margin:0!important;overflow:hidden!important;transform-origin:0 0!important;scale:1!important;z-index:0!important}';
      if (style.textContent !== css) style.textContent = css;
      relayout();
      return;
    }
    const gap = 12, bar = host.getBoundingClientRect().height;
    const availableW = Math.max(1, innerWidth - gap * 2), availableH = Math.max(1, innerHeight - bar - gap * 2);
    const scale = Math.min(1, availableW / width, availableH / height);
    const x = gap + (availableW - width * scale) / 2, y = gap + (availableH - height * scale) / 2;
    const css = `html{overflow:hidden!important}body[data-showreel-preview-stage]{position:fixed!important;left:${x}px!important;top:${y}px!important;width:${width}px!important;height:${height}px!important;margin:0!important;overflow:hidden!important;transform-origin:0 0!important;scale:${scale}!important;z-index:0!important}`;
    if (style.textContent !== css) style.textContent = css;
  };
  fit();
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(fit) : null;
  observer?.observe(host); addEventListener('resize', fit); window.visualViewport?.addEventListener('resize', fit);
  return () => {
    observer?.disconnect(); removeEventListener('resize', fit); window.visualViewport?.removeEventListener('resize', fit); style.remove();
    if (original === null) body.removeAttribute('data-showreel-preview-stage'); else body.setAttribute('data-showreel-preview-stage', original);
  };
}

/**
 * Director view (?film=W,H with host=takeone): the physical canvas is larger than the film
 * stage (motion.js base-transforms it), so wrap window.render to clear the full physical
 * canvas each frame — the project only paints the film area, without this the margins smear —
 * and paint the director chrome (dashed crop frame / "FILM" label) afterwards.
 *
 * The preview bridge needs the PURE picture for the focus frame handed to the AI, the ambient
 * backdrop, thumbnails and the pop-out snapshot. So before the chrome is painted, copy the
 * main canvas into an OFFSCREEN canvas exposed as window.__takeoneCleanCanvas; the bridge reads
 * that one. No extra DOM canvas, no extra stacking layer — a fixed overlay canvas appended to
 * body caused a black monitor in the real app (2026-11-12), so keep the DOM untouched.
 * Idempotent; a no-op outside director view, so the film render path (render=1) never sees it.
 */
function enableDirectorOverlay() {
  if (!query.get('film') || window.__takeoneDirectorWrapped || typeof window.render !== 'function') return;
  window.__takeoneDirectorWrapped = true;
  const orig = window.render;
  let clean = null;
  window.render = t => {
    const canvas = document.querySelector('canvas');
    const rect = window.__takeoneFilmRect;
    if (canvas && rect && rect.w > 4 && rect.h > 4) {
      const ctx = canvas.getContext('2d');
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#05060a'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.restore();
    }
    return Promise.resolve(orig(t)).then(() => {
      const c = document.querySelector('canvas'), r = window.__takeoneFilmRect;
      if (!c || !r || r.w <= 4 || r.h <= 4) return;
      // 纯画面先存档：此刻辅助层还没画。离屏画布不进 DOM，只把指针交给预览桥，
      // 于是抓帧 / 缩略图 / 浮窗 / 背景跟随取到的都是不含编辑器 UI 的成片画面。
      if (!clean || clean.width !== c.width || clean.height !== c.height) {
        clean = document.createElement('canvas');
        clean.width = c.width; clean.height = c.height;
      }
      const cg = clean.getContext('2d');
      cg.setTransform(1, 0, 0, 1, 0, 0);
      cg.clearRect(0, 0, clean.width, clean.height);
      cg.drawImage(c, 0, 0);
      window.__takeoneCleanCanvas = clean;
      const g = c.getContext('2d'), lw = Math.max(2, Math.round(c.width / 600));
      g.save(); g.setTransform(1, 0, 0, 1, 0, 0);
      g.fillStyle = 'rgba(4,6,12,0.45)';
      g.fillRect(0, 0, c.width, r.y);
      g.fillRect(0, r.y + r.h, c.width, c.height - r.y - r.h);
      g.fillRect(0, r.y, r.x, r.h);
      g.fillRect(r.x + r.w, r.y, c.width - r.x - r.w, r.h);
      // 暗底衬线 + 亮虚线：虚线压在任何画面上都有对比度，四条边同等清晰
      const box = { x: r.x + lw / 2, y: r.y + lw / 2, w: r.w - lw, h: r.h - lw };
      g.strokeStyle = 'rgba(3,5,10,0.85)'; g.lineWidth = lw * 2.6;
      g.strokeRect(box.x, box.y, box.w, box.h);
      g.strokeStyle = 'rgba(127,197,255,0.9)'; g.lineWidth = lw;
      g.setLineDash([lw * 6, lw * 5]);
      g.strokeRect(box.x, box.y, box.w, box.h);
      g.setLineDash([]);
      g.font = Math.max(12, Math.round(c.width / 900)) + 'px system-ui, sans-serif';
      g.fillStyle = 'rgba(178,216,255,0.95)'; g.textAlign = 'right'; g.textBaseline = 'bottom';
      g.fillText('FILM · 成片画幅', r.x + r.w - lw * 2, r.y + r.h - lw * 2);
      g.restore();
    });
  };
}

export async function installPreview() {
  if (!enabled) return null;
  if (window.__showreelPreview) return window.__showreelPreview;
  await waitForPicture();
  // The CLI can inject this module even when the project already imports its own copy.
  if (window.__showreelPreview) return window.__showreelPreview;
  enableDirectorOverlay();
  const duration = window.DUR;
  const requestedFps = +(query.get('fps') || window.FPS || 30);
  const fps = Number.isFinite(requestedFps) && requestedFps > 0 && requestedFps <= 240 ? requestedFps : 30;
  let time = clamp(+(query.get('t') || 0) || 0, 0, duration), rate = 1, playing = false, frameRequest = 0;
  let originTime = time, originNow = performance.now(), drawJob = null, pending = null, destroyed = false;
  const host = document.createElement('showreel-preview');
  host.id = 'showreel-preview';
  host.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:2147483647;display:block;';
  // takeone 宿主有自己的控制条：这条原生条从出生就藏掉，别指望桥 attach 时再藏——
  // 桥的等待窗（慢字体/慢音频）里它会先露出来（2026-11-08 实战：偶现 Play/进度条）。
  if (query.has('host')) host.style.display = 'none';
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `<style>
    :host{color-scheme:dark;font:13px/1.3 system-ui,sans-serif;color:#f3f3f3}
    *{box-sizing:border-box} .bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:10px 12px;background:#17191ef2;border-top:1px solid #49515c;box-shadow:0 -4px 24px #0004}
    button,select{font:inherit;color:inherit;background:#282d35;border:1px solid #69717e;border-radius:5px;min-height:32px;padding:4px 9px}button{cursor:pointer}button:disabled{opacity:.5;cursor:default}
    button:focus-visible,select:focus-visible,input:focus-visible{outline:2px solid #7fc5ff;outline-offset:2px}.seek{flex:1;min-width:120px;accent-color:#7fc5ff}.clock{font-variant-numeric:tabular-nums;white-space:nowrap}.status{flex-basis:100%;color:#bbc5d3;font-size:12px;overflow-wrap:anywhere}.error{color:#ffb5b5}label{display:flex;align-items:center;gap:5px}
  </style><div class="bar" role="region" aria-label="Video preview">
    <button type="button" id="play" aria-label="Play preview">Play</button>
    <button type="button" id="back" aria-label="Previous frame" title="Previous frame (Left arrow)">◀</button>
    <button type="button" id="next" aria-label="Next frame" title="Next frame (Right arrow)">▶</button>
    <input class="seek" id="seek" type="range" min="0" value="0" aria-label="Preview time">
    <output class="clock" id="clock" role="timer" aria-live="off"></output>
    <label>Speed <select id="speed" aria-label="Preview speed"><option value="0.5">0.5×</option><option value="0.75">0.75×</option><option value="1" selected>1×</option><option value="1.25">1.25×</option><option value="1.5">1.5×</option><option value="2">2×</option></select></label>
    <span class="status" id="status" role="status">Loading audio…</span>
  </div>`;
  const get = id => shadow.getElementById(id), playButton = get('play'), seekInput = get('seek'), clock = get('clock'), status = get('status');
  seekInput.max = String(duration); seekInput.step = String(1 / fps);
  // Controls sit outside the scaled scene so fixed DOM/SVG overlays scale with the
  // picture while transport controls keep their normal size and remain reachable.
  document.documentElement.appendChild(host);
  // Director view resize: re-run motion.js's layoutDirectorCanvas (it re-centres the film rect
  // at the new viewport), then repaint the current frame — the canvas resize clears the bitmap.
  const removeFit = fitPicture(host, () => {
    const c = document.querySelector('canvas');
    if (typeof window.__takeoneLayoutDirector !== 'function' || !c) return;
    window.__takeoneLayoutDirector(c);
    draw(time).catch(fail);
  });
  let audio = null, audioInfo = null, error = null, ready = false, audioRetry = 0;
  playButton.disabled = true;

  function syncControls() {
    seekInput.value = String(time);
    clock.value = `${time.toFixed(2)} / ${duration.toFixed(2)} s`;
    playButton.textContent = playing ? 'Pause' : 'Play'; playButton.setAttribute('aria-label', playing ? 'Pause preview' : 'Play preview');
  }
  function pause() {
    playing = false; cancelAnimationFrame(frameRequest); frameRequest = 0;
    audio?.pause(); syncControls();
  }
  function fail(reason) {
    error = reason instanceof Error ? reason : new Error(String(reason)); pause();
    status.textContent = error.message; status.classList.add('error'); playButton.disabled = true;
  }
  function draw(t) {
    pending = Math.min(t, Math.max(0, duration - 1 / fps));
    if (drawJob) return drawJob;
    drawJob = Promise.resolve().then(async () => {
      while (pending !== null && !destroyed) { const next = pending; pending = null; await window.render(next); }
    }).finally(() => {
      drawJob = null;
      if (pending !== null && !destroyed) return draw(pending);
    });
    return drawJob;
  }
  async function seek(t) {
    time = clamp(Number(t) || 0, 0, duration); originTime = time; originNow = performance.now();
    if (audio) audio.currentTime = Math.min(time, Number.isFinite(audio.duration) ? audio.duration : time);
    syncControls(); await draw(time);
  }
  var audioStall = 0, lastAudioAt = -1;
  function tick(now) {
    if (!playing || destroyed) return;
    if (audio) {
      // 音频接管后又被浏览器/系统暂停（窗口失焦切设备、autoplay 策略变严）时
      // audio.currentTime 会停住；tick 拿它当主时钟，画面就跟着冻成一张静帧——
      // 用户看到的就是「播了两秒自己停了，再点一下又能播」。连续 12 帧不动就丢掉
      // 音频时钟，按 performance.now() 静音续播。originTime/originNow 同步重置，
      // 免得切回画面时钟时播放头跳回这次 play() 的起点。
      if (audio.paused || Math.abs(audio.currentTime - lastAudioAt) < 1e-4) audioStall += 1;
      else audioStall = 0;
      lastAudioAt = audio.currentTime;
      if (audioStall > 12) {
        audio.pause(); audio = null; audioStall = 0; lastAudioAt = -1;
        originTime = time; originNow = now;
        status.textContent = '静音预览（音频时钟停住）· 画面继续';
        startAudioProbe();
      }
    }
    time = clamp(audio ? audio.currentTime : originTime + (now - originNow) / 1000 * rate, 0, duration);
    syncControls(); draw(time).catch(fail);
    if (time >= duration) pause(); else frameRequest = requestAnimationFrame(tick);
  }
  /**
   * 音频时钟的统一入口：play() 与「迟到的音频挂上来」都走这里。
   * 旧版只有 play() 里对被拒的 audio.play() 做了静音降级；音频在播起来之后才挂上
   * （ready 不等音频，后台探测 3s 一轮）时走的是另一条 audio.play().catch(() => {})，
   * 被拒后 audio 还留在 api.audio 上但根本没在走，tick 读它的 currentTime 就把画面钉死。
   */
  async function startAudioClock() {
    if (!audio) return;
    try {
      audio.currentTime = Math.min(time, Number.isFinite(audio.duration) ? audio.duration : time);
      audio.playbackRate = rate;
      audioStall = 0; lastAudioAt = audio.currentTime;
      await audio.play();
    } catch (e) {
      // 宿主点播放是跨文档 postMessage，用户手势传不进 iframe；窗口失焦时更严。
      // 这只是没声音，不是画面出错：丢掉音频时钟，画面照常按 performance.now() 走。
      audio?.pause(); audio = null;
      status.textContent = '静音预览（浏览器拦截了音频自动播放）· 画面正常';
    }
  }
  async function play() {
    if (destroyed || error || playing || !ready) return;
    if (time >= duration) await seek(0);
    playing = true; originTime = time; originNow = performance.now(); syncControls();
    // 不 await 音频：慢启动/被拒都不能拖住画面时钟。同步部分（currentTime/playbackRate）
    // 在 startAudioClock() 的第一个 await 之前已经执行完，tick 不会读到旧的 0 秒。
    void startAudioClock();
    if (playing) frameRequest = requestAnimationFrame(tick);
  }
  async function step(direction) { pause(); await seek(time + direction / fps); }
  function changeRate(value) {
    const next = +value; if (![0.5, 0.75, 1, 1.25, 1.5, 2].includes(next)) return;
    if (playing && !audio) time = clamp(originTime + (performance.now() - originNow) / 1000 * rate, 0, duration);
    rate = next; originTime = time; originNow = performance.now(); if (audio) audio.playbackRate = rate;
    get('speed').value = String(rate); syncControls();
  }
  const onKey = event => {
    const target = event.composedPath()[0];
    if (target?.matches?.('input,select,textarea,[contenteditable]')) return;
    if (event.code === 'Space' && target?.matches?.('button')) return;
    if (event.code === 'Space') { event.preventDefault(); (playing ? Promise.resolve(pause()) : play()).catch(fail); }
    if (event.code === 'ArrowLeft' || event.code === 'ArrowRight') { event.preventDefault(); step(event.code === 'ArrowRight' ? 1 : -1).catch(fail); }
  };
  playButton.onclick = () => (playing ? Promise.resolve(pause()) : play()).catch(fail);
  get('back').onclick = () => step(-1).catch(fail); get('next').onclick = () => step(1).catch(fail);
  seekInput.oninput = () => { seek(seekInput.value).catch(fail); };
  get('speed').onchange = event => changeRate(event.target.value);
  addEventListener('keydown', onKey);
  const api = {
    host, play, pause, seek, step, changeRate,
    get currentTime() { return time; }, get playing() { return playing; }, get audio() { return audio; }, get rate() { return rate; }, get error() { return error; }, get ready() { return ready; },
    destroy() { pause(); destroyed = true; if (audioRetry) { clearInterval(audioRetry); audioRetry = 0; } audio?.removeAttribute('src'); audio?.load(); removeEventListener('keydown', onKey); removeFit(); host.remove(); if (window.__showreelPreview === api) delete window.__showreelPreview; },
  };
  window.__showreelPreview = api;
  syncControls();
  // 挂音频主时钟。必须在 installPreview 作用域内：audio/time/playing/rate/status/fail 都是本函数的局部量
  async function attachAudio(info) {
    audio = new Audio(); audio.preload = 'metadata'; audio.src = info.url;
    const media = audio;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { cleanup(); reject(new Error(`Audio metadata timed out: ${info.label}`)); }, 10000);
      const loaded = () => { cleanup(); resolve(); }, failed = () => { cleanup(); reject(new Error(`Audio could not be decoded: ${info.label}`)); };
      const cleanup = () => { clearTimeout(timer); audio.removeEventListener('loadedmetadata', loaded); audio.removeEventListener('error', failed); };
      audio.addEventListener('loadedmetadata', loaded); audio.addEventListener('error', failed); audio.load();
    });
    audio.currentTime = Math.min(time, Number.isFinite(audio.duration) ? audio.duration : time);
    media.addEventListener('error', () => {
      // 音频解码 / 播放坏掉只影响声音：fail() 会把 error 钉死，之后 play() 一律 return，
      // 用户就只看到一片黑。切回无音频时钟，画面照常播。
      // 常见诱因是重跑 build 把 music.wav 整个重写，正在播的 <audio> 当场报错——
      // 文件马上会重新出现，所以这里必须重探，否则预览静音到重启为止。
      if (audio === media) audio = null;
      status.textContent = `音频不可用（${info.label}）· 每 3s 重探音频源`;
      startAudioProbe();
    });
    media.addEventListener('ended', () => { time = Math.min(duration, media.currentTime); pause(); draw(time).catch(fail); });
    audioInfo = info;
    status.textContent = `Audio: ${info.label} · Click Play · ← / →: one frame · Speed affects preview only`;
    // 迟到的音频（页面加载时还没混音、3s 重试才探测到）：播放中就无缝接上音频时钟。
    // 必须和 play() 用同一个入口：这里的 play() 一样会被 autoplay 策略拒，拒了要降级静音，
    // 不能把一个停住的 <audio> 留在 api.audio 上当主时钟。
    if (playing) void startAudioClock();
  }
  // 音频重探：ready 后每 3s 探一轮，探到即挂上音频时钟（探测名单与 findAudio 一致）。
  // 除了启动时的「音频还没混出来」，还有两条路会把已挂上的音频弄丢、都必须重探：
  // 重跑 build 重写 music.wav 让正在播的 <audio> 当场报错；音频时钟停住被看门狗丢掉。
  // 只有 autoplay 策略拒绝不重探——文件是好的，重探只会「挂上→被拒→再挂上」死循环。
  function startAudioProbe() {
    if (audioRetry || destroyed || audio) return;
    status.textContent = 'No audio yet · probing audio/final|narration|music.wav every 3s · silent preview until ready';
    audioRetry = setInterval(async () => {
      if (destroyed || audio) { clearInterval(audioRetry); audioRetry = 0; return; }
      const info = await findAudio(query.get('audio')).catch(() => null);
      if (!info) return;
      clearInterval(audioRetry); audioRetry = 0;
      try { await attachAudio(info); } catch { startAudioProbe(); }
    }, 3000);
  }
  // ready 与音频彻底解耦：画完首帧就立即就绪，监视器不会再卡在「重新载入预览」。
  // 音频在后台探测 / 挂载（与成片同源：final → narration → music.wav），挂上了无缝
  // 接管主时钟；挂不上就静音降级，但画面、fitPicture、抓帧全部照常。
  try {
    await draw(time);
  } catch (e) { fail(e); }
  ready = true; playButton.disabled = false;
  status.textContent = 'Loading audio… · Click Play when ready';
  dispatchEvent(new CustomEvent('showreel-preview-ready', { detail: api }));

  audioInfo = await findAudio(query.get('audio')).catch(() => null);
  if (audioInfo) {
    try { await attachAudio(audioInfo); } catch { audioInfo = null; }
  }
  if (!audio) startAudioProbe();
  return api;
}

if (enabled && !window.__showreelPreviewLoading) {
  window.__showreelPreviewLoading = installPreview().catch(error => { console.error(`Preview: ${error.message}`); return null; });
}
