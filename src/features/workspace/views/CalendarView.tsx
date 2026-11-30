import React, { useEffect, useMemo, useState } from 'react';
import {
  addDays,
  addMonths,
  compareEvents,
  formatLongDate,
  formatMonthLabel,
  formatWeekRange,
  getMonthGrid,
  getWeekDays,
  isSameMonth,
  weekdayLabel,
  type CalendarEvent,
} from '../../../data/calendar';
import type { SampleTask } from '../../../data/sampleTasks';
import { Button, Input } from '../../../components/ui';
import {
  CalendarDays,
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  Link2,
  Plus,
  Trash2,
  X,
} from 'lucide-react';

type CalendarItem =
  | { kind: 'task'; date: string; time?: string; task: SampleTask }
  | { kind: 'event'; date: string; time?: string; event: CalendarEvent };

export interface CalendarViewProps {
  tasks: SampleTask[];
  events: CalendarEvent[];
  onCreateEvent: (event: CalendarEvent) => void;
  onDeleteEvent: (eventId: string) => void;
  onCreateTask: (task: SampleTask) => void;
  onTaskClick: (task: SampleTask) => void;
  referenceDate: string;
  mode: 'demo' | 'live';
}

const EventDialog: React.FC<{
  event: CalendarEvent;
  onClose: () => void;
  onImport: (event: CalendarEvent) => void;
  onDelete: (eventId: string) => void;
}> = ({ event, onClose, onImport, onDelete }) => (
  <div
    role="dialog"
    aria-modal="true"
    aria-label={`Calendar event: ${event.title}`}
    className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-[3px]"
    onClick={onClose}
  >
    <div
      className="vdb-cal-dialog w-full max-w-md relative"
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        aria-label="Close calendar event"
        onClick={onClose}
        className="vdb-cal-dialog-close"
      >
        <X className="w-4 h-4" />
      </button>

      <div className="flex flex-wrap items-center gap-2 mb-3">
        <span className="vdb-cal-badge vdb-cal-badge-event">
          <CalendarDays className="w-3 h-3" /> Planning calendar
        </span>
        {event.linkedTaskId && (
          <span className="vdb-cal-badge vdb-cal-badge-linked">
            <Link2 className="w-3 h-3" /> Linked task
          </span>
        )}
      </div>

      <h3 className="vdb-cal-dialog-title pr-6">{event.title}</h3>
      <p className="vdb-cal-dialog-date mt-1">
        {formatLongDate(event.date)}
        {event.time ? ` · ${event.time}${event.endTime ? `-${event.endTime}` : ''}` : ''}
      </p>
      {event.description && (
        <p className="vdb-cal-dialog-copy mt-3">{event.description}</p>
      )}

      <div className="vdb-cal-dialog-actions mt-5 pt-4 flex flex-wrap gap-2 justify-end">
        <Button variant="secondary" size="sm" onClick={() => onDelete(event.id)}>
          <Trash2 className="w-3.5 h-3.5 mr-1.5" /> Remove event
        </Button>
        <Button variant="primary" size="sm" onClick={() => onImport(event)}>
          <Plus className="w-3.5 h-3.5 mr-1.5" /> Add as task
        </Button>
      </div>
    </div>
  </div>
);

export const CalendarView: React.FC<CalendarViewProps> = ({
  tasks,
  events,
  onCreateEvent,
  onDeleteEvent,
  onCreateTask,
  onTaskClick,
  referenceDate,
  mode,
}) => {
  const [period, setPeriod] = useState<'week' | 'month'>('week');
  const [cursor, setCursor] = useState(referenceDate);
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(null);
  const [draft, setDraft] = useState({
    title: '',
    date: referenceDate,
    time: '09:00',
    description: '',
  });

  useEffect(() => {
    setCursor(referenceDate);
    setDraft((prev) => ({ ...prev, date: referenceDate }));
  }, [referenceDate]);

  const days = useMemo(
    () => (period === 'week' ? getWeekDays(cursor) : getMonthGrid(cursor)),
    [period, cursor]
  );

  const visibleEvents = useMemo(
    () => [...events].sort(compareEvents),
    [events]
  );

  const shownTasks = useMemo(() => {
    const displayed = new Set(days);
    return tasks.filter((task) => !task.isArchived && displayed.has(task.dueDate)).length;
  }, [days, tasks]);

  const shownEvents = useMemo(() => {
    const displayed = new Set(days);
    return visibleEvents.filter((event) => displayed.has(event.date)).length;
  }, [days, visibleEvents]);

  const itemsForDay = (date: string): CalendarItem[] => {
    const taskItems: CalendarItem[] = tasks
      .filter((task) => !task.isArchived && task.dueDate === date)
      .map((task) => ({
        kind: 'task',
        date,
        time: task.dueTime,
        task,
      }));
    const eventItems: CalendarItem[] = visibleEvents
      .filter((event) => event.date === date)
      .map((event) => ({ kind: 'event', date, time: event.time, event }));

    return [...taskItems, ...eventItems].sort((a, b) =>
      (a.time ?? '23:59').localeCompare(b.time ?? '23:59')
    );
  };

  const step = (direction: number) => {
    setCursor((prev) =>
      period === 'week'
        ? addDays(prev, direction * 7)
        : addMonths(prev, direction)
    );
  };

  const periodLabel =
    period === 'week'
      ? formatWeekRange(cursor)
      : formatMonthLabel(cursor);

  const addTaskToCalendar = (task: SampleTask) => {
    onCreateEvent({
      id: `event-from-task-${task.id}-${Date.now()}`,
      title: task.title,
      date: task.dueDate,
      time: task.dueTime,
      description: task.description,
      source: 'calendar',
      linkedTaskId: task.id,
    });
  };

  const importEventAsTask = (event: CalendarEvent) => {
    onCreateTask({
      id: `task-from-event-${Date.now()}`,
      title: event.title,
      description: event.description,
      dueDate: event.date,
      dueTime: event.time,
      state: 'active',
      category: 'work',
      createdAt: new Date().toISOString(),
      checkpoints: [
        {
          id: `cp-${Date.now()}`,
          timestamp: new Date().toISOString(),
          note: 'Imported from calendar.',
        },
      ],
    });
    setSelectedEvent(null);
  };

  const submitEvent = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.title.trim()) return;
    onCreateEvent({
      id: `event-${Date.now()}`,
      title: draft.title.trim(),
      date: draft.date || referenceDate,
      time: draft.time || undefined,
      description: draft.description.trim() || undefined,
      source: 'calendar',
    });
    setDraft({ title: '', date: draft.date, time: '09:00', description: '' });
    setIsAddOpen(false);
  };

  const renderItem = (item: CalendarItem, compact = false) => {
    const isTask = item.kind === 'task';
    const title = isTask ? item.task.title : item.event.title;
    return (
      <div
        key={`${item.kind}-${isTask ? item.task.id : item.event.id}`}
        className={`vdb-cal-item ${
          isTask ? 'vdb-cal-item-task' : 'vdb-cal-item-event'
        }${compact ? ' vdb-cal-item-compact' : ''}`}
      >
        <button
          type="button"
          onClick={() =>
            isTask
              ? onTaskClick(item.task)
              : setSelectedEvent((item as { kind: 'event'; event: CalendarEvent }).event)
          }
          aria-label={`${isTask ? 'Task' : 'Calendar event'}: ${title}`}
          className="vdb-cal-item-main"
        >
          <span className="vdb-cal-item-time">{item.time ?? 'All day'}</span>
          <span className="vdb-cal-item-title">{title}</span>
          {!compact && (
            <span className="vdb-cal-item-type">
              {isTask ? 'ViDo task' : 'Calendar event'}
            </span>
          )}
        </button>
        {isTask && (
          <button
            type="button"
            onClick={() => addTaskToCalendar(item.task)}
            aria-label={`Add ${title} to calendar`}
            title="Add to calendar"
            className="vdb-cal-item-add"
          >
            <CalendarPlus className="w-3 h-3" />
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="vdb-calendar p-6 sm:p-8 max-w-[1400px] mx-auto space-y-5">
      <header className="vdb-cal-header">
        <div className="vdb-cal-heading">
          <span className="vdb-cal-eyebrow">
            <CalendarDays className="w-3 h-3" /> Planning / Calendar
          </span>
          <h2>Planning Calendar</h2>
          <p>
            A calm place for every task and commitment. Weekly and monthly
            views, gently arranged.
          </p>
        </div>

        <div className="vdb-cal-toolbar">
          <div
            role="group"
            aria-label="Calendar period"
            className="vdb-cal-segment"
          >
            {(['week', 'month'] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={period === option}
                onClick={() => setPeriod(option)}
                className={`capitalize ${period === option ? 'bg-[var(--accent)] text-[var(--on-accent)]' : ''}`}
              >
                {option}
              </button>
            ))}
          </div>

          <div className="vdb-cal-nav">
            <button
              type="button"
              aria-label={`Previous ${period}`}
              onClick={() => step(-1)}
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button type="button" onClick={() => setCursor(referenceDate)}>
              Today
            </button>
            <button
              type="button"
              aria-label={`Next ${period}`}
              onClick={() => step(1)}
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <span className="vdb-cal-period">{periodLabel}</span>
        </div>
      </header>

      <section className="vdb-cal-overview">
        <div className="vdb-cal-overview-copy">
          <div className="vdb-cal-overview-title">
            <CalendarPlus className="w-4 h-4 shrink-0" />
            <p>Planning calendar</p>
          </div>
          <p className="vdb-cal-overview-note">
            {mode === 'live'
              ? 'Events are saved per user in Firestore. Add tasks to the calendar or import events as tasks.'
              : 'Demo events are stored in this browser. Add tasks to the calendar or import events as tasks.'}
          </p>
        </div>

        <div className="vdb-cal-counts" aria-label="Visible items">
          <span className="vdb-cal-count">
            <strong>{shownTasks}</strong> tasks
          </span>
          <span className="vdb-cal-count">
            <strong>{shownEvents}</strong> events
          </span>
        </div>

        <Button
          variant="primary"
          size="sm"
          className="vdb-cal-add-btn"
          onClick={() => setIsAddOpen(true)}
        >
          <Plus className="w-3.5 h-3.5 mr-1.5" /> Add event
        </Button>
      </section>

      <div className="vdb-cal-legend">
        <span className="flex items-center gap-1.5">
          <span className="vdb-cal-legend-dot vdb-cal-legend-dot-task" /> ViDo task
        </span>
        <span className="flex items-center gap-1.5">
          <span className="vdb-cal-legend-dot vdb-cal-legend-dot-event" /> Calendar event
        </span>
        <span className="vdb-cal-legend-hint">Cards open their details.</span>
      </div>

      <div className="vdb-cal-grid-wrap">
        {period === 'week' ? (
          <div className="vdb-cal-grid">
            {days.map((day) => {
              const items = itemsForDay(day);
              const isReferenceDay = day === referenceDate;
              return (
                <section
                  key={day}
                  aria-label={formatLongDate(day)}
                  className="vdb-cal-day"
                  data-today={isReferenceDay ? 'true' : undefined}
                >
                  <header className="vdb-cal-day-head">
                    <div className="vdb-cal-day-heading">
                      <span className="vdb-cal-weekday">{weekdayLabel(day)}</span>
                      <strong className="vdb-cal-daynum">
                        {Number(day.slice(-2))}
                      </strong>
                    </div>
                    {isReferenceDay && (
                      <span className="vdb-cal-today">Today</span>
                    )}
                  </header>
                  <div className="vdb-cal-day-items">
                    {items.length === 0 ? (
                      <p className="vdb-cal-empty">Open day</p>
                    ) : (
                      items.map((item) => renderItem(item))
                    )}
                  </div>
                  <footer className="vdb-cal-day-foot">
                    {items.length
                      ? `${items.length} item${items.length === 1 ? '' : 's'}`
                      : 'Nothing planned'}
                  </footer>
                </section>
              );
            })}
          </div>
        ) : (
          <div className="vdb-cal-month">
            {days.map((day) => {
              const items = itemsForDay(day);
              const inMonth = isSameMonth(day, cursor);
              const isReferenceDay = day === referenceDate;
              return (
                <section
                  key={day}
                  aria-label={formatLongDate(day)}
                  className="vdb-cal-cell"
                  data-outside={inMonth ? undefined : 'true'}
                  data-today={isReferenceDay ? 'true' : undefined}
                >
                  <header className="vdb-cal-cell-head">
                    <span
                      className={`vdb-cal-cell-date ${
                        isReferenceDay ? 'is-today' : ''
                      }`}
                    >
                      {Number(day.slice(-2))}
                    </span>
                    <button
                      type="button"
                      aria-label={`Open week of ${formatLongDate(day)}`}
                      onClick={() => {
                        setCursor(day);
                        setPeriod('week');
                      }}
                      className="vdb-cal-week-link"
                    >
                      Week
                    </button>
                  </header>
                  <div className="vdb-cal-cell-items">
                    {items.slice(0, 3).map((item) => renderItem(item, true))}
                    {items.length > 3 && (
                      <p className="vdb-cal-more">
                        +{items.length - 3} more
                      </p>
                    )}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </div>

      {isAddOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Add calendar event"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-[3px]"
          onClick={() => setIsAddOpen(false)}
        >
          <div
            className="vdb-cal-dialog w-full max-w-md relative"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              aria-label="Close add event"
              onClick={() => setIsAddOpen(false)}
              className="vdb-cal-dialog-close"
            >
              <X className="w-4 h-4" />
            </button>
            <h3 className="vdb-cal-dialog-title">Add calendar event</h3>
            <p className="vdb-cal-dialog-date mb-4">
              Saved to your planning calendar.
            </p>
            <form onSubmit={submitEvent} className="space-y-3">
              <Input
                label="Event title *"
                required
                value={draft.title}
                placeholder="e.g., Project kickoff"
                onChange={(e) => setDraft((prev) => ({ ...prev, title: e.target.value }))}
              />
              <div className="grid grid-cols-2 gap-3">
                <Input
                  label="Date"
                  type="date"
                  value={draft.date}
                  onChange={(e) => setDraft((prev) => ({ ...prev, date: e.target.value }))}
                />
                <Input
                  label="Time"
                  type="time"
                  value={draft.time}
                  onChange={(e) => setDraft((prev) => ({ ...prev, time: e.target.value }))}
                />
              </div>
              <Input
                label="Description"
                value={draft.description}
                placeholder="Optional context"
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, description: e.target.value }))
                }
              />
              <div className="flex justify-end gap-2 pt-2">
                <Button
                  variant="secondary"
                  size="sm"
                  type="button"
                  onClick={() => setIsAddOpen(false)}
                >
                  Cancel
                </Button>
                <Button variant="primary" size="sm" type="submit">
                  Save event
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {selectedEvent && (
        <EventDialog
          event={selectedEvent}
          onClose={() => setSelectedEvent(null)}
          onImport={importEventAsTask}
          onDelete={(id) => {
            onDeleteEvent(id);
            setSelectedEvent(null);
          }}
        />
      )}
    </div>
  );
};
