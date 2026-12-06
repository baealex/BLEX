export type TelegramFailureKind =
    | 'blocked'
    | 'authentication'
    | 'permission'
    | 'destination'
    | 'rate-limit'
    | 'network'
    | 'server'
    | 'configuration'
    | 'unknown';

export interface TelegramDeliveryInfo {
    status: 'sending' | 'sent' | 'failed' | 'retrying' | 'exhausted';
    kind: string;
    failureKind: TelegramFailureKind | null;
    lastAttemptAt: string;
    lastSuccessAt: string | null;
    retryAt: string | null;
}

export interface TelegramStatus {
    isConnected: boolean;
    isConfigured: boolean;
    isEnabled: boolean;
    botUsername: string;
    delivery: TelegramDeliveryInfo | null;
    nextTestAt: string | null;
}
