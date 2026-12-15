/**
 * NEXUS 品牌图形标 + 字标。
 *
 * 极简几何连结符号：两根垂直主干与一条斜向枢纽桥接，呼应「一个主 Agent 统筹并连结多个自治 Agent」。
 */
export default function BrandMark({
  size = 20,
  showWordmark = true,
  className = "",
}: {
  size?: number;
  showWordmark?: boolean;
  className?: string;
}) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`.trim()}>
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        className="shrink-0 text-foreground"
      >
        <rect
          x="2.25"
          y="2.25"
          width="19.5"
          height="19.5"
          rx="4.5"
          stroke="currentColor"
          strokeWidth="1.5"
        />
        <path
          d="M8 16.5V7.5L16 16.5V7.5"
          stroke="currentColor"
          strokeWidth="1.85"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="8" cy="7.5" r="1.5" fill="var(--primary)" />
      </svg>
      {showWordmark && (
        <span className="font-sans text-[0.9375rem] font-semibold tracking-[0.08em] text-foreground">
          NEXUS
        </span>
      )}
    </span>
  );
}
