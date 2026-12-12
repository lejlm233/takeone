/**
 * settings.json 读写（主进程侧，node:fs）。
 * 读不到/坏 json 一律回退缺省并点名——设置坏了不能把 app 带进沟里。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  migrateAgentModels,
  migrateProjectPaths,
  normalizeAgentProvider,
  normalizeProjectRegistry,
  parseSettings,
  resumeLastProjectOf,
  type AppSettings
} from '../shared/settings-schema.ts'

export function defaultProjectsDir(): string {
  return join(homedir(), 'Documents', 'TakeOneProjects')
}

export class SettingsStore {
  private cache: AppSettings | null = null

  constructor(private readonly userDataDir: string) {}

  private get file(): string {
    return join(this.userDataDir, 'settings.json')
  }

  load(): AppSettings {
    if (this.cache) return this.cache
    if (!existsSync(this.file)) {
      this.cache = {}
      return this.cache
    }
    try {
      const { settings, errors } = parseSettings(JSON.parse(readFileSync(this.file, 'utf8')))
      if (errors.length)
        console.warn(`[settings] settings.json 不符契约，已回退缺省：${errors.join('; ')}`)
      // M18 老单模型配置 → 模型库：迁移只在内存里做，幂等，不擅自改写用户盘上的文件
      // normalizeProjectRegistry：把历史登记里 `C:\a` / `C:/a` 这类同一目录的变体挤成一个（幂等）
      const migrated = migrateAgentModels(normalizeProjectRegistry(migrateProjectPaths(settings)))
      // M20：有模型却存着 stub 的老配置（旧「全局档位」留下的）在这里归一到真实端点，
      // 否则人会一直看着假跑还以为模型没生效
      this.cache = migrated.agent
        ? { ...migrated, agent: normalizeAgentProvider(migrated.agent) }
        : migrated
    } catch (e) {
      console.warn(
        `[settings] settings.json 读不了，已回退缺省：${e instanceof Error ? e.message : String(e)}`
      )
      this.cache = {}
    }
    return this.cache
  }

  save(patch: AppSettings): AppSettings {
    const merged = { ...this.load(), ...patch }
    mkdirSync(this.userDataDir, { recursive: true })
    writeFileSync(this.file, JSON.stringify(merged, null, 2), 'utf8')
    this.cache = merged
    return merged
  }

  get projectsDir(): string {
    return this.load().projectsDir || defaultProjectsDir()
  }

  /** 启动恢复开关（缺省开）：设置页「启动」页改它，主进程启动时读它 */
  get resumeLastProject(): boolean {
    return resumeLastProjectOf(this.load())
  }

  /** 上次打开的工程目录；清空走 save({ lastProjectDir: undefined }) */
  get lastProjectDir(): string {
    return this.load().lastProjectDir?.trim() ?? ''
  }

  /** 推荐入口激活链接；空串 = 没配（清空走 savePromoSourceUrl('')） */
  get promoSourceUrl(): string {
    return this.load().promoSourceUrl?.trim() ?? ''
  }

  savePromoSourceUrl(url: string): void {
    const trimmed = url.trim()
    this.save({ promoSourceUrl: trimmed ? trimmed : undefined })
  }

  /** 推荐卡被用户关掉的时刻（毫秒）；「当天不再显示」按本地时区同一天算，隔天自动再出现 */
  get promoDismissedAt(): number | null {
    const v = this.load().promoDismissedAt
    return typeof v === 'number' && v > 0 ? v : null
  }

  dismissPromo(): void {
    this.save({ promoDismissedAt: Date.now() })
  }
}
