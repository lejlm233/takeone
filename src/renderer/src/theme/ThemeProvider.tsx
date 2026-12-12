import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import {
  applyCardAlpha,
  applyReduceMotion,
  applyThemeTokens,
  DEFAULT_THEME_ID,
  readCardAlpha,
  readReduceMotion,
  readThemePrefs,
  THEMES,
  writeCardAlpha,
  writeReduceMotion,
  writeThemePrefs,
  type ThemeMode,
  type ThemePrefs
} from './themes'
import { applyBackground, readBackgroundId, writeBackgroundId } from './backgrounds'

interface ThemeContextValue extends ThemePrefs {
  /** 当前主题定义（保证非空：themeId 非法时已回退默认） */
  theme: (typeof THEMES)[string]
  setThemeId: (id: string) => void
  setMode: (mode: ThemeMode) => void
  toggleMode: () => void
  /** 应用背景（backgrounds.ts 注册表 id）；与主题是两条独立偏好 */
  bgId: string
  setBackgroundId: (id: string) => void
  /** 卡片底色不透明度（0 到 100，百分比）：只改 --card-alpha，不碰内容 opacity */
  cardAlpha: number
  setCardAlpha: (alpha: number) => void
  /** 减少动态效果（默认关）：撤掉玻璃卡内发光，并把背景跟随取样降到 15Hz */
  reduceMotion: boolean
  setReduceMotion: (on: boolean) => void
}

const ThemeContext = createContext<ThemeContextValue | null>(null)

/**
 * 主题 Provider：把注册表里的令牌注入 documentElement 的 CSS 变量。
 * 暗色模式同步挂 .dark class（tailwind darkMode:['class'] 已预留 dark: 变体）。
 * 偏好写 localStorage；首帧防闪白由 main.tsx 在 React 挂载前同步预注入完成。
 * 背景（--app-bg）与主题令牌一起注入：换主题时背景里的令牌引用自动跟着变。
 */
export function ThemeProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const [prefs, setPrefs] = useState<ThemePrefs>(() => readThemePrefs(window.localStorage))
  const [bgId, setBackgroundIdState] = useState(() => readBackgroundId(window.localStorage))
  const [cardAlpha, setCardAlphaState] = useState(() => readCardAlpha(window.localStorage))
  const [reduceMotion, setReduceMotionState] = useState(() => readReduceMotion(window.localStorage))

  const theme = THEMES[prefs.themeId] ?? THEMES[DEFAULT_THEME_ID]

  useEffect(() => {
    const root = document.documentElement
    applyThemeTokens(root, prefs.mode === 'dark' ? theme.dark : theme.light)
    root.classList.toggle('dark', prefs.mode === 'dark')
    writeThemePrefs(window.localStorage, { ...prefs, themeId: theme.id })
  }, [prefs, theme])

  useEffect(() => {
    applyBackground(document.documentElement, bgId, prefs.mode)
    writeBackgroundId(window.localStorage, bgId)
  }, [bgId, prefs.mode])

  useEffect(() => {
    applyCardAlpha(document.documentElement, cardAlpha)
    writeCardAlpha(window.localStorage, cardAlpha)
  }, [cardAlpha])

  useEffect(() => {
    applyReduceMotion(document.documentElement, reduceMotion)
    writeReduceMotion(window.localStorage, reduceMotion)
  }, [reduceMotion])

  const setThemeId = useCallback((id: string) => setPrefs((p) => ({ ...p, themeId: id })), [])
  const setMode = useCallback((mode: ThemeMode) => setPrefs((p) => ({ ...p, mode })), [])
  const toggleMode = useCallback(
    () => setPrefs((p) => ({ ...p, mode: p.mode === 'dark' ? 'light' : 'dark' })),
    []
  )
  const setBackgroundId = useCallback((id: string) => setBackgroundIdState(id), [])
  const setCardAlpha = useCallback((alpha: number) => setCardAlphaState(alpha), [])
  const setReduceMotion = useCallback((on: boolean) => setReduceMotionState(on), [])

  const value = useMemo<ThemeContextValue>(
    () => ({
      ...prefs,
      themeId: theme.id,
      theme,
      setThemeId,
      setMode,
      toggleMode,
      bgId,
      setBackgroundId,
      cardAlpha,
      setCardAlpha,
      reduceMotion,
      setReduceMotion
    }),
    [
      prefs,
      theme,
      setThemeId,
      setMode,
      toggleMode,
      bgId,
      setBackgroundId,
      cardAlpha,
      setCardAlpha,
      reduceMotion,
      setReduceMotion
    ]
  )

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components -- hook 与 Provider 同文件是 shadcn 惯例，拆文件不值当
export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext)
  if (!ctx) throw new Error('useTheme 必须在 <ThemeProvider> 内使用')
  return ctx
}
