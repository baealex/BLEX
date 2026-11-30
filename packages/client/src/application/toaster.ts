import type { ReactNode } from 'react';

let toaster: ReactNode = null;
const listeners = new Set<() => void>();

export function showToaster(node: ReactNode): void {
    if (toaster) return;
    toaster = node;
    for (const listener of listeners) listener();
}

export function subscribeToaster(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

export const readToaster = (): ReactNode => toaster;
