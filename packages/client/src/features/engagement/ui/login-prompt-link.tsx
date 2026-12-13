import type { ComponentPropsWithoutRef } from 'react';
import { type LoginPromptAction, loginPromptProps } from './login-prompt';
import type { EngagementTarget } from './pending-engagement.js';

type LoginPromptLinkProps = Omit<ComponentPropsWithoutRef<'a'>, 'href'> & {
    returnTo: string;
    action: LoginPromptAction;
    intentTarget?: EngagementTarget;
};

export function LoginPromptLink({ returnTo, action, intentTarget, children, ...props }: LoginPromptLinkProps) {
    const { href, ...prompt } = loginPromptProps(returnTo, action, intentTarget);
    return (
        <a {...props} {...prompt} href={href}>
            {children}
        </a>
    );
}
