import { http, type Response } from '../http.module';

export const TELEGRAM_CONNECT_LINK_QUERY_KEY = ['telegram-connect-link'];

export interface TelegramConnectLink {
    token: string;
    link: string;
    qrCode: string;
}

export interface TelegramStatus {
    isConnected: boolean;
    isConfigured: boolean;
    botUsername: string;
    username?: string;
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
