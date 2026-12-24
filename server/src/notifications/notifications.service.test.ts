import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NotificationsService } from './notifications.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { EventsService } from '../events/events.service';
import type { AuthenticatedUser } from '../auth/firebase-admin.service';

const userA: AuthenticatedUser = { uid: 'user-a', email: 'a@vido.app', name: 'User A' };

function createMockPrisma() {
  return {
    userNotification: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
    },
  };
}

describe('NotificationsService', () => {
  let prisma: ReturnType<typeof createMockPrisma>;
  let broadcast: ReturnType<typeof vi.fn>;
  let service: NotificationsService;

  beforeEach(() => {
    prisma = createMockPrisma();
    broadcast = vi.fn();
    service = new NotificationsService(
      prisma as unknown as PrismaService,
      { broadcast } as unknown as EventsService,
    );
  });

  it('lists notifications scoped to userId with unread count', async () => {
    const now = new Date('2026-12-24T10:00:00Z');
    prisma.userNotification.findMany.mockResolvedValue([
      {
        id: 'n-1',
        userId: 'user-a',
        type: 'activity',
        title: 'Created',
        message: 'Morning walk',
        taskId: 't-1',
        isRead: false,
        createdAt: now,
      },
    ]);
    prisma.userNotification.count.mockResolvedValue(1);

    const res = await service.listForUser(userA, { limit: 20 });

    expect(res.unreadCount).toBe(1);
    expect(res.items).toEqual([
      {
        id: 'n-1',
        type: 'activity',
        title: 'Created',
        message: 'Morning walk',
        taskId: 't-1',
        isRead: false,
        createdAt: now.toISOString(),
      },
    ]);
    expect(prisma.userNotification.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'user-a' },
        take: 20,
      }),
    );
  });

  it('creates a notification and broadcasts a lightweight ping without private text', async () => {
    const now = new Date('2026-12-24T10:00:00Z');
    prisma.userNotification.create.mockResolvedValue({
      id: 'n-2',
      userId: 'user-a',
      type: 'activity',
      title: 'Created in Converse',
      message: 'Private task title',
      taskId: 't-2',
      isRead: false,
      createdAt: now,
    });
    prisma.userNotification.count.mockResolvedValue(1);

    await service.createForUser(
      { title: 'Created in Converse', message: 'Private task title', taskId: 't-2' },
      userA,
    );

    expect(broadcast).toHaveBeenCalledWith({
      type: 'notifications.updated',
      payload: { userId: 'user-a' },
    });
    expect(JSON.stringify(broadcast.mock.calls)).not.toContain('Private task title');
  });

  it('marks all unread notifications as read in a single batch query', async () => {
    prisma.userNotification.updateMany.mockResolvedValue({ count: 3 });

    const res = await service.markAllRead(userA);

    expect(res).toEqual({ updated: 3 });
    expect(prisma.userNotification.updateMany).toHaveBeenCalledWith({
      where: { userId: 'user-a', isRead: false },
      data: { isRead: true },
    });
    expect(broadcast).toHaveBeenCalledTimes(1);
  });

  it('deletes only the requested notification so the other notification stays intact', async () => {
    prisma.userNotification.deleteMany.mockResolvedValue({ count: 1 });

    const res = await service.deleteOne('n-1', userA);

    expect(res).toEqual({ deleted: 1 });
    expect(prisma.userNotification.deleteMany).toHaveBeenCalledWith({
      where: { id: 'n-1', userId: 'user-a' },
    });
    expect(broadcast).toHaveBeenCalledTimes(1);
  });

  it('rejects deleting another user or missing notification with 404', async () => {
    prisma.userNotification.deleteMany.mockResolvedValue({ count: 0 });

    await expect(service.deleteOne('other-id', userA)).rejects.toMatchObject({
      status: 404,
    });
    expect(broadcast).not.toHaveBeenCalled();
  });

  it('clears all notifications for the user in one query', async () => {
    prisma.userNotification.deleteMany.mockResolvedValue({ count: 2 });

    const res = await service.clearAll(userA);

    expect(res).toEqual({ deleted: 2 });
    expect(prisma.userNotification.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user-a' },
    });
  });
});
