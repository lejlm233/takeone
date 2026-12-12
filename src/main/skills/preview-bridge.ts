/**
 * 预览桥（P1-F）：把技能工程的 `index.html?preview=1` 接进应用自己的监视器。
 *
 * 为什么需要桥：renderer 在 dev 是 `http://localhost:5173`、打包态是 `file://`，与回环静态托管
 * 不同源，父窗口拿不到 iframe 的 `window`。所以桥由主进程注入（只在 `host=takeone` 时生效），
 * 站在同源一侧用 postMessage 听父窗口的指令、把播放头与预览就绪状态回报上去。
 *
 * 双向协议（消息都带 `__takeone:'preview'`，其它页面的消息一律不理）：
 * - 父 → 帧：`{cmd:'seek',t}` / `{cmd:'play'}` / `{cmd:'pause'}` / `{cmd:'step',dir}` /
 *   `{cmd:'volume',v,muted}` / `{cmd:'snapshot',id,w,h}`
 * - 帧 → 父：`{type:'ready',duration,fps,bare?}` / `{type:'time',t,playing}` /
 *   `{type:'heartbeat'}` / `{type:'snapshot',id,dataUrl}` / `{type:'error',message}`
 *
 * 心跳：time 只在播放头动了才发（暂停时本来就没有新帧），父窗口却要用「静默」判断桥还活着。
 * 所以暂停期间每秒补一条 heartbeat——暂停再久也不会被误判断线、把预览页白重载一次。
 *
 * 两条路：有 `preview.js`（技能自带播放条）就用它的 API，并把那条控制条隐藏——应用自己有
 * 控制条，双条会打架；没有 `preview.js` 就退回最小自绘（`window.render(t)` + rAF），
 * 至少还能逐帧看画面，不假装能播音频。
 */
export const PREVIEW_BRIDGE_SCRIPT = String.raw`
(function () {
  if (window.__takeoneBridge) return;
  window.__takeoneBridge = true;
  var parentWin = window.parent;
  if (!parentWin || parentWin === window) return;
  var post = function (msg) { msg.__takeone = 'preview'; try { parentWin.postMessage(msg, '*'); } catch (e) {} };
  var api = null, duration = 0, fps = 30, lastSent = -1, lastBeat = 0, raf = 0, t = 0, playing = false, bare = false;
  var volume = 1, muted = false;

  // 视频帧原语兜底（与技能 lib/media-clock.mjs 同契约）：页面自带 registerVideo 时不覆盖。
  // 工作台预览不走 render.mjs 的 addInitScript，没有这段，用 registerVideo 的画面源码会直接抛错。
  if (typeof window.registerVideo !== 'function') {
    var clips = [];
    window.registerVideo = function (src, opts) {
      opts = opts || {};
      var el = document.createElement('video');
      el.src = src; el.muted = true; el.playsInline = true; el.preload = 'auto'; el.crossOrigin = 'anonymous';
      var at = typeof opts.at === 'function' ? opts.at : function (t) { return t; };
      var clip = { el: el, at: at, ready: null, dead: false };
      clip.ready = new Promise(function (resolve) {
        var timer;
        function done() { clearTimeout(timer); resolve(); }
        if (el.readyState >= 2) return done();
        el.addEventListener('loadeddata', done, { once: true });
        el.addEventListener('error', function () { clip.dead = true; done(); }, { once: true });
        timer = setTimeout(function () { clip.dead = true; done(); }, 5000);
      });
      el.load(); clips.push(clip); return el;
    };
    window.__msrSeek = function (t) {
      return Promise.all(clips.map(function (clip) {
        var el = clip.el;
        return clip.ready.then(function () {
          var target = Number(clip.at(t));
          if (!isFinite(target)) target = Number(t) || 0;
          target = Math.max(0, target);
          var d = el.duration;
          if (isFinite(d) && d > 0) target = Math.min(target, Math.max(0, d - 0.001));
          if (Math.abs(el.currentTime - target) < 1e-3) return;
          if (clip.dead) { try { el.currentTime = target; } catch (e) {} return; }
          return new Promise(function (resolve) {
            var settled = false;
            function finish() { if (settled) return; settled = true; el.removeEventListener('seeked', onSeeked); clearTimeout(timer); resolve(); }
            function onSeeked() { finish(); }
            el.addEventListener('seeked', onSeeked, { once: true });
            var timer = setTimeout(function () { clip.dead = true; finish(); }, 2000);
            try { el.currentTime = target; } catch (e) { finish(); }
          });
        });
      }));
    };
  }
  // 所有画面刷新都先同步视频帧再画——否则 registerVideo 的画面会停在首帧。
  function renderAt(time) {
    var p = typeof window.__msrSeek === 'function' ? window.__msrSeek(time) : Promise.resolve();
    return p.then(function () { return typeof window.render === 'function' ? window.render(time) : null; }).catch(function () {});
  }
  function applyVolume() {
    if (!api || !api.audio) return;
    try { api.audio.volume = volume; api.audio.muted = muted; } catch (e) {}
  }

  function clock() {
    return function tick(now) {
      if (!playing) return;
      if (bare) {
        t = Math.min(duration, t + (now - tick.last) / 1000);
        tick.last = now;
        renderAt(t);
      } else t = api.currentTime;
      if (Math.abs(t - lastSent) > 0.02) { lastSent = t; post({ type: 'time', t: t, playing: true }); }
      if (t >= duration - 1e-3) { playing = false; post({ type: 'time', t: duration, playing: false }); return; }
      raf = requestAnimationFrame(tick);
    }.bind(null);
  }

  /**
   * 找「画面画布」。缓存最大值：背景跟随提到 30Hz 之后，原来那版每次快照都
   * querySelectorAll 一遍全文档、还新建一块离屏画布，等于每秒 30 次扫描 + 30 次分配。
   * 画布掉线（页面换了一张）或每 30 次重新扫一遍自愈，别把旧画布冻在背景上。
   */
  var snap = null, snapCtx = null, snapW = 0, snapH = 0, pick = null, pickAge = 0;
  function pickCanvas() {
    // 导演视图：优先取 preview.js 在画辅助层之前存下的纯画面。它是离屏画布，
    // 不进 DOM 也不参与下面的全文档扫描，且常驻同一个对象；抓帧 / 背景跟随 /
    // 缩略图从这里取像素，就不会把虚线框和 FILM 角标当成成片内容喂给 AI。
    var cleanFrame = window.__takeoneCleanCanvas;
    if (cleanFrame && cleanFrame.width > 0 && cleanFrame.height > 0) return cleanFrame;
    if (pick && pick.isConnected && pick.width > 0 && pickAge < 30) { pickAge++; return pick; }
    pickAge = 0;
    var best = null, area = 0, list = document.querySelectorAll('canvas');
    for (var i = 0; i < list.length; i++) {
      var c = list[i], a = c.width * c.height;
      // 导演视图的辅助层（虚线框 / 角标）单独占一块同尺寸画布，绝不能被当成「画面」：
      // 抓帧、背景跟随、缩略图都从这里取像素，选中它就等于把编辑器 UI 喂给 AI。
      if (c.getAttribute && c.getAttribute('data-takeone-overlay')) continue;
      if (a > area && c.width > 0 && c.height > 0) { best = c; area = a; }
    }
    pick = best;
    return best;
  }

  function snapshot(id, w, h) {
    var best = pickCanvas();
    if (!best) { post({ type: 'snapshot', id: id, dataUrl: null }); return; }
    try {
      if (!snapCtx) { snap = document.createElement('canvas'); snapCtx = snap.getContext('2d'); }
      if (!snapCtx) { post({ type: 'snapshot', id: id, dataUrl: null }); return; }
      if (snapW !== w || snapH !== h) { snap.width = w; snap.height = h; snapW = w; snapH = h; }
      var g = snapCtx;
      g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
      var rect = window.__takeoneFilmRect;
      if (rect && rect.w > 4 && rect.h > 4) {
        // 导演视图：画布含框外区域，按成片框 contain 缩放——缩略图构图与成片一致
        //（旧的整幅 cover 裁切会把画幅外的世界裁进缩略图，构图跑偏）
        var s = Math.min(w / rect.w, h / rect.h), dw = rect.w * s, dh = rect.h * s;
        g.drawImage(best, rect.x, rect.y, rect.w, rect.h, (w - dw) / 2, (h - dh) / 2, dw, dh);
      } else {
        var s2 = Math.max(w / best.width, h / best.height), dw2 = best.width * s2, dh2 = best.height * s2;
        g.drawImage(best, (w - dw2) / 2, (h - dh2) / 2, dw2, dh2);
      }
      // 背景跟随只喂 96x54 的氛围底，压低画质换编码速度；缩略图/浮窗要看清构图，保原画质
      post({ type: 'snapshot', id: id, dataUrl: snap.toDataURL('image/jpeg', id === 'ambient' ? 0.5 : 0.72) });
    } catch (e) { post({ type: 'snapshot', id: id, dataUrl: null }); }
  }

  function attach(a, resumePlaying) {
    // bare 兜底升级到正式桥时，用户可能已经在播了：旧版把 bare 的 playing 清掉却
    // 没让 a.play()，播放头被 seek 拉回起点、按钮也变成「播放」——就是冷启动进编辑器
    // 播两秒自己停下的那一次。这里把「升级前在播」接过来，位置也用当前的 t 而不是
    // query 里的初始值。
    var keepPlaying = typeof resumePlaying === 'boolean' ? resumePlaying : playing;
    var resumeAt = t;
    api = a; bare = false; duration = window.DUR || (window.FILM && window.FILM.dur) || 0; fps = window.FPS || 30;
    applyVolume();
    try { if (a.host) { a.host.style.display = 'none'; window.dispatchEvent(new Event('resize')); } } catch (e) {}
    post({ type: 'ready', duration: duration, fps: fps });
    if (typeof a.seek === 'function') a.seek(resumeAt).catch(function () {});
    if (keepPlaying && typeof a.play === 'function') a.play().catch(function () {});
    post({ type: 'time', t: resumeAt, playing: keepPlaying });
    setTimeout(checkStage, 1200);
  }

  function bareAttach() {
    bare = true; duration = window.DUR || (window.FILM && window.FILM.dur) || 0; fps = window.FPS || 30;
    post({ type: 'ready', duration: duration, fps: fps, bare: true });
    renderAt(0);
    setTimeout(checkStage, 1200);
    // 治存量：preview.js 可能迟于等待窗才装好（慢字体/慢音频/慢机器），装好即升级 attach——
    // 补上音频时钟与原生控制条隐藏，别让页面永远停在 bare 兜底。
    var upgrade = setInterval(function () {
      var a = window.__showreelPreview;
      if (a && a.ready) {
        clearInterval(upgrade);
        var wasPlaying = playing;
        if (playing) { playing = false; cancelAnimationFrame(raf); }
        attach(a, wasPlaying);
      }
    }, 500);
    setTimeout(function () { clearInterval(upgrade); }, 240000);
  }

  /**
   * 画面被压成 0 尺寸时报出来，别让人对着黑屏找原因。
   *
   * 技能工程的 preview.js 在加载那一刻就用 query 的 w 或 innerWidth 把舞台尺寸定死
   * （const width = +query.get('w') || innerWidth），再把 body 写成 fixed + width/height + scale。
   * iframe 若在 display:none 下加载，innerWidth 拿到 0，body 就是 0x0，
   * 之后 resize 也不会重算（width 是闭包常量）——
   * 症状是「进度条在走、画面全黑」，且没有任何报错。父窗口这边只能看到一块黑。
   * 这里在 ready 后量一次 body，压扁了就明说，并给出恢复办法。
   */
  function checkStage() {
    try {
      var r = document.body.getBoundingClientRect()
      if (r.width >= 2 && r.height >= 2) return
      post({
        type: 'error',
        message:
          '预览画面被压成 0 尺寸（inner=' + innerWidth + 'x' + innerHeight +
          ' body=' + Math.round(r.width) + 'x' + Math.round(r.height) +
          '）：iframe 是在隐藏或未布局的状态下开始加载的。切一次「成片 / 预览」就能恢复'
      })
    } catch (e) {}
  }

  function waitPreview(left) {
    var a = window.__showreelPreview;
    if (a && a.ready) return attach(a);
    if (a) { window.addEventListener('showreel-preview-ready', function () { attach(a); }, { once: true }); return; }
    if (left <= 0) {
      if (typeof window.render === 'function') return bareAttach();
      // 不一次判死：AI 可能把契约挂在顶层 await 之后，字体晚到时几十秒后才挂上。
      // 继续等它出现，一出现就补 bare 挂载——用户不该为了"点了没反应"再去提醒 AI。
      var late = setInterval(function () {
        if (typeof window.render === 'function') { clearInterval(late); bareAttach(); }
      }, 250);
      setTimeout(function () {
        clearInterval(late);
        if (!api && typeof window.render !== 'function')
          post({ type: 'error', message: '这一页没有 window.render(t)，也没有 preview.js：没法预览' });
      }, 120000);
      return;
    }
    setTimeout(function () { waitPreview(left - 1); }, 100);
  }

  window.addEventListener('message', function (e) {
    var d = e.data;
    if (!d || d.__takeone !== 'preview' || typeof d.cmd !== 'string') return;
    if (d.cmd === 'snapshot') return snapshot(d.id, d.w || 320, d.h || 180);
    if (d.cmd === 'volume') {
      var v = +d.v;
      if (isFinite(v)) volume = Math.max(0, Math.min(1, v));
      muted = !!d.muted;
      applyVolume();
      return;
    }
    if (d.cmd === 'seek') {
      t = Math.max(0, Math.min(duration || 1e9, +d.t || 0)); lastSent = -1;
      if (bare) { renderAt(t); post({ type: 'time', t: t, playing: playing }); }
      else if (api) api.seek(t).catch(function () {});
      return;
    }
    if (d.cmd === 'play') {
      if (bare) {
        if (playing) return;
        playing = true;
        var tick = clock(); tick.last = performance.now();
        raf = requestAnimationFrame(tick);
        post({ type: 'time', t: t, playing: true });
      } else if (api) api.play().catch(function () {});
      return;
    }
    if (d.cmd === 'pause') {
      if (bare) { playing = false; cancelAnimationFrame(raf); post({ type: 'time', t: t, playing: false }); }
      else if (api) api.pause();
      return;
    }
    if (d.cmd === 'step') {
      var dir = d.dir === -1 ? -1 : 1;
      if (bare) { t = Math.max(0, Math.min(duration, t + dir / fps)); renderAt(t); post({ type: 'time', t: t, playing: false }); }
      else if (api) api.step(dir).catch(function () {});
    }
  });

  var stallSince = 0, lastClock = -1, restartCool = 0;
  setInterval(function () {
    if (bare || !api) return;
    var now = api.currentTime;
    // 播放中播放头 1.2s 没动 = 音频主时钟停住了。老工程的 preview.js 没有静音降级，
    // 画面会一直钉在那一帧（用户以为「自己暂停了」）。桥是主进程注入的，存量工程
    // 不用重 scaffold 也能吃到这条自愈：pause+play 让它的 play() 重新走一遍音频降级，
    // 拒了就切回画面时钟。3 秒冷却，避免坏音频把预览刷成重启循环。
    if (api.playing && now < duration - 0.05 && Date.now() > restartCool) {
      if (Math.abs(now - lastClock) > 0.02) { lastClock = now; stallSince = 0; }
      else {
        if (!stallSince) stallSince = Date.now();
        if (Date.now() - stallSince > 1200) {
          stallSince = 0; lastClock = -1; restartCool = Date.now() + 3000;
          try { api.pause(); api.play().catch(function () {}); } catch (e) {}
        }
      }
    } else { stallSince = 0; lastClock = -1; }
    if (Math.abs(now - lastSent) > 0.02) { lastSent = now; lastBeat = Date.now(); post({ type: 'time', t: now, playing: !!api.playing }); }
    else if (Date.now() - lastBeat > 1000) { lastBeat = Date.now(); post({ type: 'heartbeat' }); }
  }, 120);

  // 等待窗 6s：preview.js 的 installPreview 要先等 render+DUR+资产+fonts（上限 180s），
  // 但让用户对着"点了没反应"等 3 分钟更糟——先 bare 可播，晚装的播放器再自动升级。
  // 先等 6 秒让 preview.js 装好；没装好就进 bare，用户马上能播（只是没声音）。
  // 迟到的 preview.js 由 bareAttach 里的升级定时器接管，不必再等满 180 秒。
  waitPreview(60);
})();
`

/** 注入位置：`</body>` 之前；没有 body 就原样返回（不去猜结构，坏了就是页面自己坏） */
export function injectPreviewBridge(html: string): string {
  const tag = `<script>${PREVIEW_BRIDGE_SCRIPT}</script>`
  const i = html.toLowerCase().lastIndexOf('</body>')
  if (i < 0) return html + tag
  return html.slice(0, i) + tag + html.slice(i)
}
