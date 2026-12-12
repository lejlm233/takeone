/**
 * 品牌图标：与 build/icon.svg、官网仓库 takeone-website 的 favicon.svg、启动品牌页（index.html 内联 SVG）
 * 同一图形（提案 E「一条过」）——紫渐变圆角方块 + 顶部高光 + T 形条 + 镜头环 O。
 * 关键细节：O 的上半圈是 0.38 透明度（带子背面），下半圈是实心白弧（正面），
 * 横笔压在环上表示前后穿插。viewBox 与官方 SVG 同为 0 0 128 128，坐标逐字对齐，
 * 缩放交给 width/height，不做任何二次近似。
 */
export function BrandMark({ size = 18 }: { size?: number }): React.JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 128 128"
      role="img"
      aria-label="启镜 TakeOne"
      className="shrink-0"
    >
      <defs>
        <linearGradient id="takeone-brand-grad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#6a3093" />
          <stop offset="1" stopColor="#a044ff" />
        </linearGradient>
        <linearGradient id="takeone-brand-sheen" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.1" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect width="128" height="128" rx="28" fill="url(#takeone-brand-grad)" />
      <path d="M0 28 Q0 0 28 0 H100 Q128 0 128 28 V64 H0 Z" fill="url(#takeone-brand-sheen)" />
      <circle
        cx="88"
        cy="66"
        r="20"
        fill="none"
        stroke="#ffffff"
        strokeWidth="15"
        strokeOpacity="0.38"
      />
      <path
        d="M107 72.2 A20 20 0 0 1 69 72.2"
        fill="none"
        stroke="#ffffff"
        strokeWidth="15"
        strokeLinecap="round"
      />
      <rect x="16" y="28" width="58" height="16" rx="8" fill="#ffffff" />
      <rect x="37" y="28" width="16" height="70" rx="8" fill="#ffffff" />
    </svg>
  )
}
