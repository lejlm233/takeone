/**
 * 主题注册表（纯数据）——启镜的主题唯一权威来源
 *
 * 设计：主题不是写死在 CSS 里的 :root 块，而是数据。加一套主题 = 往 THEMES 里加一个
 * ThemeDef，设置页自动多一个选项，AI 也能通过 patch_doc 增改主题；切换 = 换注入的
 * CSS 变量集合，不重编译样式。亮色/暗色是每个主题各自的两套令牌（不是全局反色）。
 *
 * 令牌消费约定（组件零写死颜色）：
 *  - Tailwind 语义色：bg-background / text-foreground / bg-card / text-muted-foreground 等
 *    （tailwind.config.js 已把语义色映射到 var(--*)）
 *  - 渐变：style 里引用 var(--primary-grad) / var(--secondary-grad)，双色渐变底上文字一律 #fff
 *
 * HSL 值为「H S% L%」无逗号格式（与 tailwind hsl(var(--x)) 配套）。
 */

export interface ThemeTokens {
  background: string
  foreground: string
  card: string
  cardForeground: string
  primary: string
  primaryForeground: string
  secondary: string
  secondaryForeground: string
  muted: string
  mutedForeground: string
  accent: string
  accentForeground: string
  destructive: string
  destructiveForeground: string
  border: string
  input: string
  ring: string
  /** 圆角（rem），随主题走 */
  radius: string
  /** 主渐变（CSS background-image 值）；底上文字一律白 */
  primaryGrad: string
  /** 次渐变；底上文字一律白 */
  secondaryGrad: string
}

export interface ThemeDef {
  id: string
  /** 设置页展示名 */
  name: string
  light: ThemeTokens
  dark: ThemeTokens
}

export type ThemeMode = 'light' | 'dark'

export const THEMES: Record<string, ThemeDef> = {
  studio: {
    id: 'studio',
    name: '影棚暗房',
    light: {
      background: '240 20% 97%',
      foreground: '240 30% 12%',
      card: '0 0% 100%',
      cardForeground: '240 30% 12%',
      primary: '262 83% 58%', // #7c3aed
      primaryForeground: '0 0% 100%',
      secondary: '258 90% 66%', // #8b5cf6（官网主紫）
      secondaryForeground: '0 0% 100%',
      muted: '240 20% 94%',
      mutedForeground: '240 12% 40%',
      accent: '258 60% 95%',
      accentForeground: '262 83% 30%',
      destructive: '0 72% 51%',
      destructiveForeground: '0 0% 100%',
      border: '240 15% 88%',
      input: '240 15% 84%',
      ring: '258 90% 66%',
      // 全主题统一 0.75rem：切主题只换颜色，不连卡片圆角几何一起跳（2026-11-12 用户拍板）
      radius: '0.75rem',
      primaryGrad: 'linear-gradient(135deg, #7c3aed, #8b5cf6)',
      secondaryGrad: 'linear-gradient(135deg, #8b5cf6, #a78bfa)'
    },
    dark: {
      background: '240 30% 4.5%', // #08080f（官网同款深底）
      foreground: '240 33% 93.5%', // #e9e9f4
      card: '240 32% 9.2%', // #10101f（官网 panel）
      cardForeground: '240 33% 93.5%',
      primary: '258 90% 66%', // #8b5cf6
      primaryForeground: '0 0% 100%',
      secondary: '255 92% 76%', // #a78bfa（官网亮紫）
      secondaryForeground: '240 30% 5%',
      muted: '240 35% 12%', // #14142a（官网 panel-2）
      mutedForeground: '240 14% 66%', // #9c9cb4
      accent: '240 35% 14%',
      accentForeground: '240 33% 93.5%',
      destructive: '0 72% 60%',
      destructiveForeground: '0 0% 100%',
      border: '256 44% 18%',
      input: '256 40% 24%',
      ring: '255 92% 76%',
      radius: '0.75rem',
      primaryGrad: 'linear-gradient(135deg, #8b5cf6, #a78bfa)',
      secondaryGrad: 'linear-gradient(135deg, #6d28d9, #8b5cf6)'
    }
  },
  nebula: {
    id: 'nebula',
    name: '星云之梦',
    light: {
      background: '270 57% 97%', // #f8f4fc
      foreground: '279 68% 19%', // #3c1053
      card: '0 0% 100%', // #ffffff
      cardForeground: '279 68% 19%',
      primary: '275 50% 38%', // #6a3093（主渐变深端，实色场景用）
      primaryForeground: '0 0% 100%',
      secondary: '260 100% 44%', // #4a00e0（次渐变深端）
      secondaryForeground: '0 0% 100%',
      muted: '270 45% 94%',
      mutedForeground: '274 60% 34%', // #5e238c
      accent: '271 55% 93%',
      accentForeground: '279 68% 19%',
      destructive: '0 72% 51%',
      destructiveForeground: '0 0% 100%',
      border: '272 40% 88%',
      input: '272 40% 84%',
      ring: '275 95% 65%', // #a044ff（主渐变亮端）
      radius: '0.75rem',
      primaryGrad: 'linear-gradient(135deg, #6a3093, #a044ff)',
      secondaryGrad: 'linear-gradient(135deg, #8e2de2, #4a00e0)'
    },
    dark: {
      background: '267 41% 11%', // #1a1026
      foreground: '264 59% 93%', // #ece4f8
      card: '267 36% 15%', // #241833
      cardForeground: '264 59% 93%',
      primary: '269 100% 63%', // #a044ff（暗色下取渐变亮端做实色）
      primaryForeground: '0 0% 100%',
      secondary: '272 76% 53%', // #8e2de2
      secondaryForeground: '0 0% 100%',
      muted: '265 35% 17%', // #2a1d3c
      mutedForeground: '264 42% 75%', // #b9a3d9
      accent: '262 36% 22%', // #33244d
      accentForeground: '264 59% 93%',
      destructive: '0 72% 60%',
      destructiveForeground: '0 0% 100%',
      border: '264 32% 24%', // #3a2a52
      input: '264 30% 30%',
      ring: '275 95% 65%', // #a044ff
      radius: '0.75rem',
      primaryGrad: 'linear-gradient(135deg, #7c3aed, #b366ff)',
      secondaryGrad: 'linear-gradient(135deg, #a35cff, #6a2ae0)'
    }
  },
  lively: {
    id: 'lively',
    name: '活泼鲜明',
    light: {
      background: '0 0% 100%',
      foreground: '195 83% 38%', // #118ab2（用户点名文字主色）
      card: '210 17% 98%', // #f8f9fa
      cardForeground: '195 83% 38%',
      primary: '346 84% 61%', // #ef476f
      primaryForeground: '0 0% 100%',
      secondary: '164 95% 43%', // #06d6a0
      secondaryForeground: '0 0% 0%', // textOnSecondary #000000
      muted: '210 20% 95%',
      mutedForeground: '14 90% 69%', // #f78c6b（用户点名文字次色）
      accent: '346 100% 93%',
      accentForeground: '346 84% 30%',
      destructive: '0 72% 51%',
      destructiveForeground: '0 0% 100%',
      border: '346 30% 90%',
      input: '346 30% 85%',
      ring: '346 84% 61%',
      radius: '0.75rem',
      primaryGrad: 'linear-gradient(135deg, #ef476f, #f78c6b)',
      secondaryGrad: 'linear-gradient(135deg, #06d6a0, #118ab2)'
    },
    dark: {
      background: '205 35% 9%',
      foreground: '196 60% 92%',
      card: '205 28% 13%',
      cardForeground: '196 60% 92%',
      primary: '346 84% 61%',
      primaryForeground: '0 0% 100%',
      secondary: '164 95% 50%',
      secondaryForeground: '0 0% 0%',
      muted: '205 24% 17%',
      mutedForeground: '200 25% 72%',
      accent: '205 24% 22%',
      accentForeground: '196 60% 92%',
      destructive: '0 72% 60%',
      destructiveForeground: '0 0% 100%',
      border: '204 22% 24%',
      input: '204 20% 30%',
      ring: '346 84% 61%',
      radius: '0.75rem',
      primaryGrad: 'linear-gradient(135deg, #ef476f, #f78c6b)',
      secondaryGrad: 'linear-gradient(135deg, #06d6a0, #118ab2)'
    }
  },
  grassland: {
    id: 'grassland',
    name: '草原之歌',
    light: {
      background: '0 0% 100%',
      foreground: '164 86% 16%', // #064e3b
      card: '138 76% 97%', // #f0fdf4（用户点名面板色）
      cardForeground: '164 86% 16%',
      primary: '162 94% 24%', // #047857
      primaryForeground: '0 0% 100%',
      secondary: '160 84% 39%', // #10b981
      secondaryForeground: '0 0% 100%',
      muted: '152 50% 94%',
      mutedForeground: '220 9% 46%', // #6b7280
      accent: '152 76% 90%',
      accentForeground: '164 86% 16%',
      destructive: '0 72% 51%',
      destructiveForeground: '0 0% 100%',
      border: '152 40% 88%',
      input: '152 36% 84%',
      ring: '160 84% 39%',
      radius: '0.75rem',
      primaryGrad: 'linear-gradient(135deg, #047857, #34d399)',
      secondaryGrad: 'linear-gradient(135deg, #10b981, #6ee7b7)'
    },
    dark: {
      background: '164 40% 8%',
      foreground: '150 45% 92%',
      card: '163 34% 12%',
      cardForeground: '150 45% 92%',
      primary: '160 84% 45%',
      primaryForeground: '0 0% 100%',
      secondary: '158 78% 52%',
      secondaryForeground: '0 0% 100%',
      muted: '162 28% 16%',
      mutedForeground: '155 22% 72%',
      accent: '162 28% 21%',
      accentForeground: '150 45% 92%',
      destructive: '0 72% 60%',
      destructiveForeground: '0 0% 100%',
      border: '161 26% 24%',
      input: '161 24% 30%',
      ring: '158 78% 52%',
      radius: '0.75rem',
      primaryGrad: 'linear-gradient(135deg, #059669, #34d399)',
      secondaryGrad: 'linear-gradient(135deg, #10b981, #6ee7b7)'
    }
  },
  candy: {
    id: 'candy',
    name: '糖果乐园',
    light: {
      background: '0 0% 100%',
      foreground: '0 0% 24%', // #3d3d3d
      card: '210 17% 98%', // #f8f9fa
      cardForeground: '0 0% 24%',
      primary: '209 100% 82%', // #a2d2ff
      primaryForeground: '0 0% 100%',
      secondary: '337 100% 89%', // #ffc8dd
      secondaryForeground: '0 0% 0%',
      muted: '300 40% 95%',
      mutedForeground: '218 17% 62%', // #8d99ae
      accent: '337 100% 93%',
      accentForeground: '0 0% 24%',
      destructive: '0 72% 51%',
      destructiveForeground: '0 0% 100%',
      border: '320 40% 90%',
      input: '320 35% 86%',
      ring: '209 100% 82%',
      radius: '0.75rem',
      primaryGrad: 'linear-gradient(135deg, #a2d2ff, #ffc8dd)',
      secondaryGrad: 'linear-gradient(135deg, #ffc8dd, #cdb4db)'
    },
    dark: {
      background: '320 22% 10%',
      foreground: '320 35% 92%',
      card: '318 18% 14%',
      cardForeground: '320 35% 92%',
      primary: '209 100% 82%',
      primaryForeground: '0 0% 100%',
      secondary: '337 100% 89%',
      secondaryForeground: '0 0% 0%',
      muted: '318 16% 18%',
      mutedForeground: '320 20% 74%',
      accent: '318 16% 23%',
      accentForeground: '320 35% 92%',
      destructive: '0 72% 60%',
      destructiveForeground: '0 0% 100%',
      border: '317 15% 26%',
      input: '317 14% 32%',
      ring: '209 100% 82%',
      radius: '0.75rem',
      primaryGrad: 'linear-gradient(135deg, #a2d2ff, #ffc8dd)',
      secondaryGrad: 'linear-gradient(135deg, #ffc8dd, #cdb4db)'
    }
  },
  sky: {
    id: 'sky',
    name: '蓝天白云',
    light: {
      background: '0 0% 100%',
      foreground: '217 33% 17%', // #1e293b
      card: '210 40% 98%', // #f8fafc
      cardForeground: '217 33% 17%',
      primary: '221 83% 53%', // #2563eb
      primaryForeground: '0 0% 100%',
      secondary: '215 16% 47%', // #64748b
      secondaryForeground: '0 0% 100%',
      muted: '214 60% 95%',
      mutedForeground: '215 16% 47%',
      accent: '214 95% 93%', // #dbeafe
      accentForeground: '217 33% 17%',
      destructive: '0 72% 51%',
      destructiveForeground: '0 0% 100%',
      border: '214 45% 88%',
      input: '214 40% 84%',
      ring: '221 83% 53%',
      radius: '0.75rem',
      primaryGrad: 'linear-gradient(135deg, #2563eb, #60a5fa)',
      secondaryGrad: 'linear-gradient(135deg, #475569, #94a3b8)'
    },
    dark: {
      background: '222 45% 8%',
      foreground: '214 50% 93%',
      card: '221 40% 12%',
      cardForeground: '214 50% 93%',
      primary: '217 91% 60%',
      primaryForeground: '0 0% 100%',
      secondary: '215 20% 55%',
      secondaryForeground: '0 0% 100%',
      muted: '220 32% 16%',
      mutedForeground: '215 25% 72%',
      accent: '220 32% 21%',
      accentForeground: '214 50% 93%',
      destructive: '0 72% 60%',
      destructiveForeground: '0 0% 100%',
      border: '219 30% 24%',
      input: '219 28% 30%',
      ring: '217 91% 60%',
      radius: '0.75rem',
      primaryGrad: 'linear-gradient(135deg, #3b82f6, #60a5fa)',
      secondaryGrad: 'linear-gradient(135deg, #64748b, #94a3b8)'
    }
  },
  classic: {
    id: 'classic',
    name: '古典主义',
    /* PC 桌面软件最常见的默认观感：灰白中性底、深灰文字、系统蓝点缀（Windows 同款 #0078d4）。
     * 刻意不带氛围倾向——灰阶全走 0 饱和度，只有 primary/ring 一点蓝。 */
    light: {
      background: '0 0% 95%', // #f2f2f2（Windows 应用窗体底）
      foreground: '0 0% 12%', // #1f1f1f
      card: '0 0% 100%', // #ffffff
      cardForeground: '0 0% 12%',
      primary: '206 100% 42%', // #0078d4
      primaryForeground: '0 0% 100%',
      secondary: '210 14% 53%', // #708090（石板灰，中性次色）
      secondaryForeground: '0 0% 100%',
      muted: '0 0% 93%', // #ededed
      mutedForeground: '0 0% 45%', // #737373
      accent: '206 60% 93%',
      accentForeground: '206 100% 35%',
      destructive: '0 72% 51%',
      destructiveForeground: '0 0% 100%',
      border: '0 0% 85%', // #d9d9d9
      input: '0 0% 80%',
      ring: '206 100% 42%',
      radius: '0.75rem',
      primaryGrad: 'linear-gradient(135deg, #0078d4, #4aa8e0)',
      secondaryGrad: 'linear-gradient(135deg, #5b9bd5, #8ab6d6)'
    },
    dark: {
      background: '0 0% 12%', // #1f1f1f（Windows 暗色窗体底）
      foreground: '0 0% 93%', // #ededed
      card: '0 0% 16%', // #292929
      cardForeground: '0 0% 93%',
      primary: '206 100% 55%', // #2e9be6（暗底上提亮一档）
      primaryForeground: '0 0% 100%',
      secondary: '210 10% 55%',
      secondaryForeground: '0 0% 100%',
      muted: '0 0% 20%', // #333333
      mutedForeground: '0 0% 65%',
      accent: '0 0% 24%',
      accentForeground: '0 0% 93%',
      destructive: '0 72% 60%',
      destructiveForeground: '0 0% 100%',
      border: '0 0% 28%',
      input: '0 0% 34%',
      ring: '206 100% 60%',
      radius: '0.75rem',
      primaryGrad: 'linear-gradient(135deg, #2e9be6, #5cb3ec)',
      secondaryGrad: 'linear-gradient(135deg, #6b7f93, #8fa5b8)'
    }
  }
}

export const DEFAULT_THEME_ID = 'studio'
/** 软件默认暗色：内容创作工具长时间盯屏，出厂就给深底（2026-11-12 用户拍板） */
export const DEFAULT_MODE: ThemeMode = 'dark'

/** 令牌 → CSS 变量名映射（注入与读取共用一份，防止两处漂移） */
export const TOKEN_TO_VAR: Record<keyof ThemeTokens, string> = {
  background: '--background',
  foreground: '--foreground',
  card: '--card',
  cardForeground: '--card-foreground',
  primary: '--primary',
  primaryForeground: '--primary-foreground',
  secondary: '--secondary',
  secondaryForeground: '--secondary-foreground',
  muted: '--muted',
  mutedForeground: '--muted-foreground',
  accent: '--accent',
  accentForeground: '--accent-foreground',
  destructive: '--destructive',
  destructiveForeground: '--destructive-foreground',
  border: '--border',
  input: '--input',
  ring: '--ring',
  radius: '--radius',
  primaryGrad: '--primary-grad',
  secondaryGrad: '--secondary-grad'
}

export interface ThemePrefs {
  themeId: string
  mode: ThemeMode
}

const PREF_THEME_KEY = 'takeone.theme'
const PREF_MODE_KEY = 'takeone.mode'
const PREF_CARD_ALPHA_KEY = 'takeone.cardAlpha'
const PREF_REDUCE_MOTION_KEY = 'takeone.reduceMotion'

/** 卡片底色不透明度（百分比）：0 = 完全透出背景，100 = 实色；默认仍给可读的 70 */
export const CARD_ALPHA_MIN = 0
export const CARD_ALPHA_MAX = 100
export const DEFAULT_CARD_ALPHA = 70

/** 读卡片不透明度（缺省/非法值回默认；越界夹到 0 到 100） */
export function readCardAlpha(storage: Storage | undefined): number {
  const raw = storage?.getItem(PREF_CARD_ALPHA_KEY)
  /* 必须挡掉 null 与空串：Number(null) 与 Number('') 都是 0，
   * 下限放开到 0 之后就等于「没存过也当 0」，首次启动卡片会整片透明 */
  if (raw === null || raw === undefined || raw === '') return DEFAULT_CARD_ALPHA
  const value = Number(raw)
  if (!Number.isFinite(value)) return DEFAULT_CARD_ALPHA
  return Math.min(CARD_ALPHA_MAX, Math.max(CARD_ALPHA_MIN, Math.round(value)))
}

export function writeCardAlpha(storage: Storage | undefined, alpha: number): void {
  try {
    storage?.setItem(PREF_CARD_ALPHA_KEY, String(alpha))
  } catch {
    // localStorage 被禁用时静默降级：本次会话仍生效，只是不持久化
  }
}

/** 只给卡片底色一个 alpha 变量——不要给卡片加 opacity，否则里面预览画面也会被淡化 */
export function applyCardAlpha(root: HTMLElement, alpha: number): void {
  root.style.setProperty('--card-alpha', String(alpha / 100))
}

/**
 * 减少动态效果（设置页开关，**默认关**）：打开后撤掉玻璃卡 hover 的卡内发光、
 * 把编辑器背景跟随的取样降到 15Hz。这是用户自己的偏好，不是系统
 * prefers-reduced-motion 的镜像——两件事各管各的，系统那套仍由 CSS 媒体查询处理。
 */
export const DEFAULT_REDUCE_MOTION = false
/** 背景跟随的取样上限：正常 30Hz（跟得上工程帧率），减少动态时 15Hz */
export const AMBIENT_FPS_FULL = 30
export const AMBIENT_FPS_REDUCED = 15

/** 读「减少动态效果」（只认 '1'；没存过、空串、别的值一律当关） */
export function readReduceMotion(storage: Storage | undefined): boolean {
  return storage?.getItem(PREF_REDUCE_MOTION_KEY) === '1'
}

export function writeReduceMotion(storage: Storage | undefined, on: boolean): void {
  try {
    storage?.setItem(PREF_REDUCE_MOTION_KEY, on ? '1' : '0')
  } catch {
    // localStorage 被禁用时静默降级：本次会话仍生效，只是不持久化
  }
}

/** 挂到根元素上给 CSS 用：`html[data-reduce-motion='true'] .card-glass:hover` 撤发光 */
export function applyReduceMotion(root: HTMLElement, on: boolean): void {
  if (on) root.setAttribute('data-reduce-motion', 'true')
  else root.removeAttribute('data-reduce-motion')
}

/**
 * 历史版本把偏好存在别的前缀下：按后缀认领一次（不写回旧名、不删用户数据），
 * 免得 key 改名后主题与明暗被重置。存储不可枚举时安静跳过。
 */
function legacyPref(
  storage: Storage | undefined,
  suffix: string,
  canonical: string
): string | null {
  try {
    const n = Number(storage?.length ?? 0)
    for (let i = 0; i < n; i++) {
      const key = storage?.key(i)
      if (key && key !== canonical && key.endsWith(`.${suffix}`)) {
        return storage?.getItem(key) ?? null
      }
    }
  } catch {
    // localStorage 被禁用 / key() 抛错：直接用默认，不让启动页炸掉
  }
  return null
}

/** 读偏好（缺省回默认；localStorage key 单一来源） */
export function readThemePrefs(storage: Storage | undefined): ThemePrefs {
  const themeId =
    storage?.getItem(PREF_THEME_KEY) ??
    legacyPref(storage, 'theme', PREF_THEME_KEY) ??
    DEFAULT_THEME_ID
  /* 存过的偏好原样认领；没存过才落 DEFAULT_MODE（现在是暗色）。 */
  const storedMode =
    storage?.getItem(PREF_MODE_KEY) ?? legacyPref(storage, 'mode', PREF_MODE_KEY) ?? DEFAULT_MODE
  const mode: ThemeMode = storedMode === 'light' ? 'light' : 'dark'
  return { themeId: THEMES[themeId] ? themeId : DEFAULT_THEME_ID, mode }
}

export function writeThemePrefs(storage: Storage | undefined, prefs: ThemePrefs): void {
  try {
    storage?.setItem(PREF_THEME_KEY, prefs.themeId)
    storage?.setItem(PREF_MODE_KEY, prefs.mode)
  } catch {
    // localStorage 被禁用（隐私模式/磁盘满）时静默降级：本次会话仍生效，只是不持久化
  }
}

/** 把一套令牌写到根元素（documentElement）上——ThemeProvider 与首帧预注入共用 */
export function applyThemeTokens(root: HTMLElement, tokens: ThemeTokens): void {
  const style = root.style
  for (const key of Object.keys(TOKEN_TO_VAR) as Array<keyof ThemeTokens>) {
    style.setProperty(TOKEN_TO_VAR[key], tokens[key])
  }
}
