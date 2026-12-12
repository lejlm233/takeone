// 视频帧原语。页面侧 API：
//   const v = window.registerVideo('../media/footage.mp4', { at: t => t * 2 });
//   ctx.drawImage(v, 0, 0, W, H);
// 框架在每次 render(t) 之前调用 window.__msrSeek(t)，把所有已注册视频 seek 到各自 opts.at(t)
// 并等 seeked 完成——这样 drawImage 拿到的是 t 对应的那一帧，而不是黑帧 / 上一帧。
//
// 本函数由 render.mjs 经 page.addInitScript 注入，会被序列化进页面运行：不能引用本模块的任何
// 作用域变量，也不能 import。video 元素保持脱离 DOM：Chrome 对 detached video 的 seek +
// drawImage 正常工作，也不会污染页面的布局 / 文本 / 图形审计。
export function mediaClockInit() {
  const SEEK_TIMEOUT = 2000;   // ms：卡住的 seek 不能拖死整条渲染流水线
  const LOAD_TIMEOUT = 5000;   // ms：视频 404 / 解码器缺失时也不要永远等 loadeddata
  const clips = [];            // [{ el, at, ready, dead }]

  window.registerVideo = function registerVideo(src, opts = {}) {
    const el = document.createElement('video');
    el.src = src;
    el.muted = true;                       // 静音：seek 不需要用户手势，成片音频另走 --audio
    el.playsInline = true;
    el.preload = 'auto';                   // 缓存可 seek 区间（配合静态服务的 Range 支持）
    el.crossOrigin = 'anonymous';          // 静态服务带 ACAO:*；不设的话 drawImage 会污染画布

    const at = opts && typeof opts.at === 'function' ? opts.at : (t => t);
    const clip = { el, at, ready: null, dead: false };

    clip.ready = new Promise(resolve => {
      let timer;
      const done = () => { clearTimeout(timer); resolve(); };
      // HAVE_CURRENT_DATA：首帧已解码。即便 t=0 不需要 seek，drawImage 也有画面可拿。
      if (el.readyState >= 2) return done();
      el.addEventListener('loadeddata', done, { once: true });
      el.addEventListener('error', () => { clip.dead = true; done(); }, { once: true });
      timer = setTimeout(() => {
        clip.dead = true;
        console.warn(`[media-clock] video not ready after ${LOAD_TIMEOUT}ms: ${src}`);
        resolve();
      }, LOAD_TIMEOUT);
    });
    el.load();
    clips.push(clip);
    // 元素已配置并开始加载；真正的帧就绪由 __msrSeek 在首帧前 await clip.ready 保证。
    return el;
  };

  window.__msrSeek = async function __msrSeek(t) {
    await Promise.all(clips.map(async clip => {
      const { el, at, ready } = clip;
      await ready;                         // 元数据 + 首帧（或加载失败 / 超时）
      let target = Number(at(t));
      if (!Number.isFinite(target)) target = Number(t) || 0;
      target = Math.max(0, target);
      // 别 seek 到正好等于时长的位置：那里没有可显示的帧。
      const d = el.duration;
      if (Number.isFinite(d) && d > 0) target = Math.min(target, Math.max(0, d - 0.001));
      if (Math.abs(el.currentTime - target) < 1e-3) return;   // 同一帧，省一次 seek
      // 已经超时 / 出错过的视频只写 currentTime 不再等待，避免每帧都付一次超时。
      if (clip.dead) { try { el.currentTime = target; } catch {} return; }
      await new Promise(resolve => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          el.removeEventListener('seeked', onSeeked);
          clearTimeout(timer);
          resolve();
        };
        const onSeeked = () => finish();
        el.addEventListener('seeked', onSeeked);
        const timer = setTimeout(() => {
          clip.dead = true;
          console.warn(`[media-clock] seek to ${target}s timed out; drawing whatever frame is available`);
          finish();
        }, SEEK_TIMEOUT);
        try { el.currentTime = target; } catch { finish(); }
      });
    }));
  };
}
