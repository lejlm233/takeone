/**
 * 会话里的「还在动」小件：主会话（首页 / 编辑器的鹿溪）与灵感会话共用同一套，
 * 免得两处各写一份、节奏越走越偏。
 *
 * 为什么要有：长任务里模型可能几十秒不吐字，光一个静态「进行中」看着像卡死。
 * 跳动三点 + 逐字省略号是最省的「活着」信号（不引第三方动画库，纯 CSS）。
 */
import { useEffect, useState } from 'react'
import { IconRobot } from '@tabler/icons-react'

/** 逐字省略号：文字节奏比只有跳点更像「还在动」，长任务里用户一眼能看出没卡住 */
export function AnimatedEllipsis(): React.JSX.Element {
  const [n, setN] = useState(1)
  useEffect(() => {
    const timer = setInterval(() => setN((v) => (v % 3) + 1), 380)
    return () => clearInterval(timer)
  }, [])
  return <span className="font-mono tracking-tight">{'.'.repeat(n)}</span>
}

/** 三个错峰跳点：工具卡 / 角色卡 / 思考气泡共用 */
export function BounceDots(): React.JSX.Element {
  return (
    <span className="inline-flex gap-0.5">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="h-1 w-1 animate-bounce rounded-full bg-primary"
          style={{ animationDelay: `${i * 150}ms` }}
        />
      ))}
    </span>
  )
}

/**
 * 等模型开口的动态占位：模型开口前的空档，以及工具 / 子任务在跑的漫长等待都站在这里。
 * 名字默认是鹿溪；灵感会话也用它（同一条内部 AI，只是换了间屋子）。
 */
export function ThinkingBubble({ name = '鹿溪' }: { name?: string }): React.JSX.Element {
  return (
    <div className="mr-4 flex max-w-[92%] min-w-0 flex-col gap-0.5">
      <span className="flex items-center gap-1 text-[10px] text-primary">
        <IconRobot size={11} stroke={1.8} />
        {name}
      </span>
      <p className="flex items-center gap-1.5 rounded-lg rounded-tl-sm border bg-background px-2.5 py-1.5 text-xs text-muted-foreground">
        思考中
        <AnimatedEllipsis />
        <BounceDots />
      </p>
    </div>
  )
}
