import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  clearAllUserNotifications,
  createUserNotification,
  deleteUserNotification,
  fetchUserNotifications,
  markAllUserNotificationsRead,
  setUserNotificationRead,
} from './notificationStore';

vi.mock('./apiHeaders', () => ({
  getAuthHeaders: vi.fn().mockResolvedValue({
    'Content-Type': 'application/json',
    Authorization: 'Bearer test-token',
  }),
}));

afterEach(() => {
  vi.restoreAllMocks();
});

describe('notificationStore', () => {
  it('fetches notifications and unreadCount for the signed-in user', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          items: [
            {
              id: 'n-1',
              type: 'activity',
              title: 'Created',
              message: 'Morning walk',
              isRead: false,
              createdAt: '2026-12-24T10:00:00Z',
            },
          ],
          unreadCount: 1,
        }),
        { status: 200 },
      ),
    );

    const res = await fetchUserNotifications('user-1', 25);

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/user/notifications?limit=25',
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer test-token' }),
      }),
    );
    expect(res.unreadCount).toBe(1);
    expect(res.items[0].id).toBe('n-1');
  });

  it('creates, toggles read state, marks all read, deletes one, and clears all', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'n-2',
            type: 'activity',
            title: 'Edited',
            message: 'Dentist',
            isRead: false,
            createdAt: '2026-12-24T10:05:00Z',
          }),
          { status: 201 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'n-2',
            type: 'activity',
            title: 'Edited',
            message: 'Dentist',
            isRead: true,
            createdAt: '2026-12-24T10:05:00Z',
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ updated: 2 }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ deleted: 1 }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ deleted: 1 }), { status: 200 }));

    await createUserNotification('user-1', { title: 'Edited', message: 'Dentist' });
    await setUserNotificationRead('user-1', 'n-2', true);
    await markAllUserNotificationsRead('user-1');
    await deleteUserNotification('user-1', 'n-2');
    await clearAllUserNotifications('user-1');

    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/user/notifications');
    expect(fetchMock.mock.calls[1][0]).toBe('/api/user/notifications/n-2/read');
    expect(fetchMock.mock.calls[2][0]).toBe('/api/user/notifications/mark-all-read');
    expect(fetchMock.mock.calls[3][0]).toBe('/api/user/notifications/n-2');
    expect(fetchMock.mock.calls[4][0]).toBe('/api/user/notifications');
  });
});
