import type { PointerEvent } from 'react';
import type { ActionDescriptor } from '../types/actions';
import { ActionIcon } from './ActionIcon';
import { center, svgPoint, wedge } from './wheelGeometry';

function contrastInk(hex: string): string {
  const clean = hex.trim().replace(/^#/, '');
  const full = clean.length === 3
    ? clean.split('').map(c => c + c).join('')
    : clean.length === 6 ? clean : null;
  if (!full) return '#17281a';
  const [r, g, b] = [0, 2, 4].map(i => parseInt(full.slice(i, i + 2), 16) / 255);
  if ([r, g, b].some(Number.isNaN)) return '#17281a';
  // ponytail: perceptual sRGB luma threshold for dark vs light ink on custom accent fills
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.36 ? '#f4faf0' : '#17281a';
}

export function WheelSvg({
  actions,
  ariaLabel,
  activeIndex,
  selectedId,
  disabled,
  maxLabelLength = 18,
  strokeWidth = 1.5,
  onHover,
  onSelect,
}: {
  actions: ActionDescriptor[];
  ariaLabel?: string;
  activeIndex: number | null;
  selectedId?: string;
  disabled?: boolean;
  maxLabelLength?: number;
  strokeWidth?: number;
  onHover: (point: { x: number; y: number } | null) => void;
  onSelect: (action: ActionDescriptor) => void;
}) {
  function move(event: PointerEvent<SVGSVGElement>) {
    onHover(svgPoint(event.clientX, event.clientY, event.currentTarget));
  }

  return (
    <svg
      viewBox="0 0 420 420"
      className="wheel-svg"
      aria-label={ariaLabel}
      onPointerMove={move}
      onPointerLeave={() => onHover(null)}
    >
      <defs>
        <linearGradient id="glass" x2="0.85" y2="1">
          <stop stopColor="#2b3937" stopOpacity=".99" />
          <stop offset="1" stopColor="#121a1d" stopOpacity=".98" />
        </linearGradient>
        <linearGradient id="glass-active" x2="0.85" y2="1">
          <stop stopColor="#d8f39b" />
          <stop offset="1" stopColor="#8cbd7d" />
        </linearGradient>
      </defs>
      <circle cx={center} cy={center} r={174} className="wheel-outline" />
      {actions.map((action, index) => {
        const { path, label: [x, y] } = wedge(index, actions.length);
        const isSelected = selectedId !== undefined && action.id === selectedId;
        const active = index === activeIndex || isSelected;
        const shortLabel = action.label.length > maxLabelLength
          ? `${action.label.slice(0, maxLabelLength - 2)}…`
          : action.label || 'Action';
        const pathStyle = active && action.accentColor
          ? { fill: action.accentColor }
          : action.accentColor
          ? { stroke: action.accentColor, strokeWidth }
          : undefined;
        const groupStyle = active && action.accentColor
          ? { color: contrastInk(action.accentColor), fill: contrastInk(action.accentColor) }
          : undefined;
        return (
          <g
            key={action.id}
            className={`wheel-wedge ${active ? 'active' : ''} ${isSelected ? 'selected-slice' : ''}`}
            style={groupStyle}
            role="button"
            tabIndex={disabled ? -1 : 0}
            aria-label={action.label}
            aria-disabled={disabled}
            onClick={() => { if (!disabled) onSelect(action); }}
            onKeyDown={event => {
              if (!disabled && (event.key === 'Enter' || event.key === ' ')) {
                event.preventDefault();
                onSelect(action);
              }
            }}
          >
            <title>{action.label}</title>
            <path d={path} style={pathStyle} />
            <foreignObject x={x - 11} y={y - 19} width={22} height={22} pointerEvents="none">
              <ActionIcon icon={action.icon} type={action.executor.type} size={22} />
            </foreignObject>
            <text x={x} y={y + 21} textAnchor="middle" pointerEvents="none">{shortLabel}</text>
          </g>
        );
      })}
    </svg>
  );
}
