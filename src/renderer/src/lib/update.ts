/**
 * 检查更新的渲染层状态钩子（从组件里拆出来，组件文件只留 UI 供 fast refresh）。
 *
 * 网络只走主进程 /system/update-check；拉取失败静默，不弹错误框。首页挂载即查一次
 * （主进程 1 小时缓存挡网络抖动），设置页「检查更新」手动 force 绕过缓存。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchUpdate } from './backend'
import { UPDATE_LAST_CHECK_KEY, type UpdateState } from '../../../shared/update.ts'

export interface UpdateCheck {
  state: UpdateState | null
  open: boolean
  setOpen: (open: boolean) => void
  checking: boolean
  /** force=true 绕过主进程缓存（设置页手动检查用） */
  check: (force?: boolean) => Promise<void>
}

export function useUpdateCheck(): UpdateCheck {
  const [state, setState] = useState<UpdateState | null>(null)
  const [open, setOpen] = useState(false)
  const [checking, setChecking] = useState(false)
  /** StrictMode 双挂载只查一次；手动 force 不受它挡 */
  const once = useRef(false)

  const check = useCallback(async (force = false) => {
    if (!force && once.current) return
    once.current = true
    setChecking(true)
    try {
      setState(await fetchUpdate(force))
      try {
        window.localStorage.setItem(UPDATE_LAST_CHECK_KEY, String(Date.now()))
      } catch {
        // 存储不可用不影响这次结果
      }
    } catch {
      // 检查更新是后台小事：失败静默，不弹框也不显示图标
    } finally {
      setChecking(false)
    }
  }, [])

  useEffect(() => {
    // 延后到 effect 之后：setChecking 不能在 effect 体里同步触发
    const id = setTimeout(() => void check(false), 0)
    return () => clearTimeout(id)
  }, [check])

  return { state, open, setOpen, checking, check }
}
