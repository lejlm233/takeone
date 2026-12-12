/**
 * 自绘标题栏（窗口去系统样式，titleBarStyle: 'hidden'）：
 * 整条是拖拽区（-webkit-app-region: drag），双击 = 最大化/还原（frameless 不自带，手动补）。
 * 颜色全走语义令牌；栏体不带底色也不画分隔线，整条透明露出 body 背景与氛围光斑。
 *
 * macOS 分支：hidden 标题栏下系统仍会在左上角盖一组交通灯（红关 / 黄最小化 / 绿全屏），
 * 网页又是全尺寸内容窗口，所以左侧留 80px 安全区不放任何东西，自绘的三个窗口按钮全部撤掉，
 * 品牌图标挪到右端；Windows / Linux 仍是「左图标 + 右三按钮」。
 * 不设整窗 transparent：那会丢原生阴影与圆角、影响拖拽，也做不到只让顶栏透明。
 */
import { useEffect, useState } from 'react'
import { IconCopy, IconMinus, IconSquare, IconX } from '@tabler/icons-react'
import { BrandMark } from './BrandMark'

export function TitleBar(): React.JSX.Element {
  const [maximized, setMaximized] = useState(false)
  useEffect(() => {
    const unsub = window.api?.windowControls.onMaximizeState?.(setMaximized)
    return unsub
  }, [])
  const ctl = window.api?.windowControls
  const isMac = window.api?.platform === 'darwin'

  return (
    <header
      className="flex h-9 shrink-0 select-none items-center bg-transparent [-webkit-app-region:drag]"
      onDoubleClick={() => ctl?.toggleMaximize()}
    >
      {isMac ? (
        <div className="w-20 shrink-0" aria-hidden="true" />
      ) : (
        <div className="flex items-center pl-3" title="启镜 TakeOne">
          <BrandMark size={17} />
        </div>
      )}
      <div className="min-w-0 flex-1" />
      {isMac ? (
        <div className="flex items-center pr-3" title="启镜 TakeOne">
          <BrandMark size={17} />
        </div>
      ) : (
        <div
          className="flex h-full items-stretch [-webkit-app-region:no-drag]"
          onDoubleClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            aria-label="最小化"
            title="最小化"
            onClick={() => ctl?.minimize()}
            className="flex w-11 items-center justify-center text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <IconMinus size={14} stroke={1.8} />
          </button>
          <button
            type="button"
            aria-label={maximized ? '向下还原' : '最大化'}
            title={maximized ? '向下还原' : '最大化'}
            onClick={() => ctl?.toggleMaximize()}
            className="flex w-11 items-center justify-center text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            {maximized ? (
              <IconCopy size={13} stroke={1.8} />
            ) : (
              <IconSquare size={12} stroke={1.8} />
            )}
          </button>
          <button
            type="button"
            aria-label="关闭"
            title="关闭"
            onClick={() => ctl?.close()}
            className="flex w-11 items-center justify-center text-muted-foreground transition-colors hover:bg-destructive hover:text-destructive-foreground"
          >
            <IconX size={15} stroke={1.8} />
          </button>
        </div>
      )}
    </header>
  )
}
