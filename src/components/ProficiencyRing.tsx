import React from 'react';
import { motion } from 'motion/react';

export interface ProficiencyRingProps {
  /** 0..100 numeric score */
  percent: number;
  /** Semantic accent stroke color */
  color: string;
  /** Outer diameter in px */
  size?: number;
  /** Ring stroke thickness in px */
  strokeWidth?: number;
  /** Optional center text override (defaults to `${Math.round(percent)}%` when size >= 44) */
  label?: string;
  /** Whether the card is brand new (renders subtle dashed track) */
  isNew?: boolean;
}

export const ProficiencyRing: React.FC<ProficiencyRingProps> = ({
  percent,
  color,
  size = 48,
  strokeWidth = 4,
  label,
  isNew = false,
}) => {
  const clamped = Math.max(0, Math.min(100, percent));
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const targetOffset = circumference - (clamped / 100) * circumference;

  const centerText =
    label !== undefined
      ? label
      : size >= 42
        ? isNew
          ? 'NEW'
          : `${Math.round(clamped)}%`
        : null;

  return (
    <div
      className="relative inline-flex items-center justify-center shrink-0 select-none"
      style={{ width: size, height: size }}
      aria-label={isNew ? 'New card' : `${Math.round(clamped)}% mastery`}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="-rotate-90 overflow-visible"
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--subtle-border-color)"
          strokeWidth={strokeWidth}
          strokeDasharray={isNew ? '3 3' : undefined}
          opacity={isNew ? 0.85 : 0.75}
        />
        {!isNew && clamped > 0 ? (
          <motion.circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            initial={{ strokeDashoffset: circumference }}
            animate={{ strokeDashoffset: targetOffset }}
            transition={{ type: 'spring', stiffness: 120, damping: 20, mass: 0.8 }}
          />
        ) : null}
      </svg>

      {centerText ? (
        <span
          className="absolute inset-0 flex items-center justify-center font-semibold tabular-nums leading-none"
          style={{
            color: isNew ? 'var(--muted-text-color)' : color,
            fontSize: size >= 52 ? (isNew ? '10px' : '12.5px') : isNew ? '8.5px' : '10px',
            letterSpacing: isNew ? '0.04em' : '-0.02em',
          }}
        >
          {centerText}
        </span>
      ) : null}
    </div>
  );
};
