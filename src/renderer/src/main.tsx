import './assets/main.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import {
  applyCardAlpha,
  applyReduceMotion,
  applyThemeTokens,
  DEFAULT_THEME_ID,
  readCardAlpha,
  readReduceMotion,
  readThemePrefs,
  THEMES
} from './theme/themes'
import { applyBackground, readBackgroundId } from './theme/backgrounds'

// 首帧预注入：React 挂载前把主题令牌与背景写进 CSS 变量，防止令牌缺位的白屏一闪
{
  const prefs = readThemePrefs(window.localStorage)
  const theme = THEMES[prefs.themeId] ?? THEMES[DEFAULT_THEME_ID]
  applyThemeTokens(document.documentElement, prefs.mode === 'dark' ? theme.dark : theme.light)
  applyBackground(document.documentElement, readBackgroundId(window.localStorage), prefs.mode)
  applyCardAlpha(document.documentElement, readCardAlpha(window.localStorage))
  applyReduceMotion(document.documentElement, readReduceMotion(window.localStorage))
  document.documentElement.classList.toggle('dark', prefs.mode === 'dark')
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)

/**
 * 启动品牌页收尾：动画是 index.html 内联的纯 CSS（bundle 还没下载完就能播、且自带退场），
 * 这里只在退场结束时把节点从 DOM 摘掉，不让一个 fixed 层常驻。
 * 定时器是兜底——系统省电策略掐掉 animationend 时也必须让位给真正的 UI。
 */
{
  const splash = document.getElementById('splash')
  if (splash) {
    // 胶片带轨道补宽：内容翻倍保持「前半 == 后半」（translateX(-50%) 无缝循环的前提），
    // 直到半条宽过视口，超宽屏也不会在循环点露白
    splash.querySelectorAll<HTMLElement>('.sp-film-track').forEach((track) => {
      let guard = 0
      while (track.scrollWidth < window.innerWidth * 2.2 && guard++ < 6) {
        track.innerHTML += track.innerHTML
      }
    })
    splash.addEventListener('animationend', (event) => {
      const e = event as AnimationEvent
      if (e.target === splash && e.animationName === 'sp-exit') splash.remove()
    })
    // 退场 5.6s 起、1s 走完（6.6s）；留 0.4s 余量再兜底摘节点
    window.setTimeout(() => splash.remove(), 7000)
  }
}
