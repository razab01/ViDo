import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { FlowchartEditor } from './FlowchartEditor';
import { parseFlowchartSteps } from '../../data/flowchart';

describe('FlowchartEditor', () => {
  it('emits a parsed flowchart as steps are typed', () => {
    const onChange = vi.fn();
    render(<FlowchartEditor value={null} onChange={onChange} />);

    fireEvent.change(screen.getByLabelText(/flowchart steps/i), {
      target: { value: 'Plan -> Build -> Review' },
    });

    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        nodes: [
          expect.objectContaining({ label: 'Plan' }),
          expect.objectContaining({ label: 'Build' }),
          expect.objectContaining({ label: 'Review' }),
        ],
        edges: expect.arrayContaining([expect.any(Object)]),
      })
    );
  });

  it('renders an SVG preview and can append a step', () => {
    const onChange = vi.fn();
    const value = parseFlowchartSteps('Plan -> Build');
    render(<FlowchartEditor value={value} onChange={onChange} />);

    expect(screen.getByRole('img', { name: /flowchart preview/i })).toBeInTheDocument();
    expect(screen.getByText('2 steps')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /add step/i }));
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        nodes: [
          expect.objectContaining({ label: 'Plan' }),
          expect.objectContaining({ label: 'Build' }),
          expect.objectContaining({ label: 'New step' }),
        ],
      })
    );
  });

  it('exposes an interactive canvas that can add nodes', () => {
    const onChange = vi.fn();
    render(<FlowchartEditor value={null} onChange={onChange} />);

    expect(screen.getByRole('img', { name: /interactive flowchart canvas/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^step$/i }));
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        nodes: [
          expect.objectContaining({
            label: 'New step',
            kind: 'step',
            x: expect.any(Number),
            y: expect.any(Number),
          }),
        ],
      })
    );
  });

  it('adds a same-level sub-step through the flowchart editor', () => {
    const onChange = vi.fn();
    const value = parseFlowchartSteps('Plan -> Build');
    render(<FlowchartEditor value={value} onChange={onChange} />);

    fireEvent.click(screen.getByRole('button', { name: /add sub-step/i }));

    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        nodes: [
          expect.objectContaining({ label: 'Plan' }),
          expect.objectContaining({ label: 'Build', parentId: 'step-1' }),
          expect.objectContaining({ label: 'New sub-step', parentId: 'step-1' }),
        ],
      })
    );
  });
});
