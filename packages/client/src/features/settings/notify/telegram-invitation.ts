export function shouldInviteTelegram(status?: { isConfigured: boolean; isConnected: boolean }): boolean {
    return status?.isConfigured === true && status.isConnected === false;
}
