import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { FirebaseAuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthenticatedUser } from '../auth/firebase-admin.service';
import {
  CreateNotificationDto,
  NotificationsService,
  UpdateNotificationReadDto,
} from './notifications.service';

@Controller('api/user/notifications')
@UseGuards(FirebaseAuthGuard)
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Get()
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query('limit') limitRaw?: string,
    @Query('unreadOnly') unreadOnlyRaw?: string,
  ) {
    const parsedLimit = limitRaw ? Number(limitRaw) : undefined;
    const unreadOnly = unreadOnlyRaw === 'true';
    return this.notificationsService.listForUser(user, {
      limit: Number.isFinite(parsedLimit) ? parsedLimit : undefined,
      unreadOnly,
    });
  }

  @Post()
  async create(
    @Body() dto: CreateNotificationDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.notificationsService.createForUser(dto, user);
  }

  @Patch(':id/read')
  async setRead(
    @Param('id') id: string,
    @Body() dto: UpdateNotificationReadDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.notificationsService.setReadState(id, dto.isRead ?? true, user);
  }

  @Post('mark-all-read')
  async markAllRead(@CurrentUser() user: AuthenticatedUser) {
    return this.notificationsService.markAllRead(user);
  }

  @Delete(':id')
  async removeOne(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.notificationsService.deleteOne(id, user);
  }

  @Delete()
  async clearAll(@CurrentUser() user: AuthenticatedUser) {
    return this.notificationsService.clearAll(user);
  }
}
