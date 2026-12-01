import {
  Edit3,
  FileText,
  Film,
  Globe,
  GripVertical,
  Image,
  Layers,
  Music2,
  Plus,
  RotateCcw,
  RotateCw,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { ActionDescriptor } from '../../types/actions';
import { ActionIcon } from '../ActionIcon';
import { WheelSvg } from '../WheelSvg';
import { hitWedge } from '../wheelGeometry';

export interface FilterPreset {
  id: string;
  label: string;
  icon: typeof Globe;
  testExtension?: string;
  defaultExtensions: string[];
}

export const PREVIEW_FILTERS: FilterPreset[] = [
  { id: 'all', label: 'All Actions', icon: Layers, defaultExtensions: ['*'] },
  { id: 'images', label: 'Images', icon: Image, testExtension: 'png', defaultExtensions: ['png', 'jpg', 'webp'] },
  { id: 'videos', label: 'Video', icon: Film, testExtension: 'mp4', defaultExtensions: ['mp4', 'mov', 'mkv'] },
  { id: 'audio', label: 'Audio', icon: Music2, testExtension: 'mp3', defaultExtensions: ['mp3', 'wav'] },
  { id: 'docs', label: 'Documents', icon: FileText, testExtension: 'pdf', defaultExtensions: ['pdf', 'txt'] },
];

export function WheelCustomizer({
  actions,
  selectedAction,
  onSelectAction,
  onEditAction,
  onAddSlice,
  onReorder,
}: {
  actions: ActionDescriptor[];
  selectedAction?: ActionDescriptor | null;
  onSelectAction: (action: ActionDescriptor) => void;
  onEditAction: (action: ActionDescriptor) => void;
  onAddSlice: (presetExtensions?: string[]) => void;
  onReorder: (orderedIds: string[]) => Promise<void>;
}) {
  const [filter, setFilter] = useState<string>('all');
  const [customExt, setCustomExt] = useState('');
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const sortedActions = useMemo(() => {
    return [...actions].sort((a, b) => {
      const orderA = a.sortOrder ?? 0;
      const orderB = b.sortOrder ?? 0;
      if (orderA !== orderB) return orderA - orderB;
      const labelCmp = a.label.localeCompare(b.label);
      if (labelCmp !== 0) return labelCmp;
      return a.id.localeCompare(b.id);
    });
  }, [actions]);

  // Filter actions according to active preview filter
  const visibleActions = useMemo(() => {
    let testExt: string | null = null;
    if (filter === 'custom' && customExt.trim()) {
      testExt = customExt.trim().replace(/^\./, '').toLowerCase();
    } else {
      const preset = PREVIEW_FILTERS.find(p => p.id === filter);
      testExt = preset?.testExtension ?? null;
    }

    const enabled = sortedActions.filter(a => a.enabled);
    if (!testExt) return enabled;
    const ext = testExt;
    return enabled.filter(action => {
      const extensions = action.matching.extensions.map(e => e.toLowerCase());
      return extensions.includes('*') || extensions.includes(ext);
    });
  }, [sortedActions, filter, customExt]);

  async function reorderVisible(fromIndex: number, toIndex: number) {
    if (busy || visibleActions.length < 2 || fromIndex === toIndex) return;

    const reorderedVisible = [...visibleActions];
    const [moved] = reorderedVisible.splice(fromIndex, 1);
    reorderedVisible.splice(toIndex, 0, moved);

    // Keep filtered-out actions in their original slots across the global order.
    const visibleIdSet = new Set(reorderedVisible.map(a => a.id));
    let cursor = 0;
    const allOrderedIds = sortedActions.map(item =>
      visibleIdSet.has(item.id) ? reorderedVisible[cursor++].id : item.id,
    );

    setBusy(true);
    try {
      await onReorder(allOrderedIds);
    } finally {
      setBusy(false);
    }
  }

  function moveSlice(index: number, direction: 'cw' | 'ccw') {
    const targetIndex =
      direction === 'cw'
        ? (index + 1) % visibleActions.length
        : (index - 1 + visibleActions.length) % visibleActions.length;
    return reorderVisible(index, targetIndex);
  }

  function handleAddWithCurrentFilter() {
    const preset = PREVIEW_FILTERS.find(p => p.id === filter);
    if (filter === 'custom' && customExt.trim()) {
      onAddSlice([customExt.trim().replace(/^\./, '').toLowerCase()]);
    } else if (preset) {
      onAddSlice(preset.defaultExtensions);
    } else {
      onAddSlice(['*']);
    }
  }

  return (
    <div className="wheel-customizer-pane">
      <div className="customizer-toolbar">
        <div className="filter-button-group">
          <span className="filter-label">Preview filter:</span>
          {PREVIEW_FILTERS.map(preset => {
            const IconComp = preset.icon;
            const active = filter === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                className={`filter-chip ${active ? 'active' : ''}`}
                onClick={() => setFilter(preset.id)}
              >
                <IconComp size={15} />
                <span>{preset.label}</span>
              </button>
            );
          })}
          <div className={`custom-ext-box ${filter === 'custom' ? 'active' : ''}`}>
            <input
              type="text"
              aria-label="Filter by custom extension"
              placeholder=".ext"
              value={customExt}
              onChange={e => {
                setCustomExt(e.target.value);
                setFilter('custom');
              }}
              onFocus={() => setFilter('custom')}
            />
          </div>
        </div>

        <button
          type="button"
          className="button accent add-slice-header-btn"
          onClick={handleAddWithCurrentFilter}
        >
          <Plus size={16} /> Add Slice
        </button>
      </div>

      <div className="customizer-main-stage">
        <div className="wheel-preview-canvas">
          <div className="wheel-canvas-container">
            <WheelSvg
              actions={visibleActions}
              activeIndex={hoveredIndex}
              selectedId={selectedAction?.id}
              maxLabelLength={16}
              strokeWidth={1.8}
              onHover={point => setHoveredIndex(point ? hitWedge(point.x, point.y, visibleActions.length) : null)}
              onSelect={onSelectAction}
            />

            <div className="wheel-hub customizer-hub" aria-hidden="true">
              <Layers size={22} />
              <strong>{visibleActions.length} {visibleActions.length === 1 ? 'slice' : 'slices'}</strong>
              <span>{filter === 'custom' && customExt.trim() ? `.${customExt.trim().replace(/^\./, '')}` : PREVIEW_FILTERS.find(p => p.id === filter)?.label ?? 'All Actions'}</span>
            </div>
          </div>
        </div>

        <div className="wheel-slices-sidebar">
          <div className="slices-sidebar-header">
            <h4>Radial Wheel Slices ({visibleActions.length})</h4>
            <p>Order is clockwise starting from the top.</p>
          </div>

          <div className="slices-list-scroll">
            {visibleActions.map((action, index) => {
              const isSelected = action.id === selectedAction?.id;
              const label = action.label || 'Untitled';
              return (
                <div
                  key={action.id}
                  draggable={!busy}
                  onDragStart={() => setDragIndex(index)}
                  onDragOver={event => {
                    if (dragIndex === null) return;
                    event.preventDefault();
                    setDragOverIndex(index);
                  }}
                  onDrop={event => {
                    event.preventDefault();
                    if (dragIndex !== null && dragIndex !== index) {
                      void reorderVisible(dragIndex, index);
                    }
                    setDragIndex(null);
                    setDragOverIndex(null);
                  }}
                  onDragEnd={() => {
                    setDragIndex(null);
                    setDragOverIndex(null);
                  }}
                  className={`slice-order-row ${isSelected ? 'selected' : ''} ${dragOverIndex === index && dragIndex !== index ? 'drag-over' : ''}`}
                >
                  <span className="slice-drag-handle" aria-hidden="true"><GripVertical size={14} /></span>
                  <button
                    type="button"
                    className="slice-row-select"
                    aria-current={isSelected ? 'true' : undefined}
                    onClick={() => onSelectAction(action)}
                  >
                    <span className="slice-index-badge">#{index + 1}</span>
                    <span
                      className="slice-color-indicator"
                      style={{ backgroundColor: action.accentColor ?? '#84cc16' }}
                    />
                    <span className="slice-icon-wrap">
                      <ActionIcon icon={action.icon} type={action.executor.type} size={16} />
                    </span>
                    <div className="slice-name-group">
                      <strong>{label}</strong>
                      <small>{action.executor.type}</small>
                    </div>
                  </button>

                  <div className="slice-action-buttons">
                    <button
                      type="button"
                      className="icon-button"
                      disabled={busy}
                      aria-label={`Move ${label} counter-clockwise`}
                      title="Move Counter-Clockwise (Up)"
                      onClick={() => void moveSlice(index, 'ccw')}
                    >
                      <RotateCcw size={14} />
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      disabled={busy}
                      aria-label={`Move ${label} clockwise`}
                      title="Move Clockwise (Down)"
                      onClick={() => void moveSlice(index, 'cw')}
                    >
                      <RotateCw size={14} />
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`Edit ${label}`}
                      title="Edit Action"
                      onClick={() => onEditAction(action)}
                    >
                      <Edit3 size={14} />
                    </button>
                  </div>
                </div>
              );
            })}

            {!visibleActions.length && (
              <div className="empty-slices-state">
                <p>No enabled actions match the &ldquo;{filter}&rdquo; filter.</p>
                <button
                  type="button"
                  className="button accent"
                  onClick={handleAddWithCurrentFilter}
                >
                  <Plus size={15} /> Create matching action
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
