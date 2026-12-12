/**
 * 检查器（界面回归，2026-11-05）：恢复重构前右侧那一栏，但只读。
 * 旧版这里能重配词、改镜头参数；技能底座之后画面是 AI 写的一份源码，
 * 所以这一栏退化成「选中了什么 + 把它点名给 AI」，不再有任何写入口。
 */
import { IconInfoCircle } from '@tabler/icons-react'
import type { StudioOutline } from '../../../shared/studio-outline.ts'
import type { TimelineSelection } from './Timeline.tsx'
import { styleColor } from './style-tone.ts'

interface InspectorProps {
  outline: StudioOutline
  selected: TimelineSelection | null
  onInsertToken: (sel: TimelineSelection) => void
}

function fmt(sec: number): string {
  return `${sec.toFixed(2)}s`
}

export function Inspector({ outline, selected, onInsertToken }: InspectorProps): React.JSX.Element {
  const shot = selected?.kind === 'shot' ? outline.shots.find((s) => s.id === selected.id) : null
  const seg = selected?.kind === 'seg' ? outline.narration.find((n) => n.id === selected.id) : null

  // 这一镜的风格归属：空 style = 主风格；非空但 STYLE_SET 里找不到 = 引用断了，如实说。
  const variant = shot?.style ? outline.styleSet.find((v) => v.key === shot.style) ?? null : null
  const styleDef = shot ? (shot.style ? variant : outline.styleLock) : null
  const styleName = variant?.slug ?? (shot?.style || outline.styleLock?.slug || '')

  return (
    <section className="flex h-full min-h-0 flex-col gap-2 rounded-lg card-glass p-3 text-[11px]">
      <h2 className="flex shrink-0 items-center gap-1.5 text-sm font-medium text-muted-foreground">
        <IconInfoCircle size={15} stroke={1.8} /> 检查器
      </h2>

      {!selected || (!shot && !seg) ? (
        <p className="leading-relaxed text-muted-foreground">
          点时间轴上的条块看详情。这一栏只读：想改画面、改词、换镜头，直接在指令框里对 AI 说，
          或者把条块拖进去点名它。
        </p>
      ) : (
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto">
          <div className="rounded-md border bg-background px-2 py-1.5">
            <div className="text-muted-foreground">{shot ? '镜头' : '旁白'}</div>
            <div className="mt-0.5 break-all text-sm font-medium">{shot?.id ?? seg?.id}</div>
          </div>
          <div className="rounded-md border bg-background px-2 py-1.5">
            <div className="text-muted-foreground">区间</div>
            <div className="mt-0.5 font-mono tabular-nums">
              {fmt(shot?.t0 ?? seg?.start ?? 0)} → {fmt(shot?.t1 ?? seg?.end ?? 0)}
            </div>
            <div className="mt-0.5 text-muted-foreground">
              时长 {fmt(shot ? shot.t1 - shot.t0 : (seg?.end ?? 0) - (seg?.start ?? 0))}
            </div>
          </div>
          {shot && styleName && (
            <div className="rounded-md border bg-background px-2 py-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">风格</span>
                <span className="flex min-w-0 items-center gap-1 font-medium">
                  <span
                    aria-hidden
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{
                      background: shot.style ? styleColor(shot.style) : 'hsl(var(--muted-foreground))'
                    }}
                  />
                  <span className="truncate">{styleName}</span>
                  <span className="shrink-0 text-[9px] font-normal text-muted-foreground">
                    {shot.style ? `STYLE_SET.${shot.style}` : '主风格'}
                  </span>
                </span>
              </div>
              {shot.style && !variant && (
                <div className="mt-1 text-amber-600">STYLE_SET 里没有 `{shot.style}` 这个键</div>
              )}
              <div className="mt-1 text-muted-foreground">
                这一镜的 move：
                <span className="font-mono text-foreground">{shot.move || '（没写）'}</span>
                {shot.move && styleDef && !styleDef.moves.includes(shot.move) && (
                  <span className="text-amber-600">（不在本风格的 moves 里）</span>
                )}
              </div>
              {styleDef && styleDef.moves.length > 0 && (
                <div className="mt-1 text-muted-foreground">
                  合法 move
                  <div className="mt-0.5 flex flex-wrap gap-1">
                    {styleDef.moves.map((m) => (
                      <span
                        key={m}
                        className={`rounded border px-1 font-mono text-[9px] ${
                          m === shot.move ? 'border-primary text-foreground' : ''
                        }`}
                      >
                        {m}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {styleDef?.signature && (
                <div className="mt-1 text-muted-foreground">
                  签名动作：<span className="text-foreground">{styleDef.signature}</span>
                </div>
              )}
            </div>
          )}

          {seg?.text && (
            <div className="rounded-md border bg-background px-2 py-1.5">
              <div className="text-muted-foreground">旁白文案</div>
              <p className="mt-0.5 leading-relaxed">{seg.text}</p>
            </div>
          )}
          <button
            type="button"
            onClick={() => onInsertToken(selected)}
            className="w-full rounded-md border px-2 py-1.5 text-center transition-colors hover:border-primary hover:text-foreground"
          >
            + 加到指令框
          </button>
        </div>
      )}
    </section>
  )
}
