import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';

/** How long things take to leave, in milliseconds. `--leave` in styles.css is the same time. */
export const leaveTime = 160;

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Keeps its child on screen while it animates out, after the parent stops rendering it.
 *
 * The child cannot be used while it leaves. Showing it again always starts a new one, so it
 * never brings back the state of the one that was leaving.
 */
export function Presence({ children }: { children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const last = useRef<{ child: ReactNode; version: number; present: boolean }>({ child: null, version: 0, present: false });
  const [, redraw] = useState(0);
  const present = !!children;
  if (present) {
    last.current = { child: children, version: last.current.version + (last.current.present ? 0 : 1), present };
  } else {
    last.current.present = false;
  }

  useLayoutEffect(() => {
    if (present || !last.current.child) return;
    // A modal dialog ignores `inert` on its ancestors.
    const dialog = root.current?.querySelector('dialog');
    if (dialog) dialog.inert = true;
    const timer = setTimeout(() => {
      // Closing it gives the focus back to the control that opened it.
      dialog?.close();
      last.current.child = null;
      redraw(count => count + 1);
    }, leaveTime);
    return () => clearTimeout(timer);
  }, [present]);

  return (
    <div ref={root} className="presence" inert={!present} data-leaving={present ? undefined : ''}>
      <Fragment key={last.current.version}>{last.current.child}</Fragment>
    </div>
  );
}

export type Lingering<T> = { item: T; leaving: boolean };

/** Puts the items that are gone from `next` back beside their old neighbors, marked as leaving. */
export function withLeaving<T>(shown: Lingering<T>[], next: T[], id: (item: T) => string): Lingering<T>[] {
  const result = next.map(item => ({ item, leaving: false }));
  const ids = new Set(next.map(id));
  shown.forEach((entry, index) => {
    if (ids.has(id(entry.item))) return;
    const before = index ? id(shown[index - 1].item) : null;
    const place = before === null ? 0 : result.findIndex(({ item }) => id(item) === before) + 1;
    result.splice(place, 0, { item: entry.item, leaving: true });
  });
  return result;
}

/** Keeps removed items in a list while they animate out. */
export function useLingering<T>(items: T[], id: (item: T) => string): Lingering<T>[] {
  const shown = useRef<Lingering<T>[]>([]);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const [, redraw] = useState(0);
  shown.current = withLeaving(shown.current, items, id);

  useEffect(() => {
    for (const { item, leaving } of shown.current) {
      const key = id(item);
      if (!leaving || timers.current.has(key)) continue;
      timers.current.set(key, setTimeout(() => {
        timers.current.delete(key);
        shown.current = shown.current.filter(entry => !entry.leaving || id(entry.item) !== key);
        redraw(count => count + 1);
      }, leaveTime));
    }
  });
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  return shown.current;
}

/**
 * Slides the rows of a list to their new places when `rows`, a text that names them in order, changes.
 *
 * The slides add up, so a change during a slide bends it instead of restarting it.
 */
export function useSliding(list: RefObject<HTMLElement | null>, rows: string) {
  const last = useRef(rows);
  // Read before React changes the page, which is the last moment the old places exist.
  const before = last.current === rows || !list.current ? null
    : new Map(Array.from(list.current.children, row => [row, (row as HTMLElement).offsetTop]));

  useLayoutEffect(() => {
    last.current = rows;
    if (!before || reducedMotion()) return;
    const easing = getComputedStyle(list.current!).getPropertyValue('--spring').trim();
    for (const row of list.current!.children) {
      const moved = (before.get(row) ?? NaN) - (row as HTMLElement).offsetTop;
      if (!moved || Number.isNaN(moved)) continue;
      row.animate([{ translate: `0 ${moved}px` }, { translate: '0 0' }], { duration: 480, easing, composite: 'add' });
    }
  }, [rows]);
}
