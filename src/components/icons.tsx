import type { SVGProps } from "react";
import type { Difficulty } from "@/lib/meme";

const stroke: SVGProps<SVGSVGElement> = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
};

export function SoundOnIcon() {
  return (
    <svg {...stroke} width={22} height={22}>
      <path d="M11 5 6 9H3v6h3l5 4V5Z" />
      <path d="M15.5 8.5a5 5 0 0 1 0 7" />
      <path d="M18.5 5.5a9 9 0 0 1 0 13" />
    </svg>
  );
}

export function SoundOffIcon() {
  return (
    <svg {...stroke} width={22} height={22}>
      <path d="M11 5 6 9H3v6h3l5 4V5Z" />
      <path d="m16 9.5 5 5" />
      <path d="m21 9.5-5 5" />
    </svg>
  );
}

export function PeopleIcon() {
  return (
    <svg {...stroke} width={16} height={16}>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3.5 19a5.5 5.5 0 0 1 11 0" />
      <path d="M16 5.2a3 3 0 0 1 0 5.6" />
      <path d="M17.5 14.2a5.5 5.5 0 0 1 3 4.8" />
    </svg>
  );
}

const DIFFICULTY_BARS: Record<Difficulty, number> = {
  easy: 1,
  medium: 2,
  hard: 3,
};

export function DifficultyMeter({ level }: { level: Difficulty }) {
  const filled = DIFFICULTY_BARS[level];
  return (
    <svg viewBox="0 0 16 16" width={16} height={16} aria-hidden="true">
      {[5, 8.5, 12].map((height, i) => (
        <rect
          key={height}
          x={1.5 + i * 5}
          y={14 - height}
          width={3.4}
          height={height}
          rx={1}
          fill="currentColor"
          opacity={i < filled ? 1 : 0.22}
        />
      ))}
    </svg>
  );
}

export function BrandMark({ size = 34 }: { size?: number }) {
  const center = 16;
  const radius = 11;
  const colors = ["#FFFCF4", "#C8412B", "#E9C45A", "#6F93A8"];
  const point = (step: number) => {
    const angle = (step / 8) * Math.PI * 2;
    return `${(center + radius * Math.sin(angle)).toFixed(3)} ${(center - radius * Math.cos(angle)).toFixed(3)}`;
  };
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden="true">
      <circle
        cx={center}
        cy={center}
        r="13.6"
        fill="#C9A271"
        stroke="#2B2622"
        strokeWidth="1.3"
      />
      {Array.from({ length: 8 }, (_, i) => (
        <path
          key={i}
          d={`M${center} ${center} L${point(i)} A${radius} ${radius} 0 0 1 ${point(i + 1)} Z`}
          fill={colors[i % colors.length]}
          stroke="#2B2622"
          strokeWidth="0.7"
          strokeLinejoin="round"
        />
      ))}
      <circle
        cx={center}
        cy={center}
        r="3"
        fill="#FFFCF4"
        stroke="#2B2622"
        strokeWidth="1.1"
      />
      <path
        d="M16 8.2 13 1.6c1.8-.7 4.2-.7 6 0L16 8.2Z"
        fill="#C8412B"
        stroke="#2B2622"
        strokeWidth="0.9"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const sketch: SVGProps<SVGSVGElement> = {
  fill: "none",
  stroke: "currentColor",
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
};

export function ScribbleUnderline({ className }: { className?: string }) {
  return (
    <svg
      {...sketch}
      className={className}
      viewBox="0 0 220 18"
      preserveAspectRatio="none"
      strokeWidth="3"
    >
      <path d="M3 11c34-6 72-8 110-6 30 2 62 5 104-1" />
      <path d="M18 15c40-4 86-5 150-1" strokeWidth="2" opacity="0.7" />
    </svg>
  );
}

export function CurlyArrow({ className }: { className?: string }) {
  return (
    <svg
      {...sketch}
      className={className}
      viewBox="0 0 120 90"
      strokeWidth="2.6"
    >
      <path d="M6 14c22-10 52-8 60 10 7 16-14 26-20 14-6-13 18-24 38-12 14 8 20 26 22 46" />
      <path d="M94 60l12 14 10-17" />
    </svg>
  );
}

export function Sparkle({ className }: { className?: string }) {
  return (
    <svg
      {...sketch}
      className={className}
      viewBox="0 0 40 40"
      strokeWidth="2.4"
    >
      <path d="M20 4c1 9 4 13 15 16-11 2-14 6-15 16-1-10-5-14-15-16 10-3 14-7 15-16Z" />
    </svg>
  );
}
