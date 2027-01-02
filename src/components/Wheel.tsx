import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import type { ActionDescriptor } from '../types/actions';
import { ActionIcon } from './ActionIcon';
import { reducedMotion } from './motion';
import { advance, nearestAngle, type Spring } from './spring';
import { angleAt, center, sectorAt, sliceLabel, slicePath, svgPoint } from './wheelGeometry';

const percent = (value: number) => `${value / 4.2}%`;
/** Longer than any arrival in styles.css. */
const arrivalTime = 700;

/** Where new slices come from. `key` changes each time they arrive. */
export type Arrival = { key: number; from: 'open' | 'hub' | 'rim' | 'next' | 'previous' };
type TurningSlice = Spring & { target: number };

/** Turns slices to their places on springs, and lets the pointer hold one of them. */
function useTurningSlices(actions: ActionDescriptor[], group: string) {
  const dial = useRef<HTMLDivElement>(null);
  const slices = useRef(new Map<string, TurningSlice>());
  const shownGroup = useRef(group);
  const held = useRef<{ id: string; time: number } | null>(null);
  const frame = useRef(0);

  // A new number of slices changes their shape, so they start in place instead of turning.
  const fresh = shownGroup.current !== group;
  const placed = new Map(actions.map((action, index) => {
    const place = index * 360 / actions.length;
    const last = fresh ? undefined : slices.current.get(action.id);
    return [action.id, last ? { ...last, target: nearestAngle(last.value, place) } : { value: place, velocity: 0, target: place }];
  }));

  function draw(id: string, angle: number) {
    for (const element of dial.current?.querySelectorAll<HTMLElement>('[data-slice]') ?? []) {
      if (element.dataset.slice === id) element.style.setProperty('--angle', `${angle}deg`);
    }
  }

  function turn() {
    cancelAnimationFrame(frame.current);
    let last = performance.now();
    function step(now: number) {
      const seconds = Math.max(0, now - last) / 1000;
      last = now;
      let moving = false;
      for (const [id, slice] of slices.current) {
        if (id === held.current?.id || (slice.value === slice.target && !slice.velocity)) continue;
        Object.assign(slice, advance(slice, slice.target, seconds));
        if (reducedMotion() || (Math.abs(slice.value - slice.target) < 0.05 && Math.abs(slice.velocity) < 1)) {
          slice.value = slice.target;
          slice.velocity = 0;
        } else {
          moving = true;
        }
        draw(id, slice.value);
      }
      if (moving) frame.current = requestAnimationFrame(step);
    }
    frame.current = requestAnimationFrame(step);
  }

  useLayoutEffect(() => {
    shownGroup.current = group;
    slices.current = placed;
    turn();
  }, [group, actions.map(action => action.id).join('\n')]);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  return {
    dial,
    angle: (id: string) => placed.get(id)!.value,
    /** Where a slice is now, which can be between two renders. */
    angleNow: (id: string) => slices.current.get(id)?.value ?? 0,
    /** Puts a slice under the pointer. */
    hold(id: string, angle: number) {
      const slice = slices.current.get(id);
      if (!slice) return;
      const now = performance.now();
      const next = nearestAngle(slice.value, angle);
      const seconds = (now - (held.current?.time ?? now)) / 1000;
      // Blend with the last speed, because single pointer events are uneven.
      if (seconds > 0) slice.velocity = 0.6 * slice.velocity + 0.4 * (next - slice.value) / seconds;
      slice.value = next;
      held.current = { id, time: now };
      draw(id, next);
    },
    /** Lets the slice go with the speed it had, unless the pointer had stopped. */
    drop() {
      const slice = held.current && slices.current.get(held.current.id);
      if (slice) {
        const paused = performance.now() - held.current!.time > 80;
        slice.velocity = paused ? 0 : Math.max(-600, Math.min(600, slice.velocity));
        slice.target = nearestAngle(slice.value, slice.target);
      }
      held.current = null;
      turn();
    },
  };
}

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
  chosenId,
  arrival,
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
  /** The action that is starting. */
  chosenId?: string;
  arrival?: Arrival;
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
  // The last slice that was dragged. It is drawn above the others, also while it turns back to its place.
  const [liftedId, setLiftedId] = useState<string | null>(null);
  const [arrived, setArrived] = useState('');
  const press = useRef<{ id: string; x: number; y: number; grip: number; moved: boolean } | null>(null);
  const count = actions.length;
  const group = `${arrival?.key}-${count}`;
  const slices = useTurningSlices(actions, group);
  const path = useMemo(() => (count ? slicePath(count) : ''), [count]);
  const labels = useMemo(() => Array.from({ length: count }, (_, index) => sliceLabel(index, count)), [count]);
  const selecting = selectedId !== undefined;
  const focused = disabled ? undefined : actions.find(action => action.id === focusedId);
  const hovered = actions[activeIndex ?? -1];
  // While editing, yellow marks the selected slice. On the desktop it follows the pointer.
  const active = selecting ? actions.find(action => action.id === selectedId) : hovered ?? focused;
  const inspected = hovered ?? focused;
  const inspectedLabel = inspected && labels[actions.indexOf(inspected)];
  const lifted = actions.find(action => action.id === liftedId);

  /** The look of a slice, which its lifted copy shares. */
  function slice(action: ActionDescriptor, index: number) {
    return {
      d: path,
      'data-slice': action.id,
      className: `wheel-slice ${action === active ? 'active' : ''} ${action === hovered ? 'hovered' : ''} ${action.id === heldId ? 'held' : ''} ${action.id === chosenId ? 'chosen' : ''}`,
      style: { '--angle': `${slices.angle(action.id)}deg`, '--index': index } as CSSProperties,
    };
  }

  // Once the slices are there, moving one in the document must not play its arrival again.
  useEffect(() => {
    const timer = setTimeout(() => setArrived(group), arrivalTime);
    return () => clearTimeout(timer);
  }, [group]);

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
      held.grip = angleAt(point.x, point.y) - slices.angleNow(held.id);
      event.currentTarget.setPointerCapture(event.pointerId);
      setHeldId(held.id);
      setLiftedId(held.id);
      onHover(null);
    }
    // Close to the center, a small movement would spin the slice around.
    if (Math.hypot(point.x - center, point.y - center) > 30) slices.hold(held.id, angleAt(point.x, point.y) - held.grip);
    const index = sectorAt(point.x, point.y, count);
    if (actions[index] && actions[index].id !== held.id) onMove(held.id, index);
  }

  function release() {
    const moved = press.current?.moved;
    press.current = null;
    setHeldId(null);
    if (moved) {
      slices.drop();
      onMoveEnd?.();
    }
  }

  return (
    <div ref={slices.dial} className="wheel-dial" role="group" aria-label={ariaLabel}
      data-arrival={arrived === group ? undefined : arrival?.from}>
      <svg
        viewBox="0 0 420 420"
        className="wheel-svg"
        aria-hidden="true"
        onPointerMove={move}
        onPointerLeave={() => onHover(null)}
        onPointerUp={release}
        onPointerCancel={release}
      >
        <g key={group}>
          {actions.map((action, index) => (
            <path
              key={action.id}
              {...slice(action, index)}
              opacity={action === lifted ? 0 : undefined}
              onPointerDown={event => {
                if (!disabled && onMove && event.button === 0) {
                  press.current = { id: action.id, x: event.clientX, y: event.clientY, grip: 0, moved: false };
                }
              }}
              onClick={() => { if (!disabled) onSelect(action); }}
            />
          ))}
        </g>
      </svg>
      {actions.map((action, index) => {
        const { labelBox, offset } = labels[index];
        const label = action.label || 'Action';
        return (
          <button
            key={`${group}-${action.id}`}
            type="button"
            data-slice={action.id}
            className={`wheel-slice-label ${action === active ? 'active' : ''} ${action === lifted ? 'lifted' : ''} ${action.id === chosenId ? 'chosen' : ''}`}
            style={{
              '--angle': `${slices.angle(action.id)}deg`, '--index': index, '--shift': offset / 4.2, width: percent(labelBox.width),
            } as CSSProperties}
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
      {lifted && (
        <svg viewBox="0 0 420 420" className="wheel-svg lifted" aria-hidden="true">
          <path key={`${group}-${lifted.id}`} {...slice(lifted, actions.indexOf(lifted))} />
        </svg>
      )}
      {children}
      {inspected && inspectedLabel && !labelFits(inspected.label, inspectedLabel.labelBox.width) && (
        <div className="wheel-action-name" dir="auto" aria-hidden="true">{inspected.label}</div>
      )}
    </div>
  );
}
