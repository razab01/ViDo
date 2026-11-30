import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CornerDownRight,
  Copy,
  Download,
  GitFork,
  Grid3x3,
  Magnet,
  Maximize2,
  Plus,
  Redo2,
  Trash2,
  Undo2,
  Workflow,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { Badge, Button } from '../../components/ui';
import {
  FLOWCHART_LEVEL_GAP,
  FLOWCHART_NODE_HEIGHT,
  FLOWCHART_NODE_WIDTH,
  FLOWCHART_SIBLING_GAP,
  autoLayoutFlowchart,
  flowchartBranchCount,
  flowchartLevelCount,
  validateFlowchart,
  wouldCreateFlowchartCycle,
  type FlowchartEdge,
  type FlowchartNode,
  type FlowchartNodeKind,
  type TaskFlowchart,
} from '../../data/flowchart';

export interface FlowchartCanvasProps {
  value: TaskFlowchart | null | undefined;
  onChange: (next: TaskFlowchart | null) => void;
}

type Selection = { kind: 'node' | 'edge'; id: string } | null;
type Point = { x: number; y: number };
type DraftConnection = { fromId: string; port: 'right' | 'bottom'; point: Point };

const WIDTH = FLOWCHART_NODE_WIDTH;
const HEIGHT = FLOWCHART_NODE_HEIGHT;
const GRID = 20;
const EMPTY: TaskFlowchart = { nodes: [], edges: [] };

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const snap = (value: number, enabled: boolean) => (enabled ? Math.round(value / GRID) * GRID : value);
const shorten = (label: string) => (label.length > 17 ? `${label.slice(0, 16)}…` : label);

const ensurePositions = (chart: TaskFlowchart): TaskFlowchart => {
  const laidOut = autoLayoutFlowchart(chart) ?? chart;
  const byId = new Map(laidOut.nodes.map((node) => [node.id, node]));
  return {
    ...chart,
    nodes: chart.nodes.map((node) =>
      typeof node.x === 'number' && typeof node.y === 'number'
        ? node
        : { ...node, x: byId.get(node.id)?.x ?? 12, y: byId.get(node.id)?.y ?? 16 }
    ),
  };
};

const anchorTowards = (node: FlowchartNode, target: Point, port?: 'right' | 'bottom'): Point => {
  const x = node.x ?? 12;
  const y = node.y ?? 16;
  const center = { x: x + WIDTH / 2, y: y + HEIGHT / 2 };

  if (port === 'right') return { x: x + WIDTH, y: center.y };
  if (port === 'bottom') return { x: center.x, y: y + HEIGHT };

  const dx = target.x - center.x;
  const dy = target.y - center.y;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return { x: dx >= 0 ? x + WIDTH : x, y: center.y };
  }
  return { x: center.x, y: dy >= 0 ? y + HEIGHT : y };
};

const edgePath = (from: Point, to: Point): string => {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.abs(dx) >= Math.abs(dy)) {
    const bend = clamp(Math.abs(dx) * 0.45, 24, 120) * (dx >= 0 ? 1 : -1);
    return `M ${from.x} ${from.y} C ${from.x + bend} ${from.y}, ${to.x - bend} ${to.y}, ${to.x} ${to.y}`;
  }
  const bend = clamp(Math.abs(dy) * 0.45, 24, 120) * (dy >= 0 ? 1 : -1);
  return `M ${from.x} ${from.y} C ${from.x} ${from.y + bend}, ${to.x} ${to.y - bend}, ${to.x} ${to.y}`;
};

const nodeShape = (node: FlowchartNode) => {
  const kind: FlowchartNodeKind = node.kind ?? 'step';
  if (kind === 'decision') {
    return <polygon points={`${WIDTH / 2},0 ${WIDTH},${HEIGHT / 2} ${WIDTH / 2},${HEIGHT} 0,${HEIGHT / 2}`} />;
  }
  return <rect width={WIDTH} height={HEIGHT} rx={kind === 'step' ? 10 : HEIGHT / 2} />;
};

/** Interactive, dependency-free flowchart canvas for task steps. */
export const FlowchartCanvas: React.FC<FlowchartCanvasProps> = ({ value, onChange }) => {
  const chart = value ?? EMPTY;
  const svgRef = useRef<SVGSVGElement>(null);

  const [past, setPast] = useState<TaskFlowchart[]>([]);
  const [future, setFuture] = useState<TaskFlowchart[]>([]);
  const [viewport, setViewport] = useState({ x: 24, y: 20, zoom: 1 });
  const [selection, setSelection] = useState<Selection>(null);
  const [draft, setDraft] = useState<DraftConnection | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingLabel, setEditingLabel] = useState('');
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [drag, setDrag] = useState<
    | { kind: 'node'; id: string; startX: number; startY: number; originX: number; originY: number }
    | { kind: 'pan'; startX: number; startY: number; originX: number; originY: number }
    | null
  >(null);

  const positions = useMemo(() => {
    const prepared = ensurePositions(chart);
    return new Map(prepared.nodes.map((node) => [node.id, { x: node.x ?? 12, y: node.y ?? 16 }]));
  }, [chart]);

  const error = chart.nodes.length ? validateFlowchart(chart) : null;

  const remember = useCallback(() => {
    setPast((items) => [...items.slice(-29), chart]);
    setFuture([]);
  }, [chart]);

  const commit = useCallback(
    (next: TaskFlowchart) => {
      remember();
      onChange(next);
    },
    [onChange, remember]
  );

  const selectedNode =
    selection?.kind === 'node' ? chart.nodes.find((node) => node.id === selection.id) : undefined;
  const selectedEdge =
    selection?.kind === 'edge' ? chart.edges.find((edge) => edge.id === selection.id) : undefined;

  const toWorld = useCallback(
    (clientX: number, clientY: number): Point => {
      const rect = svgRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      return {
        x: (clientX - rect.left - viewport.x) / viewport.zoom,
        y: (clientY - rect.top - viewport.y) / viewport.zoom,
      };
    },
    [viewport]
  );

  const updateNode = useCallback(
    (id: string, patch: Partial<FlowchartNode>, record = true) => {
      const next = ensurePositions({
        ...chart,
        nodes: chart.nodes.map((node) => (node.id === id ? { ...node, ...patch } : node)),
      });
      if (record) commit(next);
      else onChange(next);
    },
    [chart, commit, onChange]
  );

  const addNode = (kind: FlowchartNodeKind = 'step', parentId?: string) => {
    const base = ensurePositions(chart);
    const siblings = parentId ? base.nodes.filter((node) => node.parentId === parentId) : [];
    const anchorNode = parentId ? base.nodes.find((node) => node.id === parentId) : undefined;
    const center = toWorld(
      (svgRef.current?.getBoundingClientRect().left ?? 0) + (svgRef.current?.clientWidth ?? 600) / 2,
      (svgRef.current?.getBoundingClientRect().top ?? 0) + (svgRef.current?.clientHeight ?? 320) / 2
    );
    const id = `node-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const index = base.nodes.length;
    const node: FlowchartNode = {
      id,
      label: kind === 'decision' ? 'Decision?' : 'New step',
      kind,
      ...(parentId ? { parentId } : {}),
      ...(parentId && siblings[0]?.groupId ? { groupId: siblings[0].groupId } : {}),
      x: snap(
        anchorNode && parentId
          ? (anchorNode.x ?? center.x) + siblings.length * (WIDTH + FLOWCHART_SIBLING_GAP)
          : center.x - WIDTH / 2 + (index % 4) * (WIDTH + FLOWCHART_SIBLING_GAP),
        snapEnabled
      ),
      y: snap(
        anchorNode && parentId
          ? (anchorNode.y ?? center.y) + HEIGHT + FLOWCHART_LEVEL_GAP
          : center.y - HEIGHT / 2 + Math.floor(index / 4) * (HEIGHT + FLOWCHART_LEVEL_GAP),
        snapEnabled
      ),
    };

    const edges = parentId
      ? [...base.edges, { id: `edge-${Date.now()}`, from: parentId, to: id }]
      : base.edges;
    commit({ ...base, nodes: [...base.nodes, node], edges });
    setSelection({ kind: 'node', id });
    setEditingId(id);
    setEditingLabel(node.label);
  };

  const addSibling = () => {
    if (!selectedNode) {
      addNode('step');
      return;
    }
    addNode(selectedNode.kind ?? 'step', selectedNode.parentId);
  };

  const duplicateNode = () => {
    if (!selectedNode) return;
    const base = ensurePositions(chart);
    const id = `node-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const copy: FlowchartNode = {
      ...selectedNode,
      id,
      label: `${selectedNode.label} copy`,
      x: snap((selectedNode.x ?? 12) + WIDTH + FLOWCHART_SIBLING_GAP, snapEnabled),
      y: selectedNode.y ?? 16,
    };
    commit({ ...base, nodes: [...base.nodes, copy] });
    setSelection({ kind: 'node', id });
  };

  const deleteSelection = () => {
    if (!selection) return;
    if (selection.kind === 'node') {
      commit({
        nodes: chart.nodes
          .filter((node) => node.id !== selection.id)
          .map((node) => (node.parentId === selection.id ? { ...node, parentId: undefined } : node)),
        edges: chart.edges.filter(
          (edge) => edge.from !== selection.id && edge.to !== selection.id
        ),
      });
    } else {
      commit({ ...chart, edges: chart.edges.filter((edge) => edge.id !== selection.id) });
    }
    setSelection(null);
  };

  const connect = (fromId: string, toId: string) => {
    if (wouldCreateFlowchartCycle(chart, fromId, toId)) return;
    const ancestors = new Set<string>();
    let cursor = chart.nodes.find((node) => node.id === fromId)?.parentId;
    while (cursor && !ancestors.has(cursor)) {
      if (cursor === toId) return;
      ancestors.add(cursor);
      cursor = chart.nodes.find((node) => node.id === cursor)?.parentId;
    }
    const exists = chart.edges.some((edge) => edge.from === fromId && edge.to === toId);
    if (exists) return;
    const target = chart.nodes.find((node) => node.id === toId);
    const nodes = target && !target.parentId
      ? chart.nodes.map((node) => (node.id === toId ? { ...node, parentId: fromId } : node))
      : chart.nodes;
    commit({
      ...chart,
      nodes,
      edges: [...chart.edges, { id: `edge-${Date.now()}`, from: fromId, to: toId }],
    });
  };

  const undo = () => {
    if (!past.length) return;
    const previous = past[past.length - 1];
    setPast((items) => items.slice(0, -1));
    setFuture((items) => [chart, ...items]);
    onChange(previous);
  };

  const redo = () => {
    if (!future.length) return;
    const next = future[0];
    setFuture((items) => items.slice(1));
    setPast((items) => [...items, chart]);
    onChange(next);
  };

  const fitToView = () => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || !chart.nodes.length) return;
    const prepared = ensurePositions(chart);
    const xs = prepared.nodes.map((node) => node.x ?? 12);
    const ys = prepared.nodes.map((node) => node.y ?? 16);
    const minX = Math.min(...xs);
    const minY = Math.min(...ys);
    const maxX = Math.max(...xs) + WIDTH;
    const maxY = Math.max(...ys) + HEIGHT;
    const zoom = clamp(
      Math.min((rect.width - 48) / Math.max(1, maxX - minX), (rect.height - 48) / Math.max(1, maxY - minY)),
      0.4,
      1.5
    );
    setViewport({
      zoom,
      x: (rect.width - (maxX - minX) * zoom) / 2 - minX * zoom,
      y: (rect.height - (maxY - minY) * zoom) / 2 - minY * zoom,
    });
  };

  const exportSvg = () => {
    const svg = svgRef.current;
    if (!svg) return;
    const clone = svg.cloneNode(true) as SVGSVGElement;
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('width', String(svg.clientWidth || 800));
    clone.setAttribute('height', String(svg.clientHeight || 400));
    const style = getComputedStyle(document.documentElement);
    const markup = new XMLSerializer()
      .serializeToString(clone)
      .replace(/var\((--[\w-]+)(?:,[^)]*)?\)/g, (_, name: string) => style.getPropertyValue(name).trim() || '#334155');
    const url = URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'vido-flowchart.svg';
    link.click();
    URL.revokeObjectURL(url);
  };

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (editingId || target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && key === 'z') {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
      } else if ((event.ctrlKey || event.metaKey) && key === 'y') {
        event.preventDefault();
        redo();
      } else if ((event.key === 'Delete' || event.key === 'Backspace') && selection) {
        event.preventDefault();
        deleteSelection();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  });

  const handlePointerMove = (event: React.PointerEvent<SVGSVGElement>) => {
    if (draft) {
      setDraft({ ...draft, point: toWorld(event.clientX, event.clientY) });
      return;
    }
    if (!drag) return;
    if (drag.kind === 'pan') {
      setViewport((view) => ({
        ...view,
        x: drag.originX + (event.clientX - drag.startX),
        y: drag.originY + (event.clientY - drag.startY),
      }));
      return;
    }
    const point = toWorld(event.clientX, event.clientY);
    updateNode(
      drag.id,
      {
        x: snap(drag.originX + point.x - drag.startX, snapEnabled),
        y: snap(drag.originY + point.y - drag.startY, snapEnabled),
      },
      false
    );
  };

  const handlePointerUp = () => {
    if (draft) {
      const rect = svgRef.current?.getBoundingClientRect();
      const target = (document.elementFromPoint(
        (rect?.left ?? 0) + draft.point.x * viewport.zoom + viewport.x,
        (rect?.top ?? 0) + draft.point.y * viewport.zoom + viewport.y
      ) as Element | null)?.closest('[data-node-id]');
      const toId = target?.getAttribute('data-node-id');
      if (toId && toId !== draft.fromId) connect(draft.fromId, toId);
      setDraft(null);
    }
    setDrag(null);
  };

  const startNodeDrag = (event: React.PointerEvent, node: FlowchartNode) => {
    event.stopPropagation();
    const point = toWorld(event.clientX, event.clientY);
    remember();
    setSelection({ kind: 'node', id: node.id });
    setDrag({
      kind: 'node',
      id: node.id,
      startX: point.x,
      startY: point.y,
      originX: node.x ?? 12,
      originY: node.y ?? 16,
    });
  };

  const startConnection = (event: React.PointerEvent, node: FlowchartNode, port: 'right' | 'bottom') => {
    event.stopPropagation();
    setSelection({ kind: 'node', id: node.id });
    setDraft({ fromId: node.id, port, point: toWorld(event.clientX, event.clientY) });
  };

  const commitLabel = () => {
    if (!editingId) return;
    const label = editingLabel.trim();
    if (label) updateNode(editingId, { label });
    setEditingId(null);
  };

  const edgeAnchor = (edge: FlowchartEdge) => {
    const from = chart.nodes.find((node) => node.id === edge.from);
    const to = chart.nodes.find((node) => node.id === edge.to);
    if (!from || !to) return null;
    const fromPoint = anchorTowards(from, {
      x: to.x ?? 12,
      y: to.y ?? 16,
    });
    const toPoint = anchorTowards(to, {
      x: from.x ?? 12,
      y: from.y ?? 16,
    });
    return { path: edgePath(fromPoint, toPoint), fromPoint, toPoint };
  };

  return (
    <section className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Badge size="sm" variant="accent">
            <Workflow className="w-3 h-3 mr-1" /> Canvas
          </Badge>
          <span className="text-[10px] text-[var(--faint)]">
            Drag nodes · drag a port to connect · double-click to rename
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button type="button" variant="secondary" size="sm" onClick={() => addNode('step')}>
            <Plus className="w-3.5 h-3.5" /> Step
          </Button>
          <Button type="button" variant="secondary" size="sm" onClick={() => addNode('decision')}>
            Decision
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => addNode('step', selectedNode?.id)}
            disabled={!selectedNode}
          >
            <CornerDownRight className="w-3.5 h-3.5" /> Child
          </Button>
          <Button type="button" variant="secondary" size="sm" onClick={addSibling}>
            <GitFork className="w-3.5 h-3.5" /> Sibling
          </Button>
          <Button type="button" variant="secondary" size="sm" onClick={duplicateNode} disabled={!selectedNode}>
            <Copy className="w-3.5 h-3.5" /> Duplicate
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={deleteSelection} disabled={!selection}>
            <Trash2 className="w-3.5 h-3.5" /> Delete
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <select
          aria-label="Selected node type"
          value={selectedNode?.kind ?? 'step'}
          disabled={!selectedNode}
          onChange={(event) => updateNode(selectedNode!.id, { kind: event.target.value as FlowchartNodeKind })}
          className="px-2 py-1 text-[11px] bg-[var(--surface)] text-[var(--ink)] border border-[var(--line)] rounded-md disabled:opacity-50"
        >
          <option value="start">Start</option>
          <option value="step">Step</option>
          <option value="decision">Decision</option>
          <option value="end">End</option>
        </select>
        <input
          aria-label="Selected node label"
          value={selectedNode?.label ?? ''}
          disabled={!selectedNode}
          onChange={(event) => updateNode(selectedNode!.id, { label: event.target.value })}
          placeholder="Select a node to rename"
          className="w-40 px-2 py-1 text-[11px] bg-[var(--surface)] text-[var(--ink)] border border-[var(--line)] rounded-md placeholder-[var(--faint)] disabled:opacity-50"
        />
        <input
          aria-label="Selected connection label"
          value={selectedEdge?.label ?? ''}
          disabled={!selectedEdge}
          onChange={(event) =>
            onChange({ ...chart, edges: chart.edges.map((edge) => (edge.id === selectedEdge!.id ? { ...edge, label: event.target.value } : edge)) })
          }
          placeholder="Connection label"
          className="w-32 px-2 py-1 text-[11px] bg-[var(--surface)] text-[var(--ink)] border border-[var(--line)] rounded-md placeholder-[var(--faint)] disabled:opacity-50"
        />
        <span className="flex-1" />
        <Button type="button" variant="ghost" size="sm" onClick={undo} disabled={!past.length} aria-label="Undo">
          <Undo2 className="w-3.5 h-3.5" />
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={redo} disabled={!future.length} aria-label="Redo">
          <Redo2 className="w-3.5 h-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => commit(autoLayoutFlowchart(chart) ?? chart)}
          aria-label="Auto arrange"
        >
          <Grid3x3 className="w-3.5 h-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setSnapEnabled((value) => !value)}
          aria-label="Toggle snap to grid"
          className={snapEnabled ? 'text-[var(--accent)]' : ''}
        >
          <Magnet className="w-3.5 h-3.5" />
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => setViewport((view) => ({ ...view, zoom: clamp(view.zoom - 0.15, 0.4, 2.5) }))} aria-label="Zoom out">
          <ZoomOut className="w-3.5 h-3.5" />
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => setViewport((view) => ({ ...view, zoom: clamp(view.zoom + 0.15, 0.4, 2.5) }))} aria-label="Zoom in">
          <ZoomIn className="w-3.5 h-3.5" />
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={fitToView} aria-label="Fit to view">
          <Maximize2 className="w-3.5 h-3.5" />
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={exportSvg} aria-label="Export SVG">
          <Download className="w-3.5 h-3.5" />
        </Button>
      </div>

      <div className="h-[360px] overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--canvas)]">
        <svg
          ref={svgRef}
          width="100%"
          height="100%"
          role="img"
          aria-label={`Interactive flowchart canvas with ${chart.nodes.length} steps`}
          className="touch-none cursor-grab"
          onPointerDown={(event) => {
            setSelection(null);
            setEditingId(null);
            setViewport((view) => ({ ...view }));
            setDrag({
              kind: 'pan',
              startX: event.clientX,
              startY: event.clientY,
              originX: viewport.x,
              originY: viewport.y,
            });
          }}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerUp}
          onWheel={(event) => {
            event.preventDefault();
            setViewport((view) => ({ ...view, zoom: clamp(view.zoom * (event.deltaY > 0 ? 0.92 : 1.08), 0.4, 2.5) }));
          }}
        >
          <defs>
            <pattern id="flow-grid" width={GRID} height={GRID} patternUnits="userSpaceOnUse">
              <path d={`M ${GRID} 0 L 0 0 0 ${GRID}`} fill="none" stroke="var(--line)" strokeWidth="0.6" opacity="0.45" />
            </pattern>
            <marker id="flow-canvas-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M 0 0 L 8 4 L 0 8 z" fill="var(--muted)" />
            </marker>
          </defs>

          <g transform={`translate(${viewport.x} ${viewport.y}) scale(${viewport.zoom})`}>
            <rect x={-4000} y={-4000} width={8000} height={8000} fill="url(#flow-grid)" pointerEvents="all" />

            {chart.edges.map((edge) => {
              const geometry = edgeAnchor(edge);
              if (!geometry) return null;
              const isSelected = selection?.kind === 'edge' && selection.id === edge.id;
              return (
                <g key={edge.id} onPointerDown={(event) => { event.stopPropagation(); setSelection({ kind: 'edge', id: edge.id }); }}>
                  <path
                    d={geometry.path}
                    fill="none"
                    stroke="transparent"
                    strokeWidth="14"
                    pointerEvents="stroke"
                  />
                  <path
                    d={geometry.path}
                    fill="none"
                    stroke={isSelected ? 'var(--accent)' : 'var(--muted)'}
                    strokeWidth={isSelected ? 2.5 : 1.5}
                    markerEnd="url(#flow-canvas-arrow)"
                    pointerEvents="none"
                  />
                  {edge.label ? (
                    <text
                      x={(geometry.fromPoint.x + geometry.toPoint.x) / 2}
                      y={(geometry.fromPoint.y + geometry.toPoint.y) / 2 - 5}
                      textAnchor="middle"
                      fontSize="10"
                      fill="var(--muted)"
                    >
                      {shorten(edge.label)}
                    </text>
                  ) : null}
                </g>
              );
            })}

            {draft ? (
              <path
                d={edgePath(
                  anchorTowards(
                    chart.nodes.find((node) => node.id === draft.fromId) ?? { id: draft.fromId, label: '' },
                    draft.point,
                    draft.port
                  ),
                  draft.point
                )}
                fill="none"
                stroke="var(--accent)"
                strokeWidth="1.8"
                strokeDasharray="5 4"
                pointerEvents="none"
              />
            ) : null}

            {chart.nodes.map((node) => {
              const x = positions.get(node.id)?.x ?? 12;
              const y = positions.get(node.id)?.y ?? 16;
              const isSelected = selection?.kind === 'node' && selection.id === node.id;
              return (
                <g
                  key={node.id}
                  data-node-id={node.id}
                  transform={`translate(${x} ${y})`}
                  onPointerDown={(event) => startNodeDrag(event, node)}
                  onDoubleClick={(event) => {
                    event.stopPropagation();
                    setEditingId(node.id);
                    setEditingLabel(node.label);
                  }}
                  className="cursor-move"
                >
                  <g
                    fill={isSelected ? 'var(--accent-soft)' : 'var(--surface)'}
                    stroke={isSelected ? 'var(--accent)' : 'var(--muted)'}
                    strokeWidth={isSelected ? 2 : 1.2}
                  >
                    {nodeShape(node)}
                  </g>
                  <text
                    x={WIDTH / 2}
                    y={HEIGHT / 2 + 4}
                    textAnchor="middle"
                    fontSize="11"
                    fontWeight="600"
                    fill="var(--ink)"
                    pointerEvents="none"
                  >
                    <title>{node.label}</title>
                    {shorten(node.label)}
                  </text>
                  {(['right', 'bottom'] as const).map((port) => (
                    <circle
                      key={port}
                      cx={port === 'right' ? WIDTH : WIDTH / 2}
                      cy={port === 'right' ? HEIGHT / 2 : HEIGHT}
                      r="5"
                      fill="var(--accent)"
                      className="cursor-crosshair"
                      onPointerDown={(event) => startConnection(event, node, port)}
                    />
                  ))}

                  {editingId === node.id ? (
                    <foreignObject x={4} y={4} width={WIDTH - 8} height={HEIGHT - 8}>
                      <input
                        autoFocus
                        aria-label="Edit node label"
                        value={editingLabel}
                        onChange={(event) => setEditingLabel(event.target.value)}
                        onBlur={commitLabel}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') commitLabel();
                          if (event.key === 'Escape') setEditingId(null);
                        }}
                        className="w-full h-full text-center text-[11px] bg-[var(--surface)] text-[var(--ink)] border border-[var(--accent)] rounded-md"
                      />
                    </foreignObject>
                  ) : null}
                </g>
              );
            })}
          </g>
        </svg>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[10px] text-[var(--faint)]">
          {chart.nodes.length} steps · {flowchartLevelCount(chart)} levels · {flowchartBranchCount(chart)} branches · {zoomPercent(viewport.zoom)}
        </span>
        {error ? <span className="text-[10px] text-[var(--red)]">{error}</span> : null}
      </div>
    </section>
  );
};

const zoomPercent = (zoom: number) => `${Math.round(zoom * 100)}%`;

export default FlowchartCanvas;
