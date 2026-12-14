import { useEffect, useState } from 'react';
import { THEME_CHANGE_EVENT, type ResolvedTheme } from '~/appearance/theme';

interface ThemeChangeDetail {
    theme: ResolvedTheme;
}

const readResolvedTheme = (): ResolvedTheme => {
    if (typeof document === 'undefined') {
        return 'light';
    }

    return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
};

export const useResolvedTheme = (): ResolvedTheme => {
    const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(readResolvedTheme);

    useEffect(() => {
        setResolvedTheme(readResolvedTheme());

        const handleThemeChange = (event: Event) => {
            setResolvedTheme((event as CustomEvent<ThemeChangeDetail>).detail.theme);
        };

        window.addEventListener(THEME_CHANGE_EVENT, handleThemeChange);

        return () => {
            window.removeEventListener(THEME_CHANGE_EVENT, handleThemeChange);
        };
    }, []);

    return resolvedTheme;
};
