import React, { useId } from 'react';
import {
  FLOWCHART_CHAIN_GAP,
  FLOWCHART_LEVEL_GAP,
  FLOWCHART_NODE_HEIGHT,
  FLOWCHART_NODE_WIDTH,
  FLOWCHART_SIBLING_GAP,
  flowchartLevelCount,
  type FlowchartEdge,
  type FlowchartNode,
  type TaskFlowchart,
} from '../../data/flowchart';

export interface FlowchartPreviewProps {
  flowchart: TaskFlowchart | null | undefined;
  className?: string;
}

const NODE_WIDTH = FLOWCHART_NODE_WIDTH;
const NODE_HEIGHT = FLOWCHART_NODE_HEIGHT;
const GAP = FLOWCHART_CHAIN_GAP;
const SIBLING_GAP = FLOWCHART_SIBLING_GAP;
const LEVEL_GAP = FLOWCHART_LEVEL_GAP;

const shorten = (label: string): string =>
  label.length > 18 ? `${label.slice(0, 17)}…` : label;

interface PlacedNode {
  node: FlowchartNode;
  x: number;
  y: number;
  depth: number;
}

/** Read-only SVG rendering of a task flowchart, including sibling sub-steps. */
export const FlowchartPreview: React.FC<FlowchartPreviewProps> = ({ flowchart, className = '' }) => {
  const markerId = `flow-arrow-${useId().replace(/[^a-zA-Z0-9-]/g, '')}`;
  const nodes = flowchart?.nodes ?? [];
  if (!nodes.length) return null;

  const byId = new Map(nodes.map((node) => [node.id, node]));
  const parentOf = (node: FlowchartNode): string | null =>
    node.parentId && byId.has(node.parentId) ? node.parentId : null;
  const childrenByParent = new Map<string, FlowchartNode[]>();
  for (const node of nodes) {
    const parentId = parentOf(node);
    if (!parentId) continue;
    const children = childrenByParent.get(parentId) ?? [];
    children.push(node);
    childrenByParent.set(parentId, children);
  }

  const allRoots = nodes.filter((node) => !parentOf(node));
  const roots = allRoots.length ? allRoots : nodes;
  const hasHierarchy = nodes.some((node) => parentOf(node));
  let width: number;
  let height: number;
  let placed: PlacedNode[];
  let edges: FlowchartEdge[] = flowchart?.edges ?? [];

  const hasCustomPositions = nodes.every(
    (node) => typeof node.x === 'number' && typeof node.y === 'number'
  );

  if (hasCustomPositions) {
    placed = nodes.map((node) => ({
      node,
      x: node.x as number,
      y: node.y as number,
      depth: parentOf(node) ? 1 : 0,
    }));
    width = Math.max(560, Math.max(...placed.map((entry) => entry.x)) + NODE_WIDTH + 24);
    height = Math.max(120, Math.max(...placed.map((entry) => entry.y)) + NODE_HEIGHT + 32);
  } else if (!hasHierarchy) {
    // Preserve the original flat, single-row rendering for arrow chains.
    width = Math.max(560, nodes.length * NODE_WIDTH + (nodes.length - 1) * GAP + 24);
    height = NODE_HEIGHT + 32;
    placed = nodes.map((node, index) => ({
      node,
      x: 12 + index * (NODE_WIDTH + GAP),
      y: 16,
      depth: 0,
    }));
  } else {
    const placedById = new Map<string, PlacedNode>();
    let leafIndex = 0;

    const place = (node: FlowchartNode, depth: number): PlacedNode => {
      const children = childrenByParent.get(node.id) ?? [];
      const y = 16 + depth * (NODE_HEIGHT + LEVEL_GAP);

      if (!children.length) {
        const entry: PlacedNode = {
          node,
          x: 12 + leafIndex * (NODE_WIDTH + SIBLING_GAP),
          y,
          depth,
        };
        leafIndex += 1;
        placedById.set(node.id, entry);
        return entry;
      }

      const placedChildren = children.map((child) => place(child, depth + 1));
      const minX = Math.min(...placedChildren.map((child) => child.x));
      const maxX = Math.max(...placedChildren.map((child) => child.x));
      const entry: PlacedNode = { node, x: (minX + maxX) / 2, y, depth };
      placedById.set(node.id, entry);
      return entry;
    };

    roots.forEach((root) => place(root, 0));
    placed = nodes.map((node) => placedById.get(node.id)).filter(Boolean) as PlacedNode[];

    const rootIds = new Set(roots.map((node) => node.id));
    edges = edges.filter((edge) => {
      const toNode = byId.get(edge.to);
      if (toNode && parentOf(toNode) === edge.from) return true;
      return rootIds.has(edge.from) && rootIds.has(edge.to);
    });

    width = Math.max(560, leafIndex * (NODE_WIDTH + SIBLING_GAP) + 24);
    height = Math.max(...placed.map((entry) => entry.y)) + NODE_HEIGHT + 32;
  }

  const placedById = new Map(placed.map((entry) => [entry.node.id, entry]));
  const levels = flowchartLevelCount(flowchart);

  return (
    <div className={`overflow-x-auto rounded-xl border border-[var(--line)] bg-[var(--canvas)] p-2 ${className}`}>
      <svg
        role="img"
        aria-label={`Flowchart preview: ${nodes.length} steps across ${levels} level${levels === 1 ? '' : 's'}`}
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
      >
        <defs>
          <marker
            id={markerId}
            markerWidth="8"
            markerHeight="8"
            refX="7"
            refY="4"
            orient="auto"
          >
            <path d="M 0 0 L 8 4 L 0 8 z" fill="var(--muted)" />
          </marker>
        </defs>

        {edges.map((edge) => {
          const fromEntry = placedById.get(edge.from);
          const toEntry = placedById.get(edge.to);
          if (!fromEntry || !toEntry) return null;

          const markerEnd = `url(#${markerId})`;
          if (fromEntry.y !== toEntry.y) {
            const x1 = fromEntry.x + NODE_WIDTH / 2;
            const y1 = fromEntry.y + NODE_HEIGHT;
            const x2 = toEntry.x + NODE_WIDTH / 2;
            const y2 = toEntry.y - 4;
            const bend = Math.max(14, (y2 - y1) / 2);
            return (
              <path
                key={edge.id}
                d={`M ${x1} ${y1} C ${x1} ${y1 + bend}, ${x2} ${y2 - bend}, ${x2} ${y2}`}
                fill="none"
                stroke="var(--muted)"
                strokeWidth="1.5"
                markerEnd={markerEnd}
              />
            );
          }

          const x1 = fromEntry.x + NODE_WIDTH;
          const x2 = toEntry.x - 4;
          const y = fromEntry.y + NODE_HEIGHT / 2;
          return (
            <line
              key={edge.id}
              x1={x1}
              y1={y}
              x2={x2}
              y2={y}
              stroke="var(--muted)"
              strokeWidth="1.5"
              markerEnd={markerEnd}
            />
          );
        })}

        {placed.map((entry) => (
          <g key={entry.node.id}>
            <rect
              x={entry.x}
              y={entry.y}
              width={NODE_WIDTH}
              height={NODE_HEIGHT}
              rx="10"
              fill={entry.depth === 0 ? 'var(--accent-soft)' : 'var(--canvas)'}
              stroke="var(--accent)"
              strokeOpacity={entry.depth === 0 ? 1 : 0.65}
            />
            <text
              x={entry.x + NODE_WIDTH / 2}
              y={entry.y + NODE_HEIGHT / 2 + 4}
              textAnchor="middle"
              fontSize="11"
              fontWeight="600"
              fill="var(--ink)"
            >
              <title>{entry.node.label}</title>
              {shorten(entry.node.label)}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
};

export default FlowchartPreview;
