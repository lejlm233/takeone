/**
 * 模型端点请求的超时自动重试。
 *
 * 背景：部分 OpenAI 兼容端点会临时连不上（DNS / TLS / 代理 / 服务端抖动），
 * 过去一次失败就把整条 AI 会话判死，用户只能重发。这里在 pi 的 fetch 注入点上包一层：
 * - 单次连接 10 秒没拿到响应头就超时；
 * - 连接失败 / 超时 / 429 / 5xx 自动重试，最多 10 轮；
 * - 10 轮都失败才把最后一次错误抛给会话，如实报错。
 *
 * 只包「连接与响应头」这一段：拿到响应头后就清掉定时器，流式输出再久也不会被这层掐断。
 * 用户主动取消（外层 signal）立即透传，不重试。
 */
export const API_TIMEOUT_MS = 10_000
export const API_MAX_RETRIES = 10

/** 退避：短等待，避免端点刚恢复就被连续请求打回去；封顶 2 秒 */
function backoffMs(attempt: number): number {
  return Math.min(2000, 250 * Math.max(1, attempt))
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error('已取消'))
      return
    }
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(t)
      reject(signal?.reason ?? new Error('已取消'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * 给 pi provider 用的 fetch：形状与 globalThis.fetch 完全一致。
 * 只重试「连接层」错误；4xx（除 429）原样返回，让上层按业务错误说人话。
 */
export function createResilientFetch(): typeof globalThis.fetch {
  const fetchImpl = globalThis.fetch.bind(globalThis)
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const outer = init?.signal ?? (input instanceof Request ? input.signal : undefined)
    let lastError: unknown = null

    for (let attempt = 0; attempt <= API_MAX_RETRIES; attempt++) {
      if (outer?.aborted) throw outer.reason ?? new Error('已取消')
      const controller = new AbortController()
      const onOuterAbort = (): void => controller.abort(outer?.reason)
      outer?.addEventListener('abort', onOuterAbort, { once: true })
      const timer = setTimeout(
        () => controller.abort(new Error(`连接超时（${API_TIMEOUT_MS / 1000} 秒）`)),
        API_TIMEOUT_MS
      )

      try {
        const res = await fetchImpl(input, { ...init, signal: controller.signal })
        clearTimeout(timer)
        outer?.removeEventListener('abort', onOuterAbort)
        // 限流与服务端临时故障值得重试；其余 4xx 是业务/配置问题，重试没意义
        if ((res.status === 429 || res.status >= 500) && attempt < API_MAX_RETRIES) {
          await sleep(backoffMs(attempt + 1), outer)
          continue
        }
        return res
      } catch (e) {
        clearTimeout(timer)
        outer?.removeEventListener('abort', onOuterAbort)
        if (outer?.aborted) throw e
        lastError = e
        if (attempt >= API_MAX_RETRIES) break
        await sleep(backoffMs(attempt + 1), outer)
      }
    }

    const msg = lastError instanceof Error ? lastError.message : String(lastError ?? '未知错误')
    throw new Error(
      `模型端点连接失败：已按每次 ${API_TIMEOUT_MS / 1000} 秒超时重试 ${API_MAX_RETRIES} 轮后停止。最后错误：${msg}`
    )
  }
}
