import { useMemo, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import type { ActionDescriptor } from '../types/actions';
import { ActionIcon } from './ActionIcon';
import { sectorAt, sliceLabel, slicePath, svgPoint } from './wheelGeometry';

const percent = (value: number) => `${value / 4.2}%`;

/** Whether a label fits its two lines. Average width of a character at the wheel's label size. */
export function labelFits(label: string, width: number) {
  const perLine = Math.floor(width / 6.2);
  let lines = 1;
  let used = 0;
  for (const word of label.trim().split(/\s+/)) {
    if (word.length > perLine) return false;
    if (used && used + 1 + word.length > perLine) {
      lines++;
      used = word.length;
    } else {
      used += (used ? 1 : 0) + word.length;
    }
  }
  return lines <= 2;
}

/** The wheel, as Action Studio edits it and as it opens over the desktop. */
export function Wheel({
  actions,
  ariaLabel,
  activeIndex,
  selectedId,
  disabled,
  onHover,
  onSelect,
  onMove,
  onMoveEnd,
  children,
}: {
  actions: ActionDescriptor[];
  ariaLabel?: string;
  activeIndex: number | null;
  selectedId?: string;
  disabled?: boolean;
  onHover: (point: { x: number; y: number } | null) => void;
  onSelect: (action: ActionDescriptor) => void;
  /** Lets people drag slices. Called each time the held slice reaches another position. */
  onMove?: (id: string, index: number) => void;
  onMoveEnd?: () => void;
  children?: ReactNode;
}) {
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [heldId, setHeldId] = useState<string | null>(null);
  const press = useRef<{ id: string; x: number; y: number; moved: boolean } | null>(null);
  const angles = useRef(new Map<string, number>());
  const count = actions.length;
  const path = useMemo(() => (count ? slicePath(count) : ''), [count]);
  const labels = useMemo(() => Array.from({ length: count }, (_, index) => sliceLabel(index, count)), [count]);
  const selecting = selectedId !== undefined;
  const focused = disabled ? undefined : actions.find(action => action.id === focusedId);
  const hovered = actions[activeIndex ?? -1];
  // While editing, yellow marks the selected slice. On the desktop it follows the pointer.
  const active = selecting ? actions.find(action => action.id === selectedId) : hovered ?? focused;
  const inspected = hovered ?? focused;
  const inspectedLabel = inspected && labels[actions.indexOf(inspected)];

  // Continue from the previous angle, so a slice never takes the long way around.
  function angle(id: string, index: number) {
    const target = index * 360 / count;
    const last = angles.current.get(id) ?? target;
    const next = last + ((target - last + 540) % 360 + 360) % 360 - 180;
    angles.current.set(id, next);
    return next;
  }

  function move(event: PointerEvent<SVGSVGElement>) {
    const point = svgPoint(event.clientX, event.clientY, event.currentTarget);
    const held = press.current;
    if (!held || !onMove) {
      onHover(point);
      return;
    }
    if (!held.moved) {
      if (Math.hypot(event.clientX - held.x, event.clientY - held.y) < 7) return;
      held.moved = true;
      event.currentTarget.setPointerCapture(event.pointerId);
      setHeldId(held.id);
      onHover(null);
    }
    const index = sectorAt(point.x, point.y, count);
    if (actions[index] && actions[index].id !== held.id) onMove(held.id, index);
  }

  function release() {
    const moved = press.current?.moved;
    press.current = null;
    setHeldId(null);
    if (moved) onMoveEnd?.();
  }

  return (
    <div className="wheel-dial" role="group" aria-label={ariaLabel}>
      <svg
        viewBox="0 0 420 420"
        className="wheel-svg"
        aria-hidden="true"
        onPointerMove={move}
        onPointerLeave={() => onHover(null)}
        onPointerUp={release}
        onPointerCancel={release}
      >
        <g key={count}>
          {actions.map((action, index) => (
            <path
              key={action.id}
              d={path}
              className={`wheel-slice ${action === active ? 'active' : ''} ${action === hovered ? 'hovered' : ''} ${action.id === heldId ? 'held' : ''}`}
              style={{ '--angle': `${angle(action.id, index)}deg` } as CSSProperties}
              onPointerDown={event => {
                if (!disabled && onMove && event.button === 0) {
                  press.current = { id: action.id, x: event.clientX, y: event.clientY, moved: false };
                }
              }}
              onClick={() => { if (!disabled) onSelect(action); }}
            />
          ))}
        </g>
      </svg>
      {actions.map((action, index) => {
        const { labelBox, icon: [, y] } = labels[index];
        const label = action.label || 'Action';
        return (
          <button
            key={`${count}-${action.id}`}
            type="button"
            className={`wheel-slice-label ${action === active ? 'active' : ''}`}
            style={{ left: percent(labelBox.x), top: percent(y - 21), width: percent(labelBox.width) }}
            tabIndex={disabled ? -1 : 0}
            aria-label={label}
            aria-disabled={disabled}
            aria-pressed={selecting ? action === active : undefined}
            onFocus={() => {
              setFocusedId(action.id);
              onHover(null);
            }}
            onBlur={() => setFocusedId(null)}
            onClick={() => { if (!disabled) onSelect(action); }}
          >
            <ActionIcon icon={action.icon} type={action.executor.type} size={22} />
            <span className="wheel-label" dir="auto">{label}</span>
          </button>
        );
      })}
      {children}
      {inspected && inspectedLabel && !labelFits(inspected.label, inspectedLabel.labelBox.width) && (
        <div className="wheel-action-name" dir="auto" aria-hidden="true">{inspected.label}</div>
      )}
    </div>
  );
}
