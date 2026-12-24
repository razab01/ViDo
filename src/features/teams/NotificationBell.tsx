import React, { useState, useRef, useEffect, useMemo } from 'react';
import { Bell, Check, CheckCheck, Clock, Trash2, Users, X } from 'lucide-react';
import { TeamInvitation } from './types';
import type { SampleTask } from '../../data/sampleTasks';

export interface NotificationActivityEntry {
  id?: string;
  title: string;
  action: string;
  at: string;
  isRead?: boolean;
}

interface ReadNotificationState {
  dismissedActivity: string[];
  dismissedReminders: string[];
  readInvitations: string[];
}

const EMPTY_READ_STATE: ReadNotificationState = {
  dismissedActivity: [],
  dismissedReminders: [],
  readInvitations: [],
};

function getActivityKey(entry: NotificationActivityEntry): string {
  return entry.id ? `id:${entry.id}` : `${entry.at}:${entry.action}:${entry.title}`;
}

function getReminderKey(task: SampleTask, label: string): string {
  return `${task.id}:${label}:${task.dueDate}:${task.dueTime ?? ''}`;
}

function formatRelativeTime(iso: string): string {
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return iso;
  const diffSec = Math.floor((Date.now() - ts) / 1000);
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Date(iso).toLocaleDateString();
}

function loadReadState(storageKey?: string): ReadNotificationState {
  if (!storageKey) return EMPTY_READ_STATE;
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey) || 'null');
    if (!raw || typeof raw !== 'object') return EMPTY_READ_STATE;
    return {
      dismissedActivity: Array.isArray(raw.dismissedActivity)
        ? raw.dismissedActivity.filter((k: unknown): k is string => typeof k === 'string')
        : [],
      dismissedReminders: Array.isArray(raw.dismissedReminders)
        ? raw.dismissedReminders.filter((k: unknown): k is string => typeof k === 'string')
        : [],
      readInvitations: Array.isArray(raw.readInvitations)
        ? raw.readInvitations.filter((k: unknown): k is string => typeof k === 'string')
        : [],
    };
  } catch {
    return EMPTY_READ_STATE;
  }
}

export interface NotificationBellProps {
  activity?: NotificationActivityEntry[];
  reminders?: { task: SampleTask; label: string }[];
  onOpenReminder?: (task: SampleTask) => void;
  onClearActivity?: () => void;
  onDeleteActivity?: (id: string) => void;
  onToggleActivityRead?: (id: string, isRead: boolean) => void;
  onMarkAllServerRead?: () => void;
  storageKey?: string;
  invitations: TeamInvitation[];
  onRespond: (invitationId: string, accept: boolean) => Promise<void>;
  isLoading?: boolean;
}

export const NotificationBell: React.FC<NotificationBellProps> = ({
  activity = [],
  reminders = [],
  onOpenReminder,
  onClearActivity,
  onDeleteActivity,
  onToggleActivityRead,
  onMarkAllServerRead,
  storageKey,
  invitations,
  onRespond,
  isLoading = false,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'all' | 'unread'>('all');
  const [respondingId, setRespondingId] = useState<string | null>(null);
  const [readStates, setReadStates] = useState<Record<string, ReadNotificationState>>({});
  const menuRef = useRef<HTMLDivElement>(null);

  const stateKey = storageKey ?? '__memory__';
  const readState = readStates[stateKey] ?? loadReadState(storageKey);

  const updateReadState = (updater: (current: ReadNotificationState) => ReadNotificationState) => {
    setReadStates((prev) => {
      const current = prev[stateKey] ?? loadReadState(storageKey);
      const next = updater(current);
      if (storageKey) {
        try {
          localStorage.setItem(storageKey, JSON.stringify(next));
        } catch {
          // Keep in-memory state if storage is unavailable.
        }
      }
      return { ...prev, [stateKey]: next };
    });
  };

  const dismissedActivitySet = useMemo(() => new Set(readState.dismissedActivity), [readState.dismissedActivity]);
  const dismissedReminderSet = useMemo(() => new Set(readState.dismissedReminders), [readState.dismissedReminders]);
  const readInvitationSet = useMemo(() => new Set(readState.readInvitations), [readState.readInvitations]);

  const visibleActivity = useMemo(
    () => activity.filter((entry) => !dismissedActivitySet.has(getActivityKey(entry))),
    [activity, dismissedActivitySet],
  );
  const visibleReminders = useMemo(
    () => reminders.filter(({ task, label }) => !dismissedReminderSet.has(getReminderKey(task, label))),
    [reminders, dismissedReminderSet],
  );

  const unreadActivityCount = useMemo(
    () => visibleActivity.filter((entry) => !entry.isRead).length,
    [visibleActivity],
  );
  const unreadInvitationCount = useMemo(
    () => invitations.filter((inv) => !readInvitationSet.has(inv.id)).length,
    [invitations, readInvitationSet],
  );

  const total = unreadInvitationCount + visibleReminders.length + unreadActivityCount;
  const pendingCount = invitations.length;
  const hasAnyItem = visibleActivity.length > 0 || visibleReminders.length > 0 || invitations.length > 0;
  const canMarkAllRead = total > 0;

  const displayedActivity = useMemo(
    () => (activeTab === 'unread' ? visibleActivity.filter((entry) => !entry.isRead) : visibleActivity),
    [activeTab, visibleActivity],
  );
  const displayedInvitations = useMemo(
    () => (activeTab === 'unread' ? invitations.filter((inv) => !readInvitationSet.has(inv.id)) : invitations),
    [activeTab, invitations, readInvitationSet],
  );

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };

    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('keydown', handleKeyDown);
    }

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  const handleAction = async (invitationId: string, accept: boolean) => {
    try {
      setRespondingId(invitationId);
      await onRespond(invitationId, accept);
    } finally {
      setRespondingId(null);
    }
  };

  const handleDeleteOneActivity = (entry: NotificationActivityEntry) => {
    if (entry.id && onDeleteActivity) {
      onDeleteActivity(entry.id);
      return;
    }
    const key = getActivityKey(entry);
    updateReadState((current) => ({
      ...current,
      dismissedActivity: current.dismissedActivity.includes(key)
        ? current.dismissedActivity
        : [...current.dismissedActivity, key],
    }));
  };

  const handleClearActivity = () => {
    if (visibleActivity.length > 0 && !onClearActivity) {
      const nextKeys = visibleActivity.map(getActivityKey);
      updateReadState((current) => ({
        ...current,
        dismissedActivity: Array.from(new Set([...current.dismissedActivity, ...nextKeys])),
      }));
    } else if (visibleActivity.length > 0) {
      const nextKeys = visibleActivity.filter((e) => !e.id).map(getActivityKey);
      if (nextKeys.length > 0) {
        updateReadState((current) => ({
          ...current,
          dismissedActivity: Array.from(new Set([...current.dismissedActivity, ...nextKeys])),
        }));
      }
    }
    onClearActivity?.();
  };

  const handleDismissReminder = (task: SampleTask, label: string) => {
    const key = getReminderKey(task, label);
    updateReadState((current) => ({
      ...current,
      dismissedReminders: current.dismissedReminders.includes(key)
        ? current.dismissedReminders
        : [...current.dismissedReminders, key],
    }));
  };

  const handleMarkAllRead = () => {
    const localActivityKeys = visibleActivity.filter((entry) => !entry.id || !onMarkAllServerRead).map(getActivityKey);
    const reminderKeys = visibleReminders.map(({ task, label }) => getReminderKey(task, label));
    const invitationIds = invitations.map((inv) => inv.id);

    updateReadState((current) => ({
      dismissedActivity: Array.from(new Set([...current.dismissedActivity, ...localActivityKeys])),
      dismissedReminders: Array.from(new Set([...current.dismissedReminders, ...reminderKeys])),
      readInvitations: Array.from(new Set([...current.readInvitations, ...invitationIds])),
    }));

    if (onMarkAllServerRead) {
      onMarkAllServerRead();
    } else {
      onClearActivity?.();
    }
  };

  const handleClearAll = () => {
    const activityKeys = visibleActivity.filter((entry) => !entry.id || !onClearActivity).map(getActivityKey);
    const reminderKeys = visibleReminders.map(({ task, label }) => getReminderKey(task, label));
    updateReadState((current) => ({
      ...current,
      dismissedActivity: Array.from(new Set([...current.dismissedActivity, ...activityKeys])),
      dismissedReminders: Array.from(new Set([...current.dismissedReminders, ...reminderKeys])),
    }));
    onClearActivity?.();
  };

  const isAllEmpty = displayedActivity.length === 0 && visibleReminders.length === 0 && displayedInvitations.length === 0;

  return (
    <div className="relative" ref={menuRef}>
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className="relative p-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--canvas)] focus-visible:outline-2 focus-visible:outline-[var(--accent)] transition-colors cursor-pointer"
        aria-label={`Notifications: ${pendingCount} pending invitations${visibleActivity.length ? ', ' + visibleActivity.length + ' task updates' : ''}${visibleReminders.length ? ', ' + visibleReminders.length + ' task reminders' : ''}`}
        aria-expanded={isOpen}
      >
        <Bell className="w-4 h-4" />
        {total > 0 && (
          <span
            data-testid="notification-badge"
            className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 bg-[var(--accent)] text-white text-[10px] font-bold tabular-nums rounded-full flex items-center justify-center shadow-xs"
          >
            {total}
          </span>
        )}
      </button>

      {isOpen && (
        <div
          data-testid="notification-dropdown"
          className="absolute right-0 mt-2 w-[min(23rem,calc(100vw-1.5rem))] sm:w-[25rem] rounded-2xl border border-[var(--line)] bg-[var(--surface)] shadow-xl z-50 overflow-hidden text-sm"
        >
          {/* Header */}
          <div className="px-4 py-3 border-b border-[var(--line)] flex items-center justify-between gap-2 bg-[var(--canvas)]/80">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-[var(--ink)]">Notifications</span>
              {total > 0 && (
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] tabular-nums">
                  {total} new
                </span>
              )}
            </div>
            <div className="flex items-center gap-2.5">
              {canMarkAllRead && (
                <button
                  type="button"
                  onClick={handleMarkAllRead}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent)] hover:underline cursor-pointer"
                >
                  <CheckCheck className="w-3.5 h-3.5" />
                  <span>Mark all read</span>
                </button>
              )}
              {(visibleActivity.length > 0 || visibleReminders.length > 0) && (
                <button
                  type="button"
                  onClick={handleClearAll}
                  title="Clear notifications (keeps pending team invitations)"
                  className="text-xs font-medium text-[var(--muted)] hover:text-[var(--red)] cursor-pointer"
                >
                  Clear all
                </button>
              )}
            </div>
          </div>

          {/* Filter tabs */}
          {hasAnyItem && (
            <div className="px-4 py-2 border-b border-[var(--line)] flex items-center gap-1.5 bg-[var(--surface)]">
              <button
                type="button"
                onClick={() => setActiveTab('all')}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  activeTab === 'all'
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-[var(--muted)] hover:text-[var(--ink)]'
                }`}
              >
                All
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('unread')}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  activeTab === 'unread'
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-[var(--muted)] hover:text-[var(--ink)]'
                }`}
              >
                Unread{total > 0 ? ` (${total})` : ''}
              </button>
            </div>
          )}

          <div className="max-h-[26rem] overflow-y-auto divide-y divide-[var(--line)]">
            {/* Task Activity */}
            {displayedActivity.length > 0 && (
              <section aria-label="Task activity">
                <div className="px-4 py-2 flex items-center justify-between bg-[var(--canvas)]/40">
                  <h3 className="text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--muted)]">
                    Task activity
                  </h3>
                  <button
                    type="button"
                    onClick={handleClearActivity}
                    className="text-xs font-medium text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer"
                  >
                    Clear
                  </button>
                </div>
                <div className="divide-y divide-[var(--line)]/60">
                  {displayedActivity.map((entry, index) => (
                    <div
                      key={getActivityKey(entry) + index}
                      className={`px-4 py-2.5 flex items-start justify-between gap-2.5 hover:bg-[var(--canvas)]/50 transition-colors ${
                        entry.isRead ? 'opacity-70' : ''
                      }`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <span
                          className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${
                            entry.isRead ? 'bg-transparent border border-[var(--line-strong)]' : 'bg-[var(--accent)]'
                          }`}
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <span className="block text-[13px] font-medium text-[var(--ink)] break-words">
                            {entry.action} · {entry.title}
                          </span>
                          <time
                            className="text-[11px] text-[var(--muted)]"
                            dateTime={entry.at}
                            title={new Date(entry.at).toLocaleString()}
                          >
                            {formatRelativeTime(entry.at)}
                          </time>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {entry.id && onToggleActivityRead && (
                          <button
                            type="button"
                            onClick={() => onToggleActivityRead(entry.id!, !entry.isRead)}
                            aria-label={entry.isRead ? 'Mark as unread' : 'Mark as read'}
                            title={entry.isRead ? 'Mark as unread' : 'Mark as read'}
                            className="p-1 rounded-md text-[var(--faint)] hover:text-[var(--accent)] hover:bg-[var(--surface)] cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleDeleteOneActivity(entry)}
                          aria-label="Remove notification"
                          title="Remove this notification"
                          className="p-1 rounded-md text-[var(--faint)] hover:text-[var(--red)] hover:bg-[var(--surface)] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Task Reminders */}
            {visibleReminders.length > 0 && (
              <section aria-label="Task reminders">
                <div className="px-4 py-2 bg-[var(--canvas)]/40">
                  <h3 className="text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--muted)] flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-[var(--accent)]" />
                    <span>Task reminders</span>
                  </h3>
                </div>
                <div className="divide-y divide-[var(--line)]/60">
                  {visibleReminders.map(({ task, label }) => (
                    <div
                      key={getReminderKey(task, label)}
                      className="flex items-start justify-between gap-2 px-4 py-2.5 hover:bg-[var(--canvas)]/50 transition-colors"
                    >
                      <button
                        type="button"
                        className="flex-1 min-w-0 text-left cursor-pointer"
                        onClick={() => {
                          setIsOpen(false);
                          onOpenReminder?.(task);
                        }}
                      >
                        <span className="block text-[13px] font-medium text-[var(--ink)]">{task.title}</span>
                        <span className="text-[11px] text-[var(--muted)]">
                          {label} · {task.dueDate}
                          {task.dueTime ? ` ${task.dueTime}` : ''}
                        </span>
                      </button>
                      <button
                        type="button"
                        aria-label="Dismiss reminder"
                        title="Dismiss reminder"
                        onClick={() => handleDismissReminder(task, label)}
                        className="p-1 rounded-md text-[var(--faint)] hover:text-[var(--ink)] hover:bg-[var(--surface)] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Team Invitations */}
            <section aria-label="Team Invitations">
              <div className="px-4 py-2.5 flex items-center justify-between bg-[var(--canvas)]/40">
                <div className="flex items-center gap-2">
                  <Users className="w-3.5 h-3.5 text-[var(--accent)]" />
                  <span className="text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--muted)]">
                    Team Invitations
                  </span>
                </div>
                {pendingCount > 0 && (
                  <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] font-semibold">
                    {pendingCount} pending
                  </span>
                )}
              </div>

              {displayedInvitations.length === 0 ? (
                <div className="p-5 text-center text-[var(--muted)]">
                  <p className="text-sm font-medium text-[var(--ink)]">
                    {isAllEmpty ? "You're all caught up" : 'No pending invitations'}
                  </p>
                  <p className="text-xs text-[var(--faint)] mt-1">
                    {isAllEmpty
                      ? activeTab === 'unread'
                        ? 'No unread notifications right now.'
                        : 'Updates, reminders, and team invites will appear here.'
                      : 'When someone adds you to a team, invitations will appear here.'}
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-[var(--line)]/60">
                  {displayedInvitations.map((inv) => {
                    const isProcessing = respondingId === inv.id;
                    const isRead = readInvitationSet.has(inv.id);
                    return (
                      <div
                        key={inv.id}
                        className={`p-4 hover:bg-[var(--canvas)]/40 transition-colors ${isRead ? 'opacity-80' : ''}`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <div className="flex items-center gap-2">
                              {!isRead && (
                                <span
                                  className="w-2 h-2 rounded-full bg-[var(--accent)] shrink-0"
                                  aria-hidden="true"
                                />
                              )}
                              <h4 className="font-semibold text-[var(--ink)] text-sm">{inv.teamName}</h4>
                            </div>
                            <p className="text-xs text-[var(--muted)] mt-0.5">
                              Invited by <span className="font-medium text-[var(--ink)]">{inv.inviterName}</span> ({inv.inviterEmail})
                            </p>
                          </div>
                        </div>

                        <div className="mt-3 flex items-center justify-end gap-2">
                          <button
                            type="button"
                            disabled={isProcessing || isLoading}
                            onClick={() => handleAction(inv.id, false)}
                            className="px-3 py-1.5 rounded-md border border-[var(--line)] text-xs font-medium text-[var(--muted)] hover:text-[var(--red)] hover:border-[var(--red)]/30 hover:bg-[var(--red-soft)] transition-colors cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                          >
                            <X className="w-3.5 h-3.5" />
                            <span>Reject</span>
                          </button>
                          <button
                            type="button"
                            disabled={isProcessing || isLoading}
                            onClick={() => handleAction(inv.id, true)}
                            className="px-3 py-1.5 rounded-md bg-[var(--accent)] text-white text-xs font-medium hover:opacity-95 shadow-2xs transition-all cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>{isProcessing ? 'Accepting...' : 'Accept'}</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
};
