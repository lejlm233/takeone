/**
 * 出片结果减量（P6-7）：`build.sh` 的整份日志（`qa.raw` / 顶层 `raw`）一次能顶 16k 字，
 * 而结构与 PASS/WARN 都在兄弟字段里。这里把 `raw` 换成尾段 + 原长度，全文仍在 runner 的日志文件里。
 *
 * 放在 shared 是给两条消费者共用：内部 AI 的工具面（agent/tools.ts）与 MCP 桥的阻塞出片路由
 * （skills/build-routes.ts）——两边各写一份就会一边减量一边把 16k 日志原样怼给模型。
 */

/** 构建日志留最后这么多字：qa 结论在前面的结构化字段里，raw 只是给人排错用的 */
export const BUILD_RAW_TAIL = 2400

/** 把一份报告里的 `raw` 换成尾段 + 原长度；qa 的 raw 就挂在这里 */
export function digestReport(o: Record<string, unknown>): Record<string, unknown> {
  if (typeof o.raw !== 'string') return o
  const { raw, ...rest } = o
  return {
    ...rest,
    rawTail: raw.slice(-BUILD_RAW_TAIL),
    rawChars: raw.length,
    rawOmitted: raw.length > BUILD_RAW_TAIL
  }
}

/** 出片结果减量：顶层与 `qa` 两层都过一遍，其余原样透传（不是对象就原样回） */
export function buildDigest(data: unknown): unknown {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return data
  const o = data as Record<string, unknown>
  const top = digestReport(o)
  const qa =
    o.qa && typeof o.qa === 'object' && !Array.isArray(o.qa)
      ? digestReport(o.qa as Record<string, unknown>)
      : o.qa
  return qa === o.qa ? top : { ...top, qa }
}
