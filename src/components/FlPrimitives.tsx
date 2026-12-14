import { useId } from 'react';

/**
 * Material 3 Expressive 10-petal Scalloped Burst Button (FlClash signature Play/Pause badge).
 */
export function ScallopedPlayButton({
  active,
  disabled,
  onClick,
  ariaLabel,
}: {
  active: boolean;
  disabled?: boolean;
  onClick: () => void;
  ariaLabel: string;
}) {
  // Smooth 10-lobe scalloped cookie path centered at (50, 50)
  const scallops = 10;
  const rOuter = 46;
  const rInner = 40.5;
  const pts: Array<{ x: number; y: number }> = [];
  const total = scallops * 2;
  for (let i = 0; i < total; i++) {
    const angle = (i * Math.PI * 2) / total - Math.PI / 2;
    const r = i % 2 === 0 ? rOuter : rInner;
    pts.push({ x: 50 + r * Math.cos(angle), y: 50 + r * Math.sin(angle) });
  }
  // Smooth closed quadratic curve through midpoints
  let d = '';
  for (let i = 0; i < total; i++) {
    const curr = pts[i];
    const next = pts[(i + 1) % total];
    const midX = (curr.x + next.x) / 2;
    const midY = (curr.y + next.y) / 2;
    if (i === 0) {
      const prev = pts[total - 1];
      d += `M ${(prev.x + curr.x) / 2} ${(prev.y + curr.y) / 2} `;
    }
    d += `Q ${curr.x} ${curr.y} ${midX} ${midY} `;
  }
  d += 'Z';

  return (
    <button
      type="button"
      className={`scalloped-btn ${active ? 'running' : ''}`}
      disabled={disabled}
      onClick={onClick}
      aria-label={ariaLabel}
      title={ariaLabel}
    >
      <svg viewBox="0 0 100 100" className="scalloped-svg" aria-hidden="true">
        <path d={d} className="scalloped-shape" />
      </svg>
      <span className="scalloped-glyph" aria-hidden="true">
        {active ? (
          <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor">
            <rect x="6" y="5" width="4.5" height="14" rx="2" />
            <rect x="13.5" y="5" width="4.5" height="14" rx="2" />
          </svg>
        ) : (
          <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor">
            <path d="M8.2 5.4c0-1.15 1.24-1.87 2.24-1.3l9.7 5.6c1 .58 1 2.02 0 2.6l-9.7 5.6c-1 .57-2.24-.15-2.24-1.3V5.4z" />
          </svg>
        )}
      </span>
    </button>
  );
}

/**
 * Smooth Curved Area Sparkline Chart (FlClash Upload / Download card signature).
 */
export function MiniSparkline({
  values,
  height = 46,
  softTone = false,
}: {
  values: number[];
  height?: number;
  softTone?: boolean;
}) {
  const gradId = useId();
  const w = 220;
  const h = height;
  const padTop = 6;
  const padBottom = 4;

  // Ensure at least 7 points for an inviting organic curve
  const series =
    values.length >= 2
      ? values
      : values.length === 1
        ? [0, values[0] * 0.35, values[0] * 0.2, values[0] * 0.65, values[0] * 0.5, values[0] * 0.85, values[0]]
        : [2, 5, 3, 7, 4, 6, 4];

  const max = Math.max(...series, 1);
  const min = Math.min(...series, 0);
  const span = Math.max(max - min, 1);

  const coords = series.map((v, idx) => {
    const x = (idx / Math.max(series.length - 1, 1)) * w;
    const norm = (v - min) / span;
    const y = h - padBottom - norm * (h - padTop - padBottom);
    return { x, y };
  });

  // Catmull-Rom / cubic Bezier smoothing
  let linePath = `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`;
  for (let i = 0; i < coords.length - 1; i++) {
    const p0 = coords[i];
    const p1 = coords[i + 1];
    const cpX = (p0.x + p1.x) / 2;
    linePath += ` C ${cpX.toFixed(1)} ${p0.y.toFixed(1)}, ${cpX.toFixed(1)} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }
  const areaPath = `${linePath} L ${w} ${h} L 0 ${h} Z`;

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      className={`sparkline-svg ${softTone ? 'soft' : ''}`}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--primary)" stopOpacity={softTone ? '0.24' : '0.32'} />
          <stop offset="100%" stopColor="var(--primary)" stopOpacity="0.01" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#${gradId})`} />
      <path
        d={linePath}
        fill="none"
        stroke="var(--primary)"
        strokeOpacity={softTone ? '0.68' : '0.95'}
        strokeWidth="2.2"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * Material 3 Expressive Wavy Progress Bar (FlClash Profile card signature).
 */
export function WavyProgress({ percent, active }: { percent: number; active: boolean }) {
  const clamped = Math.min(100, Math.max(0, percent));
  const width = 200;
  const activeW = Math.max(active ? 14 : 0, (clamped / 100) * width);
  const amplitude = active ? 2.4 : 0;
  const wavelength = 14;

  let wavePath = '';
  if (activeW > 2) {
    const steps = Math.max(12, Math.round(activeW / 2));
    for (let i = 0; i <= steps; i++) {
      const x = (i / steps) * activeW;
      const y = 6 + Math.sin((x / wavelength) * Math.PI * 2) * amplitude;
      wavePath += i === 0 ? `M ${x.toFixed(1)} ${y.toFixed(1)}` : ` L ${x.toFixed(1)} ${y.toFixed(1)}`;
    }
  }

  return (
    <svg viewBox={`0 0 ${width} 12`} className="wavy-progress-svg" preserveAspectRatio="none" aria-hidden="true">
      {/* Unfilled straight track */}
      <line
        x1={Math.min(width - 2, activeW + 5)}
        y1="6"
        x2={width - 2}
        y2="6"
        stroke="var(--track)"
        strokeWidth="3"
        strokeLinecap="round"
      />
      {/* Filled wavy path */}
      {wavePath && (
        <path
          d={wavePath}
          fill="none"
          stroke="var(--primary)"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      {/* End cap dot */}
      <circle cx={width - 2} cy="6" r="1.8" fill="var(--primary)" opacity="0.55" />
    </svg>
  );
}
