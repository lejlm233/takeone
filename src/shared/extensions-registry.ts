/**
 * 参考库契约（纯数据单源）：给内部 AI 与 MCP 的 list_extensions / read_ref 通道用。
 * 现在只有一份随包内置的风格图鉴（builtin-styles）——不需要下载、不进安装流程。
 * 早先「浅克隆外部参考仓库」的可安装拓展已整体移除：依赖本机 git 与网络镜像、
 * 覆盖的技法面太窄，收益不稳定。参考库只剩包内文本，AI 读它找风格方向。
 * node-free：主进程、renderer、node:test 直吃。
 */
import { z } from 'zod'

/** 内置风格图鉴的虚拟 id：dir 指向包内文本根 */
export const BUILTIN_STYLES_EXTENSION_ID = 'builtin-styles'

/** list_extensions / GET /extensions 的条目：AI 只需要名字、本地目录、它教会什么 */
export const cardExtensionSchema = z.object({
  id: z.string(),
  name: z.string(),
  dir: z.string(),
  note: z.string()
})
export type CardExtension = z.infer<typeof cardExtensionSchema>

export const cardExtensionListSchema = z.array(cardExtensionSchema)
