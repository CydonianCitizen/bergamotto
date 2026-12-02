import { useMemo, useState, type PointerEvent } from 'react';
import type { ActionDescriptor } from '../types/actions';
import { ActionIcon } from './ActionIcon';
import { center, svgPoint, wedge } from './wheelGeometry';

function luminance(hex: string) {
  const [r, g, b] = [0, 2, 4].map(i => {
    const channel = parseInt(hex.slice(i, i + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastInk(color: string) {
  const hex = color.trim().replace(/^#/, '');
  const dark = '#17281a';
  const light = '#f4faf0';
  if (!/^(?:[\da-f]{3}|[\da-f]{6})$/i.test(hex)) return dark;

  const full = hex.length === 3 ? hex.replace(/./g, c => c + c) : hex;
  const background = luminance(full) + 0.05;
  if (background / (luminance(dark.slice(1)) + 0.05) >= 4.5) return dark;
  if ((luminance(light.slice(1)) + 0.05) / background >= 4.5) return light;
  return background / 0.05 >= 1.05 / background ? '#000000' : '#ffffff';
}

export function WheelSvg({
  actions,
  ariaLabel,
  activeIndex,
  selectedId,
  disabled,
  strokeWidth = 1.5,
  onHover,
  onSelect,
}: {
  actions: ActionDescriptor[];
  ariaLabel?: string;
  activeIndex: number | null;
  selectedId?: string;
  disabled?: boolean;
  strokeWidth?: number;
  onHover: (point: { x: number; y: number } | null) => void;
  onSelect: (action: ActionDescriptor) => void;
}) {
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const count = actions.length;
  const shapes = useMemo(() => Array.from({ length: count }, (_, index) => wedge(index, count)), [count]);
  const focused = disabled ? undefined : actions.find(action => action.id === focusedId);
  const inspected = actions[activeIndex ?? -1] ?? focused;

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
        const { path, icon: [x, y], labelBox } = shapes[index];
        const isSelected = selectedId !== undefined && action.id === selectedId;
        const active = index === activeIndex || isSelected || action === focused;
        const ink = active && action.accentColor ? contrastInk(action.accentColor) : undefined;
        const pathStyle = active && action.accentColor
          ? { fill: action.accentColor }
          : action.accentColor
          ? { stroke: action.accentColor, strokeWidth }
          : undefined;
        const label = action.label || 'Action';
        return (
          <g
            key={action.id}
            className={`wheel-wedge ${active ? 'active' : ''} ${isSelected ? 'selected-slice' : ''}`}
            style={ink ? { color: ink } : undefined}
            role="button"
            tabIndex={disabled ? -1 : 0}
            aria-label={label}
            aria-disabled={disabled}
            onFocus={() => {
              setFocusedId(action.id);
              onHover(null);
            }}
            onBlur={() => setFocusedId(null)}
            onClick={() => { if (!disabled) onSelect(action); }}
            onKeyDown={event => {
              if (!disabled && (event.key === 'Enter' || event.key === ' ')) {
                event.preventDefault();
                onSelect(action);
              }
            }}
          >
            <path d={path} style={pathStyle} />
            <foreignObject x={x - 11} y={y - 19} width={22} height={22} pointerEvents="none">
              <ActionIcon icon={action.icon} type={action.executor.type} size={22} />
            </foreignObject>
            <foreignObject {...labelBox} pointerEvents="none" aria-hidden="true">
              <div className="wheel-label" dir="auto">{label}</div>
            </foreignObject>
          </g>
        );
      })}
      {inspected && (
        <foreignObject x={22} y={7} width={376} height={406} pointerEvents="none" aria-hidden="true">
          <div className="wheel-action-name" dir="auto">{inspected.label || 'Action'}</div>
        </foreignObject>
      )}
    </svg>
  );
}
