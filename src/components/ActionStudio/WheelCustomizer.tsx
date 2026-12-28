import { accentHex } from '../accent';
import {
  ChevronLeft,
  ChevronRight,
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
import { useEffect, useMemo, useState } from 'react';
import { errorText, ipc } from '../../ipc';
import type { ActionDescriptor } from '../../types/actions';
import { ActionIcon } from '../ActionIcon';
import { WheelSvg } from '../WheelSvg';
import { hitWedge, wheelPageSize } from '../wheelGeometry';

export interface FilterPreset {
  id: string;
  label: string;
  icon: typeof Globe;
  testExtension?: string;
  defaultExtensions: string[];
}

export const PREVIEW_FILTERS: FilterPreset[] = [
  { id: 'no-extension', label: 'No extension', icon: Layers, defaultExtensions: ['*'] },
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
  const [filter, setFilter] = useState('images');
  const [customExt, setCustomExt] = useState('');
  const [fileCount, setFileCount] = useState(1);
  const [showAllEnabled, setShowAllEnabled] = useState(false);
  const [page, setPage] = useState(0);
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{
    files: string[];
    source: ActionDescriptor[];
    matching: ActionDescriptor[];
    error?: string;
  }>();
  const [reorderError, setReorderError] = useState('');

  const preset = PREVIEW_FILTERS.find(item => item.id === filter);
  const customExtension = customExt.trim().replace(/^\./, '').toLowerCase();
  const extension = filter === 'custom' ? customExtension : preset?.testExtension;
  const files = useMemo(() => Array.from({ length: fileCount }, (_, index) =>
    `sample-${index + 1}${extension ? `.${extension}` : ''}`), [extension, fileCount]);

  useEffect(() => {
    let active = true;
    void ipc.matchActions(files).then(matching => {
      if (active) setPreview({ files, source: actions, matching });
    }).catch(error => {
      if (active) setPreview({ files, source: actions, matching: [], error: errorText(error) });
    });
    return () => { active = false; };
  }, [files, actions]);

  const result = preview?.files === files && preview.source === actions ? preview : undefined;
  const matchingActions = result?.matching ?? [];
  const pages = Math.max(1, Math.ceil(matchingActions.length / wheelPageSize));
  const visiblePage = Math.min(page, pages - 1);
  const pageActions = matchingActions.slice(visiblePage * wheelPageSize, (visiblePage + 1) * wheelPageSize);

  function showPage(next: number) {
    setPage(next);
    setHoveredIndex(null);
  }

  function selectFilter(next: string) {
    setFilter(next);
    showPage(0);
  }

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

  const visibleActions = showAllEnabled ? sortedActions.filter(action => action.enabled) : matchingActions;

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
    setReorderError('');
    try {
      await onReorder(allOrderedIds);
    } catch (error) {
      setReorderError(errorText(error));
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
    onAddSlice(filter === 'custom' && customExtension ? [customExtension] : preset?.defaultExtensions ?? ['*']);
  }

  return (
    <div className="wheel-customizer-pane">
      <div className="customizer-toolbar">
        <div className="filter-button-group">
          <span className="filter-label">Sample file type</span>
          {PREVIEW_FILTERS.map(preset => {
            const IconComp = preset.icon;
            const active = filter === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                className={`filter-chip ${active ? 'active' : ''}`}
                aria-pressed={active}
                onClick={() => selectFilter(preset.id)}
              >
                <IconComp size={15} />
                <span>{preset.label}</span>
              </button>
            );
          })}
          <div className={`custom-ext-box ${filter === 'custom' ? 'active' : ''}`}>
            <input
              type="text"
              aria-label="Sample file extension"
              placeholder=".ext"
              value={customExt}
              onChange={e => {
                setCustomExt(e.target.value);
                selectFilter('custom');
              }}
              onFocus={() => selectFilter('custom')}
            />
          </div>
          <select
            className="preview-file-count"
            aria-label="Sample file count"
            value={fileCount}
            onChange={event => {
              setFileCount(Number(event.target.value));
              showPage(0);
            }}
          >
            <option value={1}>1 file</option>
            <option value={2}>2 files</option>
          </select>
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
              key={visiblePage}
              actions={pageActions}
              ariaLabel="Matching sample actions"
              activeIndex={hoveredIndex}
              selectedId={selectedAction?.id}
              strokeWidth={1.8}
              onHover={point => setHoveredIndex(point ? hitWedge(point.x, point.y, pageActions.length) : null)}
              onSelect={onSelectAction}
            />

            <div className="wheel-hub customizer-hub" aria-hidden="true">
              <Layers size={22} />
              <strong>{fileCount} {fileCount === 1 ? 'file' : 'files'}</strong>
              <span>{extension ? `.${extension}` : 'No extension'}</span>
            </div>
            {pages > 1 && (
              <div className="wheel-caption">
                <div className="wheel-pages">
                  <button type="button" aria-label="Previous preview page" disabled={visiblePage === 0} onClick={() => showPage(visiblePage - 1)}><ChevronLeft size={17} /></button>
                  <span aria-live="polite">{visiblePage + 1} / {pages}</span>
                  <button type="button" aria-label="Next preview page" disabled={visiblePage === pages - 1} onClick={() => showPage(visiblePage + 1)}><ChevronRight size={17} /></button>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="wheel-slices-sidebar">
          <div className="slices-sidebar-header">
            <h4>Slice order ({visibleActions.length})</h4>
            <p>Matching slices run clockwise from the top.</p>
            <label className="slice-order-scope">
              <input type="checkbox" checked={showAllEnabled} onChange={event => setShowAllEnabled(event.target.checked)} />
              Show all enabled actions
            </label>
            {reorderError && <p role="alert">{reorderError}</p>}
          </div>

          <div className="slices-list-scroll">
            {visibleActions.map((action, index) => {
              const isSelected = action.id === selectedAction?.id;
              const label = action.label || 'Untitled';
              return (
                <div
                  key={action.id}
                  draggable={!busy}
                  onDragStart={() => setDragId(action.id)}
                  onDragOver={event => {
                    if (dragId === null) return;
                    event.preventDefault();
                    setDragOverIndex(index);
                  }}
                  onDrop={event => {
                    event.preventDefault();
                    const fromIndex = visibleActions.findIndex(item => item.id === dragId);
                    if (fromIndex !== -1 && fromIndex !== index) {
                      void reorderVisible(fromIndex, index);
                    }
                    setDragId(null);
                    setDragOverIndex(null);
                  }}
                  onDragEnd={() => {
                    setDragId(null);
                    setDragOverIndex(null);
                  }}
                  className={`slice-order-row ${isSelected ? 'selected' : ''} ${dragOverIndex === index && dragId !== action.id ? 'drag-over' : ''}`}
                >
                  <span className="slice-drag-handle" aria-hidden="true"><GripVertical size={14} /></span>
                  <button
                    type="button"
                    className="slice-row-select"
                    aria-current={isSelected ? 'true' : undefined}
                    onClick={() => {
                      const matchIndex = matchingActions.findIndex(match => match.id === action.id);
                      const matchPage = Math.floor(matchIndex / wheelPageSize);
                      if (matchIndex !== -1 && visiblePage !== matchPage) showPage(matchPage);
                      onSelectAction(action);
                    }}
                  >
                    <span className="slice-index-badge">#{index + 1}</span>
                    <span
                      className="slice-color-indicator"
                      style={{ backgroundColor: accentHex(action.accentColor) ?? '#84cc16' }}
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
                      disabled={busy || visibleActions.length < 2}
                      aria-label={`Move ${label} counter-clockwise`}
                      title="Move Counter-Clockwise (Up)"
                      onClick={() => void moveSlice(index, 'ccw')}
                    >
                      <RotateCcw size={14} />
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      disabled={busy || visibleActions.length < 2}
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

            {!showAllEnabled && !result ? (
              <div className="empty-slices-state" role="status">Matching sample files…</div>
            ) : !showAllEnabled && result?.error ? (
              <div className="empty-slices-state" role="alert">Couldn’t preview the wheel. {result.error}</div>
            ) : !visibleActions.length && (
              <div className="empty-slices-state">
                <p>{showAllEnabled ? 'There are no enabled actions.' : 'No enabled actions match these sample files on this platform.'}</p>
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
