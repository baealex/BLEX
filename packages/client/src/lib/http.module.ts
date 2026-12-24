import axios from 'axios';
import { getCsrfToken } from '../utils/csrf';

export interface DoneResponse<T> {
    status: 'DONE';
    body: T;
}

export interface ErrorResponse {
    status: 'ERROR';
    errorCode: string;
    errorMessage: string;
    messageKey?: string;
    messageParams?: Record<string, unknown>;
}

export type Response<T> = DoneResponse<T> | ErrorResponse;

export const http = axios.create({
    baseURL: '/',
    headers: { 'Content-Type': 'application/json' },
    withXSRFToken: false
});

http.interceptors.request.use((config) => {
    config.headers.set('X-CSRFToken', getCsrfToken());
    return config;
});

http.interceptors.response.use((response) => {
    if (response.data?.messageKey === 'auth.reauthentication_required') {
        const query = new URLSearchParams({ next: window.location.pathname });
        window.location.assign(`/reauthenticate?${query}`);
    }
    return response;
});
