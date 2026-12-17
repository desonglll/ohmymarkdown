import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Clock,
  Minus,
  Pause,
  Play,
  Stop,
  Timer,
} from '@phosphor-icons/react';
import { toast } from 'sonner';
import { useI18n } from '@/i18n';
import {
  formatRemainingSeconds,
  formatStandByDateLine,
  loadStandByClockPrefs,
  saveStandByClockPrefs,
  STANDBY_CLOCK_PALETTES,
  STANDBY_STYLE_ORDER,
  STANDBY_THEME_ORDER,
  type StandByClockPalette,
  type StandByClockPrefs,
  type StandByClockStyle,
} from './clockThemes';

export interface StandByClockWidgetProps {
  /** Optional callback whenever minimized state changes so outline rail can adapt reserve height */
  onVisibilityHeightChange?: (reservedHeightPx: number) => void;
}

interface FocusTimerState {
  active: boolean;
  paused: boolean;
  totalSeconds: number;
  remainingSeconds: number;
  minutesLabel: number;
}

const FOCUS_PRESETS = [5, 15, 25, 45, 60] as const;

const ROUNDED_DIGIT_FONT =
  '"SF Pro Rounded", "ui-rounded", "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';

export const StandByClockWidget: React.FC<StandByClockWidgetProps> = ({
  onVisibilityHeightChange,
}) => {
  const { locale } = useI18n();
  const [prefs, setPrefs] = useState<StandByClockPrefs>(() => loadStandByClockPrefs());
  const [now, setNow] = useState<Date>(() => new Date());
  const [hovered, setHovered] = useState(false);
  const [focusMenuOpen, setFocusMenuOpen] = useState(false);
  const [focus, setFocus] = useState<FocusTimerState>({
    active: false,
    paused: false,
    totalSeconds: 0,
    remainingSeconds: 0,
    minutesLabel: 25,
  });

  const palette: StandByClockPalette = STANDBY_CLOCK_PALETTES[prefs.theme];

  const updatePrefs = useCallback((patch: Partial<StandByClockPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveStandByClockPrefs(next);
      return next;
    });
  }, []);

  // Notify parent outline rail of reserved bottom height so outline never overlaps clock
  useEffect(() => {
    if (!onVisibilityHeightChange) return;
    if (prefs.minimized) {
      onVisibilityHeightChange(48);
    } else if (prefs.style === 'analog') {
      onVisibilityHeightChange(172);
    } else {
      onVisibilityHeightChange(132);
    }
  }, [onVisibilityHeightChange, prefs.minimized, prefs.style]);

  // Smooth clock ticker (200ms in analog+seconds for fluid sweep, 1000ms otherwise)
  useEffect(() => {
    const stepMs = !prefs.minimized && prefs.style === 'analog' && prefs.showSeconds ? 120 : 1000;
    const id = window.setInterval(() => {
      if (!document.hidden) {
        setNow(new Date());
      }
    }, stepMs);
    return () => window.clearInterval(id);
  }, [prefs.minimized, prefs.showSeconds, prefs.style]);

  // Focus timer countdown engine
  useEffect(() => {
    if (!focus.active || focus.paused) return;
    const id = window.setInterval(() => {
      setFocus((prev) => {
        if (!prev.active || prev.paused) return prev;
        if (prev.remainingSeconds <= 1) {
          toast.success(`专注 ${prev.minutesLabel} 分钟完成！休息一下吧`);
          return {
            active: false,
            paused: false,
            totalSeconds: 0,
            remainingSeconds: 0,
            minutesLabel: prev.minutesLabel,
          };
        }
        return {
          ...prev,
          remainingSeconds: prev.remainingSeconds - 1,
        };
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [focus.active, focus.paused]);

  const startFocus = useCallback((minutes: number) => {
    const secs = minutes * 60;
    setFocus({
      active: true,
      paused: false,
      totalSeconds: secs,
      remainingSeconds: secs,
      minutesLabel: minutes,
    });
    setFocusMenuOpen(false);
    toast.success(`已开启 ${minutes} 分钟专注计时`);
  }, []);

  const cycleStyle = useCallback(() => {
    const idx = STANDBY_STYLE_ORDER.indexOf(prefs.style);
    const nextStyle = STANDBY_STYLE_ORDER[(idx + 1) % STANDBY_STYLE_ORDER.length];
    updatePrefs({ style: nextStyle });
  }, [prefs.style, updatePrefs]);

  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');
  const colonDimmed = now.getSeconds() % 2 === 1;

  const focusProgress =
    focus.active && focus.totalSeconds > 0
      ? Math.max(0, Math.min(1, 1 - focus.remainingSeconds / focus.totalSeconds))
      : 0;

  const dateLine = useMemo(
    () => formatStandByDateLine(now, locale, false),
    // Recompute only when day changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [now.getFullYear(), now.getMonth(), now.getDate(), locale]
  );

  const compactDateLine = useMemo(
    () => formatStandByDateLine(now, locale, true),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [now.getFullYear(), now.getMonth(), now.getDate(), locale]
  );

  const styleLabel = (style: StandByClockStyle) => {
    if (style === 'digital') return locale === 'zh-CN' ? '数字' : 'Digital';
    if (style === 'analog') return locale === 'zh-CN' ? '表盘' : 'Analog';
    return locale === 'zh-CN' ? '翻页' : 'Flip';
  };

  // Minimized calm corner pill
  if (prefs.minimized) {
    return (
      <div
        className="typomark-standby-clock pointer-events-auto absolute bottom-3.5 left-3.5 z-18 select-none"
        onMouseDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        <button
          type="button"
          onClick={() => updatePrefs({ minimized: false })}
          title={locale === 'zh-CN' ? '展开 OhMyClock 时钟' : 'Show OhMyClock'}
          className="inline-flex items-center gap-1.5 h-[28px] px-2.5 rounded-full text-[11.5px] font-medium tabular-nums transition-all duration-150 cursor-pointer hover:scale-[1.03]"
          style={{
            backgroundColor: palette.background,
            color: palette.primaryInk,
            border: `1px solid ${palette.bezelBorder}`,
            boxShadow: '0 4px 14px -4px rgba(0, 0, 0, 0.35)',
            fontFamily: ROUNDED_DIGIT_FONT,
          }}
        >
          <Clock size={12} weight="duotone" style={{ color: palette.accent }} />
          <span>{focus.active ? formatRemainingSeconds(focus.remainingSeconds) : `${hh}:${mm}`}</span>
        </button>
      </div>
    );
  }

  // Analog hand angles
  const secsFloat = now.getSeconds() + now.getMilliseconds() / 1000;
  const minsFloat = now.getMinutes() + secsFloat / 60;
  const hoursFloat = (now.getHours() % 12) + minsFloat / 60;
  const secAngle = secsFloat * 6;
  const minAngle = minsFloat * 6;
  const hourAngle = hoursFloat * 30;

  const isAnalog = prefs.style === 'analog';
  const focusRemainingParts = formatRemainingSeconds(focus.remainingSeconds).split(':');

  return (
    <div
      className="typomark-standby-clock pointer-events-auto absolute bottom-4 left-3.5 z-18 select-none"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => {
        setHovered(false);
        setFocusMenuOpen(false);
      }}
      onMouseDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        cycleStyle();
      }}
    >
      {/* Floating Hover Micro-Control Strip (Zero clutter at rest; pb-1.5 bridges hover gap cleanly!) */}
      <div
        className={`absolute left-0 bottom-full pb-1.5 transition-all duration-180 ${
          hovered || focusMenuOpen
            ? 'opacity-100 translate-y-0 pointer-events-auto'
            : 'opacity-0 translate-y-1 pointer-events-none'
        }`}
      >
        <div
          className="flex items-center gap-1 px-1.5 py-1 rounded-full"
          style={{
            backgroundColor: 'rgba(18, 18, 22, 0.9)',
            border: '1px solid rgba(255, 255, 255, 0.14)',
            boxShadow: '0 8px 24px -6px rgba(0, 0, 0, 0.42)',
            backdropFilter: 'blur(12px)',
          }}
        >
        <button
          type="button"
          onClick={cycleStyle}
          title="切换时钟样式（数字 / 表盘 / 翻页）"
          className="h-[22px] px-2 rounded-full text-[10.5px] font-medium text-white/90 hover:bg-white/15 transition-colors cursor-pointer whitespace-nowrap"
        >
          {styleLabel(prefs.style)}
        </button>

        <span className="w-px h-3 bg-white/15" />

        {/* 4 StandBy Theme Swatches */}
        <div className="flex items-center gap-1 px-0.5">
          {STANDBY_THEME_ORDER.map((id) => {
            const p = STANDBY_CLOCK_PALETTES[id];
            const active = prefs.theme === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => updatePrefs({ theme: id })}
                title={locale === 'zh-CN' ? p.labelZh : p.labelEn}
                className="w-3.5 h-3.5 rounded-full flex items-center justify-center cursor-pointer transition-transform hover:scale-110"
                style={{
                  backgroundColor: p.swatch,
                  boxShadow: active ? '0 0 0 1.5px #0a0a0d, 0 0 0 3px rgba(255,255,255,0.85)' : 'none',
                }}
                aria-label={p.labelEn}
              />
            );
          })}
        </div>

        <span className="w-px h-3 bg-white/15" />

        {/* Seconds precision toggle */}
        <button
          type="button"
          onClick={() => updatePrefs({ showSeconds: !prefs.showSeconds })}
          title={prefs.showSeconds ? '隐藏秒数' : '显示秒数'}
          className="h-[22px] px-1.5 rounded-full text-[10.5px] font-mono font-semibold cursor-pointer transition-colors"
          style={{
            color: prefs.showSeconds ? palette.accent : 'rgba(255,255,255,0.48)',
            backgroundColor: prefs.showSeconds ? 'rgba(255,255,255,0.1)' : 'transparent',
          }}
        >
          s
        </button>

        {/* Quick Focus Timer */}
        <button
          type="button"
          onClick={() => setFocusMenuOpen((v) => !v)}
          title="番茄专注计时器"
          className="w-[22px] h-[22px] rounded-full flex items-center justify-center cursor-pointer transition-colors hover:bg-white/15"
          style={{ color: focus.active ? palette.accent : 'rgba(255,255,255,0.82)' }}
        >
          <Timer size={12} weight={focus.active ? 'fill' : 'regular'} />
        </button>

        {/* Minimize to corner pill */}
        <button
          type="button"
          onClick={() => updatePrefs({ minimized: true })}
          title="收起时钟"
          className="w-[22px] h-[22px] rounded-full flex items-center justify-center text-white/65 hover:text-white hover:bg-white/15 cursor-pointer transition-colors"
        >
          <Minus size={11} weight="bold" />
        </button>
        </div>
      </div>

      {/* Quick Focus Picker Popover */}
      {focusMenuOpen ? (
        <div
          className="absolute left-0 bottom-[calc(100%+40px)] p-2 rounded-2xl flex flex-col gap-1.5 min-w-[188px]"
          style={{
            backgroundColor: 'rgba(16, 16, 20, 0.95)',
            border: '1px solid rgba(255, 255, 255, 0.14)',
            boxShadow: '0 14px 36px -8px rgba(0, 0, 0, 0.55)',
            backdropFilter: 'blur(14px)',
          }}
        >
          <div className="text-[10.5px] font-semibold tracking-wide text-white/65 px-1">
            {focus.active
              ? `专注中 · 剩余 ${formatRemainingSeconds(focus.remainingSeconds)}`
              : '快速专注计时'}
          </div>
          {focus.active ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  setFocus((prev) => ({ ...prev, paused: !prev.paused }))
                }
                className="flex-1 h-[26px] rounded-full text-[11px] font-medium flex items-center justify-center gap-1 cursor-pointer text-white bg-white/12 hover:bg-white/20"
              >
                {focus.paused ? <Play size={11} weight="fill" /> : <Pause size={11} weight="fill" />}
                <span>{focus.paused ? '继续' : '暂停'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setFocus({
                    active: false,
                    paused: false,
                    totalSeconds: 0,
                    remainingSeconds: 0,
                    minutesLabel: 25,
                  });
                  setFocusMenuOpen(false);
                }}
                className="h-[26px] px-2.5 rounded-full text-[11px] font-medium flex items-center justify-center gap-1 cursor-pointer text-red-400 bg-red-500/15 hover:bg-red-500/25"
              >
                <Stop size={11} weight="fill" />
                <span>结束</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-5 gap-1">
              {FOCUS_PRESETS.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => startFocus(m)}
                  className="h-[26px] rounded-lg text-[11px] font-semibold tabular-nums text-white/90 bg-white/10 hover:bg-white/20 cursor-pointer transition-colors"
                >
                  {m}m
                </button>
              ))}
            </div>
          )}
        </div>
      ) : null}

      {/* ================================================================= */}
      {/* FACE 1: StandBy Circular Analog Dial (True Circle)                */}
      {/* ================================================================= */}
      {isAnalog ? (
        <div
          onDoubleClick={cycleStyle}
          title="双击切换样式 · 悬浮调整主题与专注计时"
          className="relative rounded-full overflow-hidden flex items-center justify-center transition-transform duration-200 hover:scale-[1.015]"
          style={{
            width: '148px',
            height: '148px',
            backgroundColor: palette.background,
            border: `1px solid ${palette.bezelBorder}`,
            boxShadow:
              '0 14px 32px -10px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.08)',
          }}
        >
          <div
            className="absolute inset-0 pointer-events-none"
            style={{
              background: `radial-gradient(circle at 50% 45%, ${palette.ambientGlow}, transparent 72%)`,
            }}
          />
          <svg
            width="148"
            height="148"
            viewBox="0 0 148 148"
            className="relative z-10 block"
            aria-label={`OhMyClock ${hh}:${mm}`}
          >
            {/* Outer Focus Progress Arc */}
            {focus.active ? (
              <>
                <circle
                  cx="74"
                  cy="74"
                  r="70"
                  fill="none"
                  stroke={palette.secondaryInk}
                  strokeOpacity="0.24"
                  strokeWidth="2.5"
                />
                <circle
                  cx="74"
                  cy="74"
                  r="70"
                  fill="none"
                  stroke={palette.accent}
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeDasharray={2 * Math.PI * 70}
                  strokeDashoffset={2 * Math.PI * 70 * (1 - focusProgress)}
                  transform="rotate(-90 74 74)"
                />
              </>
            ) : null}

            {/* 60 Precision Dial Ticks */}
            {Array.from({ length: 60 }, (_, tick) => {
              const rad = ((tick * 6 - 90) * Math.PI) / 180;
              const isCardinal = tick % 15 === 0;
              const isHour = tick % 5 === 0;
              const outerR = focus.active ? 64 : 66;
              const len = isCardinal ? 8.2 : isHour ? 6.2 : 3.1;
              const innerR = outerR - len;
              return (
                <line
                  key={tick}
                  x1={74 + Math.cos(rad) * innerR}
                  y1={74 + Math.sin(rad) * innerR}
                  x2={74 + Math.cos(rad) * outerR}
                  y2={74 + Math.sin(rad) * outerR}
                  stroke={isCardinal || isHour ? palette.primaryInk : palette.secondaryInk}
                  strokeOpacity={isCardinal ? 0.92 : isHour ? 0.68 : 0.45}
                  strokeWidth={isCardinal ? 2 : isHour ? 1.4 : 0.9}
                  strokeLinecap="round"
                />
              );
            })}

            {/* Cardinal Numerals 12 / 3 / 6 / 9 */}
            {[
              { label: '12', x: 74, y: 28 },
              { label: '3', x: 121, y: 78 },
              { label: '6', x: 74, y: 126 },
              { label: '9', x: 27, y: 78 },
            ].map((num) => (
              <text
                key={num.label}
                x={num.x}
                y={num.y}
                textAnchor="middle"
                fill={palette.primaryInk}
                fontSize="12"
                fontWeight="700"
                style={{ fontFamily: ROUNDED_DIGIT_FONT }}
              >
                {num.label}
              </text>
            ))}

            {/* Date or Focus Countdown Pill inside dial */}
            <rect
              x="47"
              y="88"
              width="54"
              height="16"
              rx="8"
              fill="rgba(255,255,255,0.08)"
            />
            <text
              x="74"
              y="99"
              textAnchor="middle"
              fill={focus.active ? palette.accent : palette.primaryInk}
              fillOpacity={focus.active ? 0.96 : 0.78}
              fontSize="8.5"
              fontWeight="600"
              letterSpacing="0.03em"
              style={{ fontFamily: ROUNDED_DIGIT_FONT, fontVariantNumeric: 'tabular-nums' }}
            >
              {focus.active ? formatRemainingSeconds(focus.remainingSeconds) : compactDateLine}
            </text>

            {/* Hour Hand */}
            <line
              x1="74"
              y1="74"
              x2="74"
              y2="42"
              stroke={palette.primaryInk}
              strokeWidth="3.6"
              strokeLinecap="round"
              transform={`rotate(${hourAngle} 74 74)`}
            />

            {/* Minute Hand */}
            <line
              x1="74"
              y1="74"
              x2="74"
              y2="27"
              stroke={palette.primaryInk}
              strokeWidth="2.6"
              strokeLinecap="round"
              transform={`rotate(${minAngle} 74 74)`}
            />

            {/* Sweeping StandBy Accent Second Hand */}
            {prefs.showSeconds ? (
              <g transform={`rotate(${secAngle} 74 74)`}>
                <line
                  x1="74"
                  y1="86"
                  x2="74"
                  y2="22"
                  stroke={palette.accent}
                  strokeWidth="1.4"
                  strokeLinecap="round"
                />
                <circle cx="74" cy="74" r="3.4" fill={palette.accent} />
                <circle cx="74" cy="74" r="1.4" fill={palette.background} />
              </g>
            ) : (
              <circle cx="74" cy="74" r="3" fill={palette.primaryInk} />
            )}
          </svg>
        </div>
      ) : prefs.style === 'flip' ? (
        /* ================================================================= */
        /* FACE 2: Mechanical Split-Flap Flip Clock                          */
        /* ================================================================= */
        <div
          onDoubleClick={cycleStyle}
          title="双击切换样式 · 悬浮调整主题与专注计时"
          className="relative overflow-hidden flex flex-col items-center justify-center gap-1.5 px-3 py-2.5 transition-transform duration-200 hover:scale-[1.012]"
          style={{
            width: '202px',
            height: '104px',
            borderRadius: '20px',
            backgroundColor: palette.background,
            border: `1px solid ${palette.bezelBorder}`,
            boxShadow:
              '0 14px 32px -10px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.08)',
          }}
        >
          <div
            className="absolute inset-0 pointer-events-none"
            style={{
              background: `radial-gradient(circle at 50% 45%, ${palette.ambientGlow}, transparent 74%)`,
            }}
          />
          <div
            className="relative z-10 text-[10.5px] font-medium tracking-[0.02em] leading-none"
            style={{
              color: focus.active ? palette.accent : palette.primaryInk,
              opacity: focus.active ? 0.95 : 0.64,
              fontFamily: ROUNDED_DIGIT_FONT,
            }}
          >
            {focus.active
              ? focus.paused
                ? `已暂停 · ${focus.minutesLabel}m`
                : `专注中 · ${focus.minutesLabel}m`
              : dateLine}
          </div>

          <div className="relative z-10 flex items-center justify-center gap-1.5 w-full">
            {(focus.active
              ? [
                  { val: focusRemainingParts[0] ?? '00', accent: false },
                  { val: focusRemainingParts[1] ?? '00', accent: true },
                ]
              : prefs.showSeconds
                ? [
                    { val: hh, accent: false },
                    { val: mm, accent: false },
                    { val: ss, accent: true },
                  ]
                : [
                    { val: hh, accent: false },
                    { val: mm, accent: false },
                  ]
            ).map((tile, i) => (
              <div
                key={i}
                className="relative flex-1 flex items-center justify-center rounded-[10px] overflow-hidden tabular-nums font-bold"
                style={{
                  height: '58px',
                  backgroundColor: palette.tileSurface,
                  border: `1px solid ${palette.bezelBorder}`,
                  color: tile.accent ? palette.accent : palette.primaryInk,
                  fontSize: !focus.active && prefs.showSeconds ? '26px' : '32px',
                  fontFamily: ROUNDED_DIGIT_FONT,
                  letterSpacing: '-0.03em',
                }}
              >
                <div
                  className="absolute inset-x-0 top-0 h-1/2 pointer-events-none"
                  style={{ backgroundColor: 'rgba(255,255,255,0.035)' }}
                />
                <span className="relative z-10 leading-none">{tile.val}</span>
                <div
                  className="absolute inset-x-0 top-1/2 h-px pointer-events-none z-20"
                  style={{ backgroundColor: 'rgba(0,0,0,0.52)' }}
                />
              </div>
            ))}
          </div>

          {focus.active ? (
            <div className="absolute inset-x-3.5 bottom-1.5 h-[2.5px] rounded-full overflow-hidden bg-white/12">
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{
                  width: `${Math.round(focusProgress * 100)}%`,
                  backgroundColor: palette.accent,
                }}
              />
            </div>
          ) : null}
        </div>
      ) : (
        /* ================================================================= */
        /* FACE 3 (Default): StandBy Classic · Digital Squircle              */
        /* ================================================================= */
        <div
          onDoubleClick={cycleStyle}
          title="双击切换样式 · 悬浮调整主题与专注计时"
          className="relative overflow-hidden flex flex-col items-center justify-center gap-1 px-3.5 py-2.5 transition-transform duration-200 hover:scale-[1.012]"
          style={{
            width: '202px',
            height: '104px',
            borderRadius: '20px',
            backgroundColor: palette.background,
            border: `1px solid ${palette.bezelBorder}`,
            boxShadow:
              '0 14px 32px -10px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.08)',
          }}
        >
          <div
            className="absolute inset-0 pointer-events-none"
            style={{
              background: `radial-gradient(circle at 50% 45%, ${palette.ambientGlow}, transparent 72%)`,
            }}
          />

          <div
            className="relative z-10 text-[11px] font-medium tracking-[0.02em] leading-none"
            style={{
              color: focus.active ? palette.accent : palette.primaryInk,
              opacity: focus.active ? 0.94 : 0.66,
              fontFamily: ROUNDED_DIGIT_FONT,
            }}
          >
            {focus.active
              ? focus.paused
                ? `已暂停 · ${focus.minutesLabel}m`
                : `专注中 · ${focus.minutesLabel}m`
              : dateLine}
          </div>

          {focus.active ? (
            <div
              className="relative z-10 font-bold tabular-nums leading-none tracking-[-0.03em]"
              style={{
                fontSize: '40px',
                color: palette.primaryInk,
                fontFamily: ROUNDED_DIGIT_FONT,
                textShadow: `0 0 16px ${palette.ambientGlow}`,
              }}
            >
              {formatRemainingSeconds(focus.remainingSeconds)}
            </div>
          ) : (
            <div
              className="relative z-10 flex items-baseline justify-center font-bold tabular-nums leading-none tracking-[-0.03em]"
              style={{
                fontSize: prefs.showSeconds ? '33px' : '42px',
                color: palette.primaryInk,
                fontFamily: ROUNDED_DIGIT_FONT,
                textShadow: `0 0 16px ${palette.ambientGlow}`,
              }}
            >
              <span>{hh}</span>
              <span
                className="mx-[1.5px] transition-opacity duration-200"
                style={{
                  color: palette.accent,
                  opacity: colonDimmed ? 0.42 : 0.95,
                }}
              >
                :
              </span>
              <span>{mm}</span>
              {prefs.showSeconds ? (
                <>
                  <span
                    className="mx-[1.5px] transition-opacity duration-200"
                    style={{
                      color: palette.accent,
                      opacity: colonDimmed ? 0.42 : 0.95,
                    }}
                  >
                    :
                  </span>
                  <span style={{ color: palette.accent }}>{ss}</span>
                </>
              ) : null}
            </div>
          )}

          {focus.active ? (
            <div className="absolute inset-x-4 bottom-2 h-[2.5px] rounded-full overflow-hidden bg-white/12">
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{
                  width: `${Math.round(focusProgress * 100)}%`,
                  backgroundColor: palette.accent,
                }}
              />
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
};
