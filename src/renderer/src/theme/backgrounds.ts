/**
 * 应用背景注册表（纯数据）——与 themes.ts 同款思路：背景是数据，不是写死的 CSS。
 * 加一款背景 = 往 BACKGROUNDS 加一项，设置页自动多一个选项；切换 = 换注入的 --app-bg。
 *
 * 每项亮/暗各一条 background-image 值，颜色一律令牌（hsl(var(--*) / α)），
 * 六套主题自动各自着色。零资源文件：全部 CSS 渐变（品牌红线：纹理不引图片）。
 * 消费点唯一：main.css 的 body::before；首帧防闪由 main.tsx 在 React 挂载前预注入。
 */
import type { ThemeMode } from './themes'

export interface BackgroundDef {
  id: string
  /** 设置页展示名 */
  name: string
  light: string
  dark: string
}

export const DEFAULT_BG_ID = 'ambient'

export const BACKGROUNDS: Record<string, BackgroundDef> = {
  ambient: {
    id: 'ambient',
    name: '默认氛围',
    /* 亮色默认也带一层大尺度光斑：纯平底色下半透明卡片几乎透不出东西，
     * 这点底色给玻璃卡一个可被透出的背景，同时保持柔和不过色 */
    light:
      'radial-gradient(980px 600px at 78% 8%, hsl(var(--primary) / 0.16), transparent 66%), radial-gradient(840px 520px at 4% 36%, hsl(var(--secondary) / 0.13), transparent 62%), radial-gradient(1100px 640px at 50% 114%, hsl(var(--primary) / 0.07), transparent 70%)',
    dark: 'radial-gradient(860px 500px at 74% 12%, hsl(var(--primary) / 0.05), transparent 64%), radial-gradient(700px 420px at 4% 30%, hsl(var(--secondary) / 0.04), transparent 60%)'
  },
  spotlight: {
    id: 'spotlight',
    name: '影棚光斑',
    light:
      'radial-gradient(900px 540px at 78% 10%, hsl(var(--primary) / 0.07), transparent 66%), radial-gradient(760px 460px at 6% 34%, hsl(var(--secondary) / 0.06), transparent 62%)',
    dark: 'radial-gradient(900px 540px at 78% 10%, hsl(var(--primary) / 0.12), transparent 66%), radial-gradient(760px 460px at 6% 34%, hsl(var(--secondary) / 0.09), transparent 62%), radial-gradient(1200px 700px at 50% 110%, hsl(var(--primary) / 0.06), transparent 70%)'
  },
  grid: {
    id: 'grid',
    name: '分镜网格',
    light:
      'repeating-linear-gradient(0deg, hsl(var(--primary) / 0.05) 0 1px, transparent 1px 48px), repeating-linear-gradient(90deg, hsl(var(--primary) / 0.05) 0 1px, transparent 1px 48px), radial-gradient(860px 500px at 74% 12%, hsl(var(--primary) / 0.05), transparent 64%)',
    dark: 'repeating-linear-gradient(0deg, hsl(var(--primary) / 0.06) 0 1px, transparent 1px 48px), repeating-linear-gradient(90deg, hsl(var(--primary) / 0.06) 0 1px, transparent 1px 48px), radial-gradient(860px 500px at 74% 12%, hsl(var(--primary) / 0.05), transparent 64%)'
  },
  nebula: {
    id: 'nebula',
    name: '星云渐变',
    light:
      'radial-gradient(720px 480px at 20% 16%, hsl(var(--primary) / 0.08), transparent 65%), radial-gradient(820px 520px at 82% 30%, hsl(var(--secondary) / 0.07), transparent 66%), radial-gradient(900px 600px at 50% 96%, hsl(var(--primary) / 0.05), transparent 70%)',
    dark: 'radial-gradient(720px 480px at 20% 16%, hsl(var(--primary) / 0.14), transparent 65%), radial-gradient(820px 520px at 82% 30%, hsl(var(--secondary) / 0.1), transparent 66%), radial-gradient(900px 600px at 50% 96%, hsl(var(--primary) / 0.08), transparent 70%)'
  },
  plain: {
    id: 'plain',
    name: '纯净无纹',
    light: 'none',
    dark: 'none'
  }
}

const BG_PREF_KEY = 'takeone.bg'

/** 读偏好（非法 id 回默认；存储不可用时安静降级） */
export function readBackgroundId(storage: Storage | undefined): string {
  let id: string | null = null
  try {
    id = storage?.getItem(BG_PREF_KEY) ?? null
  } catch {
    // localStorage 被禁用：用默认，不让启动炸掉
  }
  return id && BACKGROUNDS[id] ? id : DEFAULT_BG_ID
}

export function writeBackgroundId(storage: Storage | undefined, id: string): void {
  try {
    storage?.setItem(BG_PREF_KEY, id)
  } catch {
    // 隐私模式/磁盘满：本次会话仍生效，只是不持久化
  }
}

/** 把选中背景写到根元素 CSS 变量——ThemeProvider 与首帧预注入共用 */
export function applyBackground(root: HTMLElement, id: string, mode: ThemeMode): void {
  const def = BACKGROUNDS[id] ?? BACKGROUNDS[DEFAULT_BG_ID]
  root.style.setProperty('--app-bg', def[mode])
}
