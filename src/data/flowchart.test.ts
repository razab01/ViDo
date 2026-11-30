import { describe, expect, it } from 'vitest';
import {
  autoLayoutFlowchart,
  flowchartBranchCount,
  flowchartLevelCount,
  flowchartToText,
  parseFlowchartSteps,
  updateFlowchartFromText,
  validateFlowchart,
  wouldCreateFlowchartCycle,
} from './flowchart';

describe('flowchart data helpers', () => {
  it('parses arrow-separated steps into nodes and connected edges', () => {
    const flowchart = parseFlowchartSteps('Research -> Design -> Build');

    expect(flowchart?.nodes.map((node) => node.label)).toEqual(['Research', 'Design', 'Build']);
    expect(flowchart?.edges).toEqual([
      { id: 'edge-1', from: 'step-1', to: 'step-2' },
      { id: 'edge-2', from: 'step-2', to: 'step-3' },
    ]);
  });

  it('extracts steps from a task message that mentions a flowchart', () => {
    const flowchart = parseFlowchartSteps(
      'create a high priority task to launch with flowchart: Research -> Design -> Launch'
    );
    expect(flowchartToText(flowchart)).toBe('Research -> Design -> Launch');
  });

  it('supports then and comma separated steps', () => {
    expect(flowchartToText(parseFlowchartSteps('Plan, Build, Review'))).toBe(
      'Plan -> Build -> Review'
    );
    expect(flowchartToText(parseFlowchartSteps('Plan then Build then Review'))).toBe(
      'Plan -> Build -> Review'
    );
  });

  it('rejects a single step', () => {
    expect(parseFlowchartSteps('Just one step')).toBeNull();
    expect(parseFlowchartSteps('create a flowchart for Launch plan')).toBeNull();
  });

  it('validates missing nodes and broken edges', () => {
    expect(validateFlowchart(null)).toBeNull();
    expect(validateFlowchart({ nodes: [], edges: [] })).toMatch(/at least two steps/i);
    expect(
      validateFlowchart({
        nodes: [
          { id: 'a', label: 'Plan' },
          { id: 'b', label: 'Build' },
        ],
        edges: [{ id: 'e', from: 'a', to: 'missing' }],
      })
    ).toMatch(/existing steps/i);
    expect(
      validateFlowchart({
        nodes: [
          { id: 'a', label: 'Plan', parentId: 'missing' },
          { id: 'b', label: 'Build' },
        ],
        edges: [],
      })
    ).toMatch(/existing parent step/i);
  });

  it('preserves node and edge ids while editing step text', () => {
    const initial = parseFlowchartSteps('Plan -> Review');
    const updated = updateFlowchartFromText('Plan -> Draft -> Review', initial);

    expect(updated?.nodes.map((node) => node.id)).toEqual(['step-1', 'step-2', 'step-3']);
    expect(updated?.nodes.map((node) => node.label)).toEqual(['Plan', 'Draft', 'Review']);
    expect(updated?.edges).toHaveLength(2);
    expect(validateFlowchart(updated)).toBeNull();
  });

  it('parses bracket groups as same-level sub-steps under the previous step', () => {
    const flowchart = parseFlowchartSteps('Plan -> [Research, Design] -> Review');

    expect(flowchart?.nodes.map((node) => node.label)).toEqual([
      'Plan',
      'Research',
      'Design',
      'Review',
    ]);
    expect(flowchart?.nodes.map((node) => node.parentId)).toEqual([
      undefined,
      'step-1',
      'step-1',
      undefined,
    ]);
    expect(flowchart?.edges).toEqual([
      { id: 'edge-1', from: 'step-1', to: 'step-2' },
      { id: 'edge-2', from: 'step-1', to: 'step-3' },
      { id: 'edge-3', from: 'step-2', to: 'step-4' },
      { id: 'edge-4', from: 'step-3', to: 'step-4' },
    ]);
    expect(flowchartToText(flowchart)).toBe('Plan -> [Research, Design] -> Review');
    expect(flowchartLevelCount(flowchart)).toBe(2);
    expect(flowchartBranchCount(flowchart)).toBe(1);
  });

  it('supports more than two sibling sub-steps at the top level', () => {
    const flowchart = parseFlowchartSteps('[Draft, Review, Ship]');

    expect(flowchart?.nodes.map((node) => node.label)).toEqual(['Draft', 'Review', 'Ship']);
    expect(flowchart?.nodes.every((node) => !node.parentId)).toBe(true);
    expect(flowchart?.edges).toHaveLength(0);
    expect(flowchartToText(flowchart)).toBe('[Draft, Review, Ship]');
  });

  it('round-trips nested bracket groups', () => {
    const text = 'Plan -> [Draft -> [Write, Edit], Review]';
    const flowchart = parseFlowchartSteps(text);

    expect(flowchart?.nodes.map((node) => node.label)).toEqual([
      'Plan',
      'Draft',
      'Write',
      'Edit',
      'Review',
    ]);
    expect(flowchart?.nodes.map((node) => node.parentId)).toEqual([
      undefined,
      'step-1',
      'step-2',
      'step-2',
      'step-1',
    ]);
    expect(flowchartToText(flowchart)).toBe(text);
    expect(flowchartLevelCount(flowchart)).toBe(3);
  });

  it('preserves hierarchy ids while adding another sibling', () => {
    const initial = parseFlowchartSteps('Plan -> [Research, Design]');
    const updated = updateFlowchartFromText('Plan -> [Research, Design, Test]', initial);

    expect(updated?.nodes.map((node) => node.id)).toEqual(['step-1', 'step-2', 'step-3', 'step-4']);
    expect(updated?.nodes[3]?.parentId).toBe('step-1');
    expect(validateFlowchart(updated)).toBeNull();
  });

  it('auto-layouts canvas positions without losing the hierarchy', () => {
    const input = parseFlowchartSteps('Plan -> [Research, Design, Test]');
    const laidOut = autoLayoutFlowchart(input);

    expect(laidOut?.nodes.every((node) => typeof node.x === 'number' && typeof node.y === 'number')).toBe(true);
    expect(laidOut?.nodes[0]?.y).toBe(16);
    expect(laidOut?.nodes.slice(1).every((node) => node.y === 110)).toBe(true);
    expect(laidOut?.nodes.slice(1).map((node) => node.parentId)).toEqual([
      'step-1',
      'step-1',
      'step-1',
    ]);
  });

  it('blocks connections that would create a loop', () => {
    const flowchart = parseFlowchartSteps('Plan -> Build -> Review');

    expect(wouldCreateFlowchartCycle(flowchart, 'step-3', 'step-1')).toBe(true);
    expect(wouldCreateFlowchartCycle(flowchart, 'step-1', 'step-3')).toBe(false);

    const looped = {
      nodes: flowchart?.nodes ?? [],
      edges: [...(flowchart?.edges ?? []), { id: 'edge-loop', from: 'step-3', to: 'step-1' }],
    };
    expect(validateFlowchart(looped)).toMatch(/loop/i);
  });
});
