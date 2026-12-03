import { http, type Response } from '../http.module';

interface RecipientCount {
    recipientCount: number;
}

export const getBulkNotificationRecipients = () => http.get<Response<RecipientCount>>('v1/admin/bulk-notifications');

export const sendBulkNotification = (payload: { content: string; url: string }) =>
    http.post<Response<RecipientCount>>('v1/admin/bulk-notifications', payload);
