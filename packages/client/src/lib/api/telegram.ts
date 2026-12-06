import { http, type Response } from '../http.module';
import type { TelegramStatus } from '@blex/contracts/telegram';

export type { TelegramStatus } from '@blex/contracts/telegram';

export const TELEGRAM_CONNECT_LINK_QUERY_KEY = ['telegram-connect-link'];

export interface TelegramConnectLink {
    token: string;
    link: string;
    qrCode: string;
}

export const getTelegramStatus = async () => {
    return http.get<Response<TelegramStatus>>('v1/setting/integration-telegram');
};

export const generateTelegramToken = async () => {
    return http.post<Response<TelegramConnectLink>>('v1/telegram/makeToken');
};

export const disconnectTelegram = async () => {
    return http.post<Response<{ success: boolean }>>('v1/telegram/unsync');
};

export const testTelegram = async () => {
    return http.post<Response<TelegramStatus>>('v1/telegram/test');
};
