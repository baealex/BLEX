import { EditorRequestError, readEditorRequestError } from './requestError';

export const revisionQueryOptions = {
    gcTime: 0,
    retry: false,
    networkMode: 'always',
    meta: { persist: false }
} as const;

export const acceptedBody = <T>(data: { status: 'DONE'; body: T } | { status: 'ERROR' }): T => {
    if (data.status === 'ERROR') throw new EditorRequestError(data);
    return data.body;
};

export const rejectionMessage = (error: unknown, fallback: string) =>
    (error instanceof EditorRequestError && readEditorRequestError(error).message) || fallback;
