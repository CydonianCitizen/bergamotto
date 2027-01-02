import { ArrowDownToLine, ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ActionDescriptor } from '../../types/actions';
import { Wheel, type Arrival } from '../Wheel';
import { hitWedge, wheelPageSize } from '../wheelGeometry';

export function WheelEditor({ actions, selectedId, dropping, onSelect, onReorder, onTry, onNew }: {
  actions: ActionDescriptor[];
  selectedId?: string;
  /** Files are being dragged over the window. */
  dropping: boolean;
  onSelect: (action: ActionDescriptor) => void;
  /** Receives every action on the wheel in its new order. */
  onReorder: (ids: string[]) => Promise<void>;
  onTry: () => void;
  onNew: () => void;
}) {
  const [page, setPage] = useState(0);
  const [hovered, setHovered] = useState<number | null>(null);
  const [arrival, setArrival] = useState<Arrival>();
  // The order during a drag, until the saved order catches up.
  const [order, setOrder] = useState<string[] | null>(null);
  const enabled = actions.filter(action => action.enabled);
  const hidden = actions.filter(action => !action.enabled);
  const sorted = order ? order.flatMap(id => enabled.find(action => action.id === id) ?? []) : enabled;
  const pages = Math.max(1, Math.ceil(sorted.length / wheelPageSize));
  const visiblePage = Math.min(page, pages - 1);
  const first = visiblePage * wheelPageSize;
  const shown = sorted.slice(first, first + wheelPageSize);
  const selectedIndex = enabled.findIndex(action => action.id === selectedId);

  useEffect(() => {
    if (selectedIndex !== -1) turn(Math.floor(selectedIndex / wheelPageSize));
  }, [selectedIndex]);

  function move(id: string, index: number) {
    const ids = sorted.map(action => action.id);
    ids.splice(ids.indexOf(id), 1);
    ids.splice(first + index, 0, id);
    setOrder(ids);
    if (id !== selectedId) onSelect(enabled.find(action => action.id === id)!);
  }

  function turn(next: number) {
    if (next === page) return;
    setArrival(last => ({ key: (last?.key ?? 0) + 1, from: next > page ? 'next' : 'previous' }));
    setPage(next);
    setHovered(null);
  }

  return (
    <div className="wheel-editor">
      <div className={`wheel-frame ${dropping ? 'dropping' : ''}`}>
        <Wheel
          actions={shown}
          ariaLabel="Actions on the wheel"
          activeIndex={hovered}
          selectedId={selectedId ?? ''}
          arrival={arrival}
          onHover={point => setHovered(point ? hitWedge(point.x, point.y, shown.length) : null)}
          onSelect={onSelect}
          onMove={shown.length > 1 ? move : undefined}
          onMoveEnd={() => { if (order) void onReorder(order).finally(() => setOrder(null)); }}
        >
          <button type="button" className="wheel-hub" onClick={enabled.length ? onTry : onNew}>
            {enabled.length || dropping ? (
              <>
                <ArrowDownToLine size={22} />
                <strong>{dropping ? 'Drop to open' : 'Try it'}</strong>
                <span>{dropping ? 'the wheel' : 'Drop files'}</span>
              </>
            ) : (
              <>
                <strong>Empty wheel</strong>
                <span>Add an action</span>
              </>
            )}
          </button>
        </Wheel>
      </div>
      <div className="wheel-foot">
        {pages > 1 && (
          <span className="pager">
            <button type="button" className="icon-button" aria-label="Previous page" disabled={visiblePage === 0}
              onClick={() => turn(visiblePage - 1)}><ChevronLeft size={16} /></button>
            <span aria-live="polite">{visiblePage + 1} of {pages}</span>
            <button type="button" className="icon-button" aria-label="Next page" disabled={visiblePage === pages - 1}
              onClick={() => turn(visiblePage + 1)}><ChevronRight size={16} /></button>
          </span>
        )}
        {hidden.length > 0 ? (
          <>
            <span>Not on the wheel</span>
            {hidden.map(action => (
              <button key={action.id} type="button" className="chip" aria-pressed={action.id === selectedId}
                onClick={() => onSelect(action)}>{action.label || action.id}</button>
            ))}
          </>
        ) : shown.length > 1 && <span>Drag a slice to move it</span>}
      </div>
    </div>
  );
}
