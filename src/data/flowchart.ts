/**
 * Flowchart model and parsing helpers.
 *
 * A task flowchart is a tiny, dependency-free graph. The simple arrow form
 * ("Plan -> Build -> Review") is still a flat chain. Sibling sub-steps use
 * brackets ("Plan -> [Research, Design] -> Review"), which marks Research and
 * Design as children of Plan at the same level. Nested brackets create deeper
 * levels. It all renders with plain SVG so the feature keeps working offline.
 */

export type FlowchartNodeKind = 'step' | 'start' | 'decision' | 'end';

export const FLOWCHART_NODE_WIDTH = 132;
export const FLOWCHART_NODE_HEIGHT = 40;
export const FLOWCHART_SIBLING_GAP = 24;
export const FLOWCHART_LEVEL_GAP = 54;
export const FLOWCHART_CHAIN_GAP = 46;

export interface FlowchartNode {
  id: string;
  label: string;
  /** Parent step for a sub-step. Steps without this value are top level. */
  parentId?: string;
  /** Bracketed sibling group, used to round-trip the editor text exactly. */
  groupId?: string;
  /** Canvas shape. Plain text steps are always 'step'. */
  kind?: FlowchartNodeKind;
  /** Canvas position; absent positions are auto-laid out. */
  x?: number;
  y?: number;
}

export interface FlowchartEdge {
  id: string;
  from: string;
  to: string;
  label?: string;
}

export interface TaskFlowchart {
  nodes: FlowchartNode[];
  edges: FlowchartEdge[];
}

const ARROW_SEPARATOR = /\s*(?:->|→|=>)\s*/;

const normalizeArrows = (raw: string): string =>
  String(raw || '').replace(/\s*(?:->|→|=>)\s*/g, '->');

const stripPrompt = (raw: string): string => {
  let value = String(raw || '').trim();

  // When a task message embeds a flowchart, everything before the word
  // "flowchart" is task context rather than diagram content.
  const marker = value.search(/\b(?:flowchart|flow\s*chart|diagram|workflow)\b/i);
  if (marker >= 0) value = value.slice(marker);

  value = value.replace(
    /^(?:(?:ok|okay|so|now|and|well|please|hey|yes|yeah|yep|sure)\b[\s,.:-]*)*/i,
    ''
  );
  value = value.replace(/^(?:can|could)\s+you\s+(?:please\s+)?/i, '');
  value = value.replace(
    /^(?:create|add|make|draw|build|show|generate|attach|include)\s+(?:a|an|the|new)?\s*(?:flowchart|flow\s*chart|diagram|workflow)\b\s*(?:for|of|about|to|:)?\s*/i,
    ''
  );
  value = value.replace(
    /\b(?:with|and|include|including|attach)\s+(?:a\s+)?(?:flowchart|flow\s*chart|diagram|workflow)\b\s*(?:for|of|about|to|:)?\s*/i,
    ''
  );
  value = value.replace(
    /^(?:create|add|make|new|set\s+up)\s+(?:a|an|the|new)?\s*(?:to-?do|todo|task|reminder|flowchart|flow\s*chart|diagram|workflow)\b\s*(?:for|to|about|:)?\s*/i,
    ''
  );
  value = value.replace(
    /^\s*(?:flowchart|flow\s*chart|diagram|workflow)\b\s*(?:steps?\s*)?(?:for|of|about|to|:)?\s*/i,
    ''
  );
  value = value.replace(/^\s*(?:flowchart|flow\s*chart|diagram|workflow)\s*[:：-]\s*/i, '');

  // "Launch plan: Research -> Build" means the steps start after the colon.
  if (ARROW_SEPARATOR.test(value) && !value.includes('\n')) {
    value = value.replace(/^[^:]+:\s*(?=.*(?:->|→|=>))/, '');
  }

  return value.trim();
};

const cleanStep = (raw: string): string =>
  String(raw || '')
    .trim()
    .replace(/^(?:step\s*\d+\s*[:.)-]\s*)/i, '')
    .replace(/[.;,]+$/, '')
    .trim();

interface ParsedStep {
  label: string;
  parentIndex: number | null;
  groupId: string | null;
}

interface ParsedFlowchart {
  steps: ParsedStep[];
  edges: Array<[number, number]>;
  groupCounter: number;
}

/** Split on a separator only when it is outside any bracket group. */
const splitOutsideBrackets = (value: string, separator: ',' | '->'): string[] => {
  let depth = 0;
  let current = '';
  const parts: string[] = [];

  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];

    if (char === '[') {
      depth += 1;
      current += char;
      continue;
    }
    if (char === ']') {
      depth = Math.max(0, depth - 1);
      current += char;
      continue;
    }

    const matches =
      depth === 0 &&
      (separator === ',' ? char === ',' : char === '-' && value[index + 1] === '>');

    if (matches) {
      parts.push(current);
      current = '';
      if (separator === '->') index += 1;
      continue;
    }

    current += char;
  }

  parts.push(current);
  return parts.map((part) => part.trim()).filter(Boolean);
};

/** Parse one arrow sequence. Bracket segments become sibling children. */
const parseExpression = (
  raw: string,
  parentIndex: number | null,
  result: ParsedFlowchart,
  groupId: string | null = null
): number[] => {
  const value = normalizeArrows(raw).trim();
  if (!value) return [];

  const segments = splitOutsideBrackets(value, '->');
  let flowEnds: number[] = [];
  let lastSimpleIndex: number | null = null;

  for (const segment of segments) {
    const trimmed = segment.trim();
    if (!trimmed) continue;

    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      const ownerIndex = lastSimpleIndex ?? parentIndex;
      const childGroupId = `group-${(result.groupCounter += 1)}`;
      const childIndices: number[] = [];

      for (const item of splitOutsideBrackets(trimmed.slice(1, -1), ',')) {
        childIndices.push(...parseExpression(item, ownerIndex, result, childGroupId));
      }

      for (const from of flowEnds) {
        for (const to of childIndices) result.edges.push([from, to]);
      }
      flowEnds = childIndices;
      continue;
    }

    const label = cleanStep(trimmed);
    if (!label) continue;

    const index = result.steps.length;
    result.steps.push({ label, parentIndex, groupId });
    for (const from of flowEnds) result.edges.push([from, index]);
    flowEnds = [index];
    lastSimpleIndex = index;
  }

  return flowEnds;
};

/** Normalize a flowchart document, including legacy comma/then step lists. */
const parseDocument = (raw: string): ParsedFlowchart | null => {
  const value = normalizeArrows(raw).trim();
  if (!value) return null;

  const result: ParsedFlowchart = { steps: [], edges: [], groupCounter: 0 };
  const lines = value.split(/\n+|;+/).map((line) => line.trim()).filter(Boolean);

  for (const line of lines) {
    const cleaned = line
      .replace(/^(?:steps?|flow|plan)\s*[:：]\s*/i, '')
      .trim();
    if (!cleaned) continue;

    if (/[\[\]]/.test(cleaned) || cleaned.includes('->')) {
      parseExpression(cleaned, null, result);
      continue;
    }

    const parts = /\bthen\b/i.test(cleaned)
      ? cleaned.split(/\s+\bthen\b\s+/i)
      : cleaned.includes(',')
        ? cleaned.split(/\s*,\s*/)
        : [cleaned];

    for (const part of parts) parseExpression(part, null, result);
  }

  // Drop consecutive duplicate labels without leaving dangling references.
  const keep: number[] = [];
  const remap: number[] = [];
  for (let index = 0; index < result.steps.length; index += 1) {
    const step = result.steps[index];
    const previous = result.steps[keep[keep.length - 1]];
    const duplicate =
      previous &&
      previous.label.toLowerCase() === step.label.toLowerCase() &&
      previous.parentIndex === step.parentIndex &&
      previous.groupId === step.groupId;

    if (duplicate) {
      remap[index] = keep[keep.length - 1];
      continue;
    }

    remap[index] = keep.length;
    keep.push(index);
  }

  const steps = keep.map((index) => {
    const step = result.steps[index];
    return {
      label: step.label,
      parentIndex: step.parentIndex === null ? null : (remap[step.parentIndex] ?? null),
      groupId: step.groupId,
    };
  });

  const edges = result.edges
    .map(([from, to]) => [remap[from], remap[to]] as [number, number])
    .filter(([from, to]) => from !== undefined && to !== undefined && from !== to);

  return { steps, edges, groupCounter: result.groupCounter };
};

/** Parse "Research -> Design -> Build" or "Plan -> [Research, Design]" into a flowchart. */
export function parseFlowchartSteps(raw: string): TaskFlowchart | null {
  const value = stripPrompt(raw);
  if (!value) return null;

  const document = parseDocument(value);
  if (!document || document.steps.length < 2) return null;

  const nodes: FlowchartNode[] = document.steps.map((step, index) => ({
    id: `step-${index + 1}`,
    label: step.label,
    ...(step.parentIndex !== null ? { parentId: `step-${step.parentIndex + 1}` } : {}),
    ...(step.groupId ? { groupId: step.groupId } : {}),
  }));

  const edges: FlowchartEdge[] = document.edges.map(([from, to], index) => ({
    id: `edge-${index + 1}`,
    from: `step-${from + 1}`,
    to: `step-${to + 1}`,
  }));

  return { nodes, edges };
}

const validParent = (flowchart: TaskFlowchart, node: FlowchartNode): string | null => {
  if (!node.parentId) return null;
  return flowchart.nodes.some((candidate) => candidate.id === node.parentId) ? node.parentId : null;
};

const serializeNode = (
  node: FlowchartNode,
  childrenByParent: Map<string, FlowchartNode[]>,
  visited: Set<string>
): string => {
  if (visited.has(node.id)) return node.label;
  const nextVisited = new Set(visited).add(node.id);
  const children = childrenByParent.get(node.id) ?? [];
  if (!children.length) return node.label;
  return `${node.label} -> [${children
    .map((child) => serializeNode(child, childrenByParent, nextVisited))
    .join(', ')}]`;
};

/** Serialize a flowchart to the arrow/bracket notation used by chat and the editor. */
export function flowchartToText(flowchart: TaskFlowchart | null | undefined): string {
  if (!flowchart?.nodes?.length) return '';

  const childrenByParent = new Map<string, FlowchartNode[]>();
  for (const node of flowchart.nodes) {
    const parentId = validParent(flowchart, node);
    if (!parentId) continue;
    const children = childrenByParent.get(parentId) ?? [];
    children.push(node);
    childrenByParent.set(parentId, children);
  }

  const roots = flowchart.nodes.filter((node) => !validParent(flowchart, node));
  if (!roots.length) return '';

  const segments: Array<{ groupId: string | null; nodes: FlowchartNode[] }> = [];
  for (const node of roots) {
    if (node.groupId) {
      const existing = segments.find((segment) => segment.groupId === node.groupId);
      if (existing) {
        existing.nodes.push(node);
        continue;
      }
    }
    segments.push({ groupId: node.groupId ?? null, nodes: [node] });
  }

  return segments
    .map((segment) => {
      const text = segment.nodes.map((node) =>
        serializeNode(node, childrenByParent, new Set())
      );
      return segment.groupId ? `[${text.join(', ')}]` : text[0];
    })
    .join(' -> ');
}

/** Return a readable error when a flowchart cannot be attached to a task. */
export function validateFlowchart(flowchart: TaskFlowchart | null | undefined): string | null {
  if (!flowchart) return null;
  if (flowchart.nodes.length < 2) return 'Add at least two steps to the flowchart.';
  if (flowchart.nodes.some((node) => !node.label.trim())) return 'Every flowchart step needs a label.';

  const ids = new Set<string>();
  for (const node of flowchart.nodes) {
    if (ids.has(node.id)) return 'Flowchart steps must have unique IDs.';
    ids.add(node.id);
  }

  for (const node of flowchart.nodes) {
    if (node.parentId && !ids.has(node.parentId)) {
      return 'Sub-steps must reference an existing parent step.';
    }
  }

  for (const edge of flowchart.edges) {
    if (!ids.has(edge.from) || !ids.has(edge.to)) {
      return 'Flowchart connections must reference existing steps.';
    }
  }
  if (hasFlowchartCycle(flowchart)) {
    return 'Flowchart connections cannot loop back on themselves.';
  }
  return null;
}

/** Build a flowchart from editable text, preserving IDs where possible. */
export function updateFlowchartFromText(
  raw: string,
  previous: TaskFlowchart | null | undefined
): TaskFlowchart | null {
  const document = parseDocument(stripPrompt(raw));
  if (!document || document.steps.length < 2) return null;

  const nodes: FlowchartNode[] = document.steps.map((step, index) => ({
    id: previous?.nodes?.[index]?.id ?? `step-${index + 1}`,
    label: step.label,
    ...(step.parentIndex !== null
      ? { parentId: previous?.nodes?.[step.parentIndex]?.id ?? `step-${step.parentIndex + 1}` }
      : {}),
    ...(step.groupId ? { groupId: step.groupId } : {}),
  }));

  return {
    nodes,
    edges: document.edges.map(([from, to], index) => ({
      id: previous?.edges?.[index]?.id ?? `edge-${index + 1}`,
      from: nodes[from].id,
      to: nodes[to].id,
    })),
  };
}

/** Highest parent-child depth in a flowchart (a flat chart has one level). */
export function flowchartLevelCount(flowchart: TaskFlowchart | null | undefined): number {
  if (!flowchart?.nodes?.length) return 0;
  const byId = new Map(flowchart.nodes.map((node) => [node.id, node]));
  const cache = new Map<string, number>();

  const depthOf = (node: FlowchartNode, seen: Set<string>): number => {
    if (cache.has(node.id)) return cache.get(node.id) ?? 1;
    if (seen.has(node.id) || !node.parentId) return 1;
    const parent = byId.get(node.parentId);
    if (!parent) return 1;
    const depth = depthOf(parent, new Set(seen).add(node.id)) + 1;
    cache.set(node.id, depth);
    return depth;
  };

  return Math.max(...flowchart.nodes.map((node) => depthOf(node, new Set())));
}

/** Number of steps that own more than one child at the same level. */
export function flowchartBranchCount(flowchart: TaskFlowchart | null | undefined): number {
  if (!flowchart?.nodes?.length) return 0;
  const counts = new Map<string, number>();
  const ids = new Set(flowchart.nodes.map((node) => node.id));

  for (const node of flowchart.nodes) {
    if (node.parentId && ids.has(node.parentId)) {
      counts.set(node.parentId, (counts.get(node.parentId) ?? 0) + 1);
    }
  }

  return [...counts.values()].filter((count) => count > 1).length;
}

/** True when the flow edges alone would create a loop from startId to targetId. */
export function wouldCreateFlowchartCycle(
  flowchart: TaskFlowchart | null | undefined,
  fromId: string,
  toId: string
): boolean {
  if (!flowchart || fromId === toId) return true;
  const neighbours = new Map<string, string[]>();
  for (const edge of flowchart.edges ?? []) {
    const links = neighbours.get(edge.from) ?? [];
    links.push(edge.to);
    neighbours.set(edge.from, links);
  }

  const seen = new Set<string>();
  const stack = [toId];
  while (stack.length) {
    const current = stack.pop() as string;
    if (current === fromId) return true;
    if (seen.has(current)) continue;
    seen.add(current);
    stack.push(...(neighbours.get(current) ?? []));
  }
  return false;
}

/** Detect an existing loop in the combined hierarchy/flow graph. */
export function hasFlowchartCycle(flowchart: TaskFlowchart | null | undefined): boolean {
  if (!flowchart?.nodes?.length) return false;
  return flowchart.edges.some((edge) =>
    wouldCreateFlowchartCycle(
      { nodes: flowchart.nodes, edges: flowchart.edges.filter((item) => item.id !== edge.id) },
      edge.from,
      edge.to
    )
  );
}

/** Give every node a tidy position while keeping parents above their children. */
export function autoLayoutFlowchart(flowchart: TaskFlowchart | null | undefined): TaskFlowchart | null {
  if (!flowchart?.nodes?.length) return null;

  const nodes = flowchart.nodes;
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const childrenByParent = new Map<string, FlowchartNode[]>();
  for (const node of nodes) {
    const parentId = node.parentId && byId.has(node.parentId) ? node.parentId : null;
    if (!parentId) continue;
    const children = childrenByParent.get(parentId) ?? [];
    children.push(node);
    childrenByParent.set(parentId, children);
  }

  const positioned = new Map<string, { x: number; y: number }>();
  const hasHierarchy = nodes.some((node) => node.parentId && byId.has(node.parentId));

  if (!hasHierarchy) {
    nodes.forEach((node, index) => {
      positioned.set(node.id, {
        x: 12 + index * (FLOWCHART_NODE_WIDTH + FLOWCHART_CHAIN_GAP),
        y: 16,
      });
    });
  } else {
    const roots = nodes.filter((node) => !node.parentId || !byId.has(node.parentId));
    const rootNodes = roots.length ? roots : nodes;
    let leafIndex = 0;

    const place = (node: FlowchartNode, depth: number): void => {
      const children = childrenByParent.get(node.id) ?? [];
      const y = 16 + depth * (FLOWCHART_NODE_HEIGHT + FLOWCHART_LEVEL_GAP);

      if (!children.length) {
        positioned.set(node.id, {
          x: 12 + leafIndex * (FLOWCHART_NODE_WIDTH + FLOWCHART_SIBLING_GAP),
          y,
        });
        leafIndex += 1;
        return;
      }

      children.forEach((child) => place(child, depth + 1));
      const xs = children.map((child) => positioned.get(child.id)?.x ?? 12);
      positioned.set(node.id, {
        x: (Math.min(...xs) + Math.max(...xs)) / 2,
        y,
      });
    };

    rootNodes.forEach((node) => place(node, 0));
  }

  return {
    ...flowchart,
    nodes: nodes.map((node) => ({ ...node, ...(positioned.get(node.id) ?? {}) })),
  };
}

/** Build a sensible process graph for a task the user already created. */
export function buildTaskFlowchart(title: string): TaskFlowchart {
  const subject = String(title || '').trim().replace(/[.!?]+$/, '') || 'Task';
  const labels = [
    `Plan ${subject}`,
    'Gather what you need',
    `Do the work: ${subject}`,
    'Review the result',
    'Mark it complete',
  ];
  const nodes = labels.map((label, index) => ({ id: `step-${index + 1}`, label }));
  return {
    nodes,
    edges: nodes.slice(1).map((node, index) => ({
      id: `edge-${index + 1}`,
      from: nodes[index].id,
      to: node.id,
    })),
  };
}
