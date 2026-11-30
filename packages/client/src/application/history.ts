import { createBrowserHistory, type RouterHistory } from '@tanstack/react-router';

let shared: RouterHistory | undefined;

export function applicationHistory(): RouterHistory {
    shared ??= createBrowserHistory();
    return shared;
}
