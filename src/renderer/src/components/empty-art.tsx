/**
 * 空状态插画三件套（P2-8）：复用启动页的镜头 O 环 / T 杆 / 胶片带母题，
 * 做成静态描边线稿。纯内联 SVG + currentColor：零资源文件、零动画，
 * 颜色由调用点的令牌文本类给（如 text-primary/50），亮暗主题自动跟随。
 */

interface EmptyArtProps {
  className?: string
}

/** 工程列表空：一条三格胶片带，上下沿圆孔齿孔（与启动页胶片带同语言） */
export function EmptyProjectsArt({ className = '' }: EmptyArtProps): React.JSX.Element {
  return (
    <svg
      viewBox="0 0 120 64"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <rect x="4" y="4" width="112" height="56" rx="6" />
      <path d="M4 16h112M4 48h112" opacity={0.55} />
      {[12, 30, 48, 66, 84, 102].map((x) => (
        <g key={x} opacity={0.55}>
          <rect x={x} y={8} width={8} height={5} rx={2} />
          <rect x={x} y={51} width={8} height={5} rx={2} />
        </g>
      ))}
      <rect x="14" y="22" width="26" height="20" rx="2" />
      <rect x="47" y="22" width="26" height="20" rx="2" />
      <rect x="80" y="22" width="26" height="20" rx="2" opacity={0.55} />
    </svg>
  )
}

/** 会话空：启动页图标的线稿版——圆角框 + O 环镜头（半透明整圈 + 实线下半弧）+ T 杆 */
export function EmptySessionArt({ className = '' }: EmptyArtProps): React.JSX.Element {
  return (
    <svg
      viewBox="0 0 96 96"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <rect x="4" y="4" width="88" height="88" rx="20" strokeWidth={1.5} />
      <circle cx="64" cy="52" r="14" strokeWidth={5} opacity={0.3} />
      <path d="M77 56.5A14 14 0 0 1 51 56.5" strokeWidth={5} />
      <path d="M18 26h32" strokeWidth={6} />
      <path d="M34 26v42" strokeWidth={6} />
    </svg>
  )
}

/** 素材空：画框（日头 + 山形）+ 右侧声波，素材与配音两栏共用 */
export function EmptyMediaArt({ className = '' }: EmptyArtProps): React.JSX.Element {
  return (
    <svg
      viewBox="0 0 120 64"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <rect x="4" y="8" width="76" height="48" rx="4" />
      <circle cx="22" cy="22" r="4" />
      <path d="M10 48l16-16 12 11 12-11 24 16" />
      <path d="M90 26v12M96 20v24M102 28v8M108 16v32M114 24v16" opacity={0.7} />
    </svg>
  )
}
