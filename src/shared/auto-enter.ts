/**
 * 当前工程变化时，窗口要不要自动切进编辑器（App.tsx 的 3s 轮询用）。
 *
 * 这条闸只服务「外部 AI / MCP 建或打开工程」：那种情况下用户没在界面上点任何东西，
 * 窗口得自己跟过去，否则他停在首页看不见后台开工的过程。
 *
 * 首页自己点「新建工程」是另一回事。那一步只是把片型定死（`project.json.format`），
 * 接下来必须**留在首页**做 S0 讨论：主进程 `handoff()` 明确要求 `status().current`
 * 存在且已定 `format`，讨论态系统提示也写「工程与片型在首页就已定死」。
 * 若轮询一见 current 变化就跳编辑器，「先建工程再对话」就成了永远兑现不了的提示，
 * 首页那块常驻会话区也跟着变成死区。
 *
 * 抑制是有窗口的：begin 打时间戳、done 立刻收掉；万一前端请求没走到 done，
 * 超过 LOCAL_CREATE_WINDOW_MS 自动失效，不会把之后外部打开的工程也一起挡住。
 */
export const LOCAL_CREATE_WINDOW_MS = 15_000

export function shouldAutoEnterEditor(
  /** 这一帧读到的 current.dir；null = 没有工程 */
  dir: string | null,
  /** 上一帧的 current.dir；undefined = 还没对齐过（首帧只对齐，不跳页） */
  lastDir: string | null | undefined,
  /** 首页本地新建工程的开始时间戳；null = 不在窗口内 */
  localCreateAt: number | null,
  now: number
): boolean {
  if (!dir) return false
  if (lastDir === undefined) return false
  if (dir === lastDir) return false
  if (
    localCreateAt !== null &&
    now >= localCreateAt &&
    now - localCreateAt < LOCAL_CREATE_WINDOW_MS
  )
    return false
  return true
}

/**
 * 同工程的成片出现/更新时，停在首页等片的用户要不要跟进编辑器（App.tsx 的 3s 轮询用）。
 *
 * 2026-11-08 实战教训：AI 拿任务卡把片子从头做到尾，deliverable 全程在变，
 * 但那条闸只认 current.dir「变化」——用户停在首页直到成片都出了还看不见。
 * 首帧（lastMp4 undefined）只对齐不跳页；抑制窗口与 dir 闸同一套。
 */
export function shouldEnterEditorForDeliverable(
  /** 这一帧读到的 current.deliverable.mp4；null = 还没出过片 */
  mp4: string | null,
  /** 上一帧的 mp4；undefined = 还没对齐过（首帧只对齐，不跳页） */
  lastMp4: string | null | undefined,
  /** 首页本地新建工程的开始时间戳；null = 不在窗口内 */
  localCreateAt: number | null,
  now: number
): boolean {
  if (!mp4) return false
  if (lastMp4 === undefined) return false
  if (mp4 === lastMp4) return false
  if (
    localCreateAt !== null &&
    now >= localCreateAt &&
    now - localCreateAt < LOCAL_CREATE_WINDOW_MS
  )
    return false
  return true
}
