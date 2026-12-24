import { getAuthHeaders } from './apiHeaders';

export type ServerNotificationType = 'activity' | 'reminder' | 'system';

export interface ServerNotification {
  id: string;
  type: ServerNotificationType;
  title: string;
  message: string;
  taskId?: string;
  isRead: boolean;
  createdAt: string;
}

export interface NotificationListResponse {
  items: ServerNotification[];
  unreadCount: number;
}

export async function fetchUserNotifications(
  uid: string,
  limit = 50,
): Promise<NotificationListResponse> {
  const headers = await getAuthHeaders(uid);
  const res = await fetch(`/api/user/notifications?limit=${limit}`, { headers });
  if (!res.ok) {
    throw new Error(`Failed to load notifications (${res.status})`);
  }
  const data = (await res.json()) as Partial<NotificationListResponse>;
  return {
    items: Array.isArray(data.items) ? data.items : [],
    unreadCount: typeof data.unreadCount === 'number' ? data.unreadCount : 0,
  };
}

export async function createUserNotification(
  uid: string,
  input: {
    type?: ServerNotificationType;
    title: string;
    message: string;
    taskId?: string;
  },
): Promise<ServerNotification> {
  const headers = await getAuthHeaders(uid);
  const res = await fetch('/api/user/notifications', {
    method: 'POST',
    headers,
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    throw new Error(`Failed to save notification (${res.status})`);
  }
  return (await res.json()) as ServerNotification;
}

export async function setUserNotificationRead(
  uid: string,
  notificationId: string,
  isRead: boolean,
): Promise<ServerNotification> {
  const headers = await getAuthHeaders(uid);
  const res = await fetch(`/api/user/notifications/${encodeURIComponent(notificationId)}/read`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ isRead }),
  });
  if (!res.ok) {
    throw new Error(`Failed to update notification (${res.status})`);
  }
  return (await res.json()) as ServerNotification;
}

export async function markAllUserNotificationsRead(uid: string): Promise<{ updated: number }> {
  const headers = await getAuthHeaders(uid);
  const res = await fetch('/api/user/notifications/mark-all-read', {
    method: 'POST',
    headers,
  });
  if (!res.ok) {
    throw new Error(`Failed to mark all notifications read (${res.status})`);
  }
  return (await res.json()) as { updated: number };
}

export async function deleteUserNotification(uid: string, notificationId: string): Promise<{ deleted: number }> {
  const headers = await getAuthHeaders(uid);
  const res = await fetch(`/api/user/notifications/${encodeURIComponent(notificationId)}`, {
    method: 'DELETE',
    headers,
  });
  if (!res.ok) {
    throw new Error(`Failed to delete notification (${res.status})`);
  }
  return (await res.json()) as { deleted: number };
}

export async function clearAllUserNotifications(uid: string): Promise<{ deleted: number }> {
  const headers = await getAuthHeaders(uid);
  const res = await fetch('/api/user/notifications', {
    method: 'DELETE',
    headers,
  });
  if (!res.ok) {
    throw new Error(`Failed to clear notifications (${res.status})`);
  }
  return (await res.json()) as { deleted: number };
}

/**
 * Subscribe to live server updates via ViDo's SSE stream, scoped strictly to `uid`.
 * Falls back cleanly if EventSource isn't available in the current environment.
 */
export function subscribeNotificationUpdates(uid: string, onUpdate: () => void): () => void {
  if (typeof EventSource === 'undefined') {
    return () => {};
  }
  let source: EventSource | null = null;
  try {
    source = new EventSource('/api/events/stream');
    source.onmessage = (event: MessageEvent<string>) => {
      try {
        const parsed = JSON.parse(event.data) as { type?: string; payload?: { userId?: string } };
        if (parsed.type === 'notifications.updated' && parsed.payload?.userId === uid) {
          onUpdate();
        }
      } catch {
        // Ignore malformed event payloads.
      }
    };
  } catch {
    return () => {};
  }

  return () => {
    source?.close();
  };
}
