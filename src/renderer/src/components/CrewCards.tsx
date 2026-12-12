/**
 * 设置页「角色」的六张街机选人卡（官网 02 THE CREW 的客户端版）。
 *
 * 只做展示 + 选角：模型/思考档这些配置留在 SettingsPage 的底部 dock 里，
 * 卡里不塞表单控件——悬停展开台词时把下拉框一起推来推去很难用。
 * 选中态与 hover 同款（彩色立绘 + 卡向上长高 + 台词展开），让「现在配的是谁」一眼可见。
 *
 * 官网新版的「活立绘」也跟着对齐：每张卡是 .crew-live（按原图比例定宽）+ .crew-shift
 * （JS 每帧只改它，做视差与呼吸）+ 两个 canvas（WebGL 发丝流动 / 光尘）。
 * 悬停、键盘聚焦、被选中三者任一成立就让那张卡活起来；都没了就缓回静态图。
 * WebGL 纹理走 crew-textures.ts 的内联 data URL（同源），打包成片后 file:// 下也一定生效；
 * 真拿不到 WebGL 时动画模块会自己降级，卡面不会白掉。
 */
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { cn } from '../lib/utils'
import { CREW_CARDS, type CrewCard, type CrewRoleId } from '../pages/crew-cards'
import { CREW_MASKS, CREW_TEXTURES } from './crew-textures'
import { attachCrewLive, type CrewLiveHandle } from './crew-live'
import '../assets/crew.css'

interface CrewCardsProps {
  /** null = 没有选中（配置弹窗关着），所有卡回到灰度未选态 */
  selected: CrewRoleId | null
  onSelect: (id: CrewRoleId) => void
  /** 每张卡脚下那行模型摘要：让分配结果不用逐张点开也能扫一眼 */
  modelBadge: (id: CrewRoleId) => string
}

export function CrewCards({ selected, onSelect, modelBadge }: CrewCardsProps): React.JSX.Element {
  const [hovered, setHovered] = useState<CrewRoleId | null>(null)
  const [focused, setFocused] = useState<CrewRoleId | null>(null)
  const cardEls = useRef<Partial<Record<CrewRoleId, HTMLButtonElement | null>>>({})
  const handles = useRef<Map<CrewRoleId, CrewLiveHandle | null>>(new Map())

  // 挂载时给六张卡各挂一份动画；卸载（切到别的设置页）时收掉 rAF 与全部监听
  useEffect(() => {
    const map = handles.current
    CREW_CARDS.forEach((card, index) => {
      const el = cardEls.current[card.id]
      if (el) {
        map.set(card.id, attachCrewLive(el, index, CREW_TEXTURES[card.id], CREW_MASKS[card.id]))
      }
    })
    return () => {
      map.forEach((handle) => handle?.dispose())
      map.clear()
    }
  }, [])

  // 选中态也算「活」：点开的卡在配置期间一直亮着，不只是鼠标掠过那一下
  useEffect(() => {
    for (const card of CREW_CARDS) {
      const engaged = card.id === hovered || card.id === focused || card.id === selected
      const handle = handles.current.get(card.id)
      if (engaged) handle?.engage()
      else handle?.disengage()
    }
  }, [hovered, focused, selected])

  return (
    <div className="crew-scroll">
      <div className="crew-grid">
        {CREW_CARDS.map((card: CrewCard) => (
          <button
            key={card.id}
            ref={(el) => {
              cardEls.current[card.id] = el
            }}
            type="button"
            className={cn('crew-card', selected === card.id && 'is-active')}
            style={
              {
                '--crew-tone': card.tone,
                '--crew-tone-rgb': card.toneRgb
              } as CSSProperties
            }
            aria-pressed={selected === card.id}
            title={`${card.name}｜${card.label}｜MBTI：${card.mbti}｜${card.persona}${selected === card.id ? '｜再次点击取消选中' : ''}`}
            onClick={() => onSelect(card.id)}
            onPointerEnter={(e) => {
              if (e.pointerType === 'mouse' || !e.pointerType) setHovered(card.id)
            }}
            onPointerLeave={(e) => {
              if (e.pointerType === 'mouse' || !e.pointerType) {
                setHovered((cur) => (cur === card.id ? null : cur))
              }
            }}
            onFocus={() => setFocused(card.id)}
            onBlur={() => setFocused((cur) => (cur === card.id ? null : cur))}
          >
            <span className="crew-portrait" aria-hidden="true">
              <span className="crew-live" style={{ '--crew-ar': card.ar } as CSSProperties}>
                <span className="crew-shift">
                  <img src={card.portrait} alt="" draggable={false} />
                  <canvas className="crew-gl" />
                  <canvas className="crew-dust" />
                </span>
              </span>
            </span>
            <span className="crew-body">
              <span className="crew-label">{card.en}</span>
              <span className="crew-name">
                {card.name}
                <span className="crew-chip">{card.label}</span>
                <span className="crew-chip crew-chip--mono">{card.mbti.slice(0, 4)}</span>
              </span>
              <span className="crew-quote">{card.quote}</span>
              <span className="crew-note">{card.note}</span>
              <span className="crew-model">{modelBadge(card.id)}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}
