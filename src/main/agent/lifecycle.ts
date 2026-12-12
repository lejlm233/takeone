/**
 * 内部 AI 的生命周期收口（M18）：`<userData>/agent/` 三条流水的过期规则。
 *
 * 口径与 journal 归档同一套：切分是纯函数（坏时间戳一律留着，宁可少删），落盘由调用方做；
 * 触发点是「打开工程时顺带清扫」——不造定时器，也不额外开一条后台任务。
 */

/** 过程记录留 30 天：会话/任务书/run 账都是过程，工程目录里的 project.json 才是事实 */
export const AGENT_ARTIFACT_MAX_AGE_MS = 30 * 86_400_000

export interface StaleCandidate {
  key: string
  /** 最后活动时间（毫秒）：NaN/Inf 视为「读不准」，不摘 */
  mtimeMs: number
}

/**
 * 挑出过期的条目（纯函数，可单测）：只按整条的最后活动时间，不挑单行。
 * keepKey 永远留着——刚打开的那条会话正是用户要继续用的，不能被这次清扫端掉。
 */
export function pickExpired(
  found: StaleCandidate[],
  now = Date.now(),
  maxAgeMs = AGENT_ARTIFACT_MAX_AGE_MS,
  keepKey = ''
): string[] {
  const cutoff = now - maxAgeMs
  return found
    .filter((f) => f.key !== keepKey && Number.isFinite(f.mtimeMs) && f.mtimeMs < cutoff)
    .map((f) => f.key)
}
