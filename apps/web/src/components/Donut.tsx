export default function Donut({
  value,
  label,
  sub,
  size = 132,
  colour = "#B373FB",
}: {
  value: number;
  label?: string;
  sub?: string;
  size?: number;
  colour?: string;
}) {
  const radius = (size - 14) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, value));
  return (
    <div className="relative" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="#333E58" strokeWidth={10} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={colour}
          strokeWidth={10}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference - (clamped / 100) * circumference}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="mono-num text-2xl font-semibold text-mist-100">{Math.round(clamped)}%</span>
        {label ? <span className="text-[10px] font-medium uppercase tracking-wide" style={{ color: colour }}>{label}</span> : null}
        {sub ? <span className="mt-0.5 text-[9px] text-mist-600">{sub}</span> : null}
      </div>
    </div>
  );
}
