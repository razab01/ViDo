import React, { useState } from 'react';
import { GitBranch, Plus, Trash2, Workflow } from 'lucide-react';
import { Badge, Button } from '../../components/ui';
import {
  flowchartBranchCount,
  flowchartLevelCount,
  flowchartToText,
  updateFlowchartFromText,
  validateFlowchart,
  type TaskFlowchart,
} from '../../data/flowchart';
import { FlowchartCanvas } from './FlowchartCanvas';
import { FlowchartPreview } from './FlowchartPreview';

export interface FlowchartEditorProps {
  value: TaskFlowchart | null | undefined;
  onChange: (next: TaskFlowchart | null) => void;
}

/** Compact editor: edit steps as text and see the SVG tree live. */
export const FlowchartEditor: React.FC<FlowchartEditorProps> = ({ value, onChange }) => {
  const text = flowchartToText(value);
  const validationError = text ? validateFlowchart(value) : null;
  const levels = flowchartLevelCount(value);
  const branches = flowchartBranchCount(value);
  const [canvasOpen, setCanvasOpen] = useState(true);

  const handleTextChange = (raw: string) => {
    onChange(updateFlowchartFromText(raw, value));
  };

  const addStep = () => {
    if (!value?.nodes?.length) {
      onChange(updateFlowchartFromText('Plan -> Review', null));
      return;
    }
    onChange(updateFlowchartFromText(`${text} -> New step`, value));
  };

  const addSubStep = () => {
    if (!value?.nodes?.length) {
      onChange(updateFlowchartFromText('Plan -> [Research, Design]', null));
      return;
    }

    let nextText = text;
    const lastOpen = nextText.lastIndexOf('[');
    const lastClose = nextText.lastIndexOf(']');

    if (lastOpen >= 0 && lastClose > lastOpen) {
      nextText = `${nextText.slice(0, lastClose)}, New sub-step${nextText.slice(lastClose)}`;
    } else if (nextText.includes('->')) {
      const arrow = nextText.lastIndexOf('->');
      const tail = nextText.slice(arrow + 2).trim();
      nextText = `${nextText.slice(0, arrow).trimEnd()} -> [${tail}, New sub-step]`;
    } else {
      nextText = `[${nextText}, New sub-step]`;
    }

    onChange(updateFlowchartFromText(nextText, value));
  };

  return (
    <section className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3.5 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-[var(--ink)]">Flowchart (optional)</p>
          <p className="text-[11px] text-[var(--muted)] mt-0.5">
            Use -&gt; for steps and [A, B] for sibling sub-steps under the previous step.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            variant={canvasOpen ? 'primary' : 'secondary'}
            size="sm"
            onClick={() => setCanvasOpen((open) => !open)}
          >
            <Workflow className="w-3.5 h-3.5" /> {canvasOpen ? 'Hide canvas' : 'Visual editor'}
          </Button>
          {levels > 1 ? (
            <Badge size="sm" variant="neutral">
              {levels} levels
            </Badge>
          ) : null}
          {branches > 0 ? (
            <Badge size="sm" variant="accent">
              {branches} branch{branches === 1 ? '' : 'es'}
            </Badge>
          ) : null}
          {value?.nodes?.length ? (
            <Badge size="sm" variant="neutral">
              {value.nodes.length} steps
            </Badge>
          ) : null}
        </div>
      </div>

      <textarea
        rows={3}
        aria-label="Flowchart steps"
        value={text}
        onChange={(event) => handleTextChange(event.target.value)}
        placeholder="Plan -> [Research, Design] -> Review"
        className="w-full px-3.5 py-2 text-sm bg-[var(--surface)] text-[var(--ink)] placeholder-[var(--faint)] border border-[var(--line)] rounded-lg focus-visible:outline-2 focus-visible:outline-[var(--accent)] focus-visible:outline-offset-1 resize-none"
      />

      {validationError && <p className="text-[11px] text-[var(--red)]">{validationError}</p>}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={addStep}>
            <Plus className="w-3.5 h-3.5" /> Add step
          </Button>
          <Button type="button" variant="secondary" size="sm" onClick={addSubStep}>
            <GitBranch className="w-3.5 h-3.5" /> Add sub-step
          </Button>
          {value?.nodes?.length ? (
            <Button type="button" variant="ghost" size="sm" onClick={() => onChange(null)}>
              <Trash2 className="w-3.5 h-3.5" /> Clear
            </Button>
          ) : null}
        </div>
        <span className="text-[10px] text-[var(--faint)]">
          Example: Plan -&gt; [Research, Design] -&gt; Review
        </span>
      </div>

      {value?.nodes?.length ? <FlowchartPreview flowchart={value} /> : null}

      {canvasOpen ? <FlowchartCanvas value={value} onChange={onChange} /> : null}
    </section>
  );
};

export default FlowchartEditor;
