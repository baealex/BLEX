import { http, type Response } from '../http.module';

export interface Enable2FAResponseBody {
    qrCode: string;
    recoveryKey: string;
}

export type Enable2FAResponse = Response<Enable2FAResponseBody>;

export const enable2FA = async () => {
    return http.post<Enable2FAResponse>('v1/auth/security');
};

export const verify2FASetup = async (code: string) => {
    return http.post<Response<{ message: string }>>('v1/auth/security/verify', { code });
};

export const disable2FA = async () => {
    return http.delete('v1/auth/security');
};
