export interface EditorFailure {
    operation: 'save' | 'publish' | 'update' | 'backup';
    message: string;
    occurredAt: number;
}

export class EditorRequestError extends Error {
    readonly response: { data: unknown };

    constructor(data: unknown) {
        super('Editor request rejected');
        this.response = { data };
    }
}

export function readEditorRequestError(error: unknown) {
    if (typeof error !== 'object' || error === null) return { kind: 'unknown', message: '' } as const;
    const request = error as { code?: string; response?: { status?: number; data?: unknown } };
    const response = request.response;
    const body = response?.data;
    const code = typeof body === 'object' && body !== null && 'errorCode' in body ? body.errorCode : '';
    let message = '';
    if (typeof body === 'object' && body !== null && 'errorMessage' in body && typeof body.errorMessage === 'string') {
        message = body.errorMessage.trim();
    } else if (
        typeof body === 'string' &&
        response?.status !== 404 &&
        !/<(?:!doctype|html|head|body|pre)\b/i.test(body)
    ) {
        message = body.trim();
    }
    if (!response && ['ERR_NETWORK', 'ECONNABORTED', 'ETIMEDOUT'].includes(request.code ?? '')) {
        return { kind: 'network', message } as const;
    }
    if (response?.status === 401 || code === 'error:NL') return { kind: 'session', message } as const;
    if (response?.status === 403 || code === 'error:AT') return { kind: 'permission', message } as const;
    if (response?.status === 404) return { kind: 'not-found', message } as const;
    if (response?.status === 429) return { kind: 'rate-limit', message } as const;
    if (response?.status && response.status >= 500) return { kind: 'server', message } as const;
    return { kind: 'unknown', message } as const;
}
