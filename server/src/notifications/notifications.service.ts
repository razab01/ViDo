import { HttpException, Injectable, Optional } from '@nestjs/common';
import type { UserNotification } from '@prisma/client';
import { AuthenticatedUser } from '../auth/firebase-admin.service';
import { EventsService } from '../events/events.service';
import { PrismaService } from '../prisma/prisma.service';

export type NotificationType = 'activity' | 'reminder' | 'system';

export interface CreateNotificationDto {
  type?: NotificationType;
  title: string;
  message: string;
  taskId?: string;
}

export interface UpdateNotificationReadDto {
  isRead?: boolean;
}

export interface FormattedNotification {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  taskId?: string;
  isRead: boolean;
  createdAt: string;
}

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const MAX_STORED_PER_USER = 200;

function formatNotification(row: UserNotification): FormattedNotification {
  const type: NotificationType =
    row.type === 'reminder' || row.type === 'system' ? row.type : 'activity';
  return {
    id: row.id,
    type,
    title: row.title,
    message: row.message,
    taskId: row.taskId ?? undefined,
    isRead: row.isRead,
    createdAt: row.createdAt.toISOString(),
  };
}

function notificationError(statusCode: number, message: string): never {
  throw new HttpException({ statusCode, message }, statusCode);
}

@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly eventsService?: EventsService,
  ) {}

  private notifyUpdated(userId: string): void {
    // Only send a lightweight ping (never private notification text) over the SSE stream.
    this.eventsService?.broadcast({
      type: 'notifications.updated',
      payload: { userId },
    });
  }

  async listForUser(
    user: AuthenticatedUser,
    options?: { limit?: number; unreadOnly?: boolean },
  ): Promise<{ items: FormattedNotification[]; unreadCount: number }> {
    const requested = options?.limit ?? DEFAULT_LIMIT;
    const take = Math.max(1, Math.min(MAX_LIMIT, Math.floor(requested)));

    const [rows, unreadCount] = await Promise.all([
      this.prisma.userNotification.findMany({
        where: {
          userId: user.uid,
          ...(options?.unreadOnly ? { isRead: false } : {}),
        },
        orderBy: { createdAt: 'desc' },
        take,
      }),
      this.prisma.userNotification.count({
        where: { userId: user.uid, isRead: false },
      }),
    ]);

    return {
      items: rows.map(formatNotification),
      unreadCount,
    };
  }

  async createForUser(
    dto: CreateNotificationDto,
    user: AuthenticatedUser,
  ): Promise<FormattedNotification> {
    const title = (dto.title || '').trim();
    const message = (dto.message || '').trim();
    if (!title || !message) {
      notificationError(400, 'Notification title and message are required.');
    }

    const type: NotificationType =
      dto.type === 'reminder' || dto.type === 'system' ? dto.type : 'activity';

    const created = await this.prisma.userNotification.create({
      data: {
        userId: user.uid,
        type,
        title: title.slice(0, 140),
        message: message.slice(0, 320),
        taskId: dto.taskId || null,
      },
    });

    // Keep table bounded per user by pruning oldest read items beyond MAX_STORED_PER_USER.
    const total = await this.prisma.userNotification.count({ where: { userId: user.uid } });
    if (total > MAX_STORED_PER_USER) {
      const overflow = await this.prisma.userNotification.findMany({
        where: { userId: user.uid },
        orderBy: { createdAt: 'asc' },
        select: { id: true },
        take: total - MAX_STORED_PER_USER,
      });
      if (overflow.length > 0) {
        await this.prisma.userNotification.deleteMany({
          where: { userId: user.uid, id: { in: overflow.map((o) => o.id) } },
        });
      }
    }

    this.notifyUpdated(user.uid);
    return formatNotification(created);
  }

  async setReadState(
    id: string,
    isRead: boolean,
    user: AuthenticatedUser,
  ): Promise<FormattedNotification> {
    const updated = await this.prisma.userNotification.updateMany({
      where: { id, userId: user.uid },
      data: { isRead: Boolean(isRead) },
    });
    if (updated.count === 0) {
      notificationError(404, 'Notification not found.');
    }
    const row = await this.prisma.userNotification.findFirst({
      where: { id, userId: user.uid },
    });
    if (!row) {
      notificationError(404, 'Notification not found.');
    }
    this.notifyUpdated(user.uid);
    return formatNotification(row);
  }

  async markAllRead(user: AuthenticatedUser): Promise<{ updated: number }> {
    const result = await this.prisma.userNotification.updateMany({
      where: { userId: user.uid, isRead: false },
      data: { isRead: true },
    });
    if (result.count > 0) this.notifyUpdated(user.uid);
    return { updated: result.count };
  }

  async deleteOne(id: string, user: AuthenticatedUser): Promise<{ deleted: number }> {
    const result = await this.prisma.userNotification.deleteMany({
      where: { id, userId: user.uid },
    });
    if (result.count === 0) {
      notificationError(404, 'Notification not found.');
    }
    this.notifyUpdated(user.uid);
    return { deleted: result.count };
  }

  async clearAll(user: AuthenticatedUser): Promise<{ deleted: number }> {
    const result = await this.prisma.userNotification.deleteMany({
      where: { userId: user.uid },
    });
    if (result.count > 0) this.notifyUpdated(user.uid);
    return { deleted: result.count };
  }
}
