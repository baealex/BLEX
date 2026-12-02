export interface HcaptchaApi {
    render(
        container: HTMLElement,
        options: {
            sitekey: string;
            theme?: 'light' | 'dark';
            size?: 'normal' | 'compact';
            callback?: (token: string) => void;
        }
    ): string;
    remove(widgetId: string): void;
    reset?(widgetId: string): void;
}

declare global {
    interface Window {
        hcaptcha?: HcaptchaApi;
        blexHcaptchaReady?: () => void;
    }
}

let loading: Promise<HcaptchaApi> | null = null;

export function loadHcaptcha(): Promise<HcaptchaApi> {
    loading ??= new Promise<HcaptchaApi>((resolve, reject) => {
        const script = document.createElement('script');
        window.blexHcaptchaReady = () => {
            delete window.blexHcaptchaReady;
            if (window.hcaptcha) resolve(window.hcaptcha);
            else reject(new Error('hCaptcha did not become available.'));
        };
        script.src = 'https://js.hcaptcha.com/1/api.js?render=explicit&onload=blexHcaptchaReady';
        script.async = true;
        script.addEventListener(
            'error',
            () => {
                script.remove();
                reject(new Error('hCaptcha could not be loaded.'));
            },
            { once: true }
        );
        document.head.append(script);
    }).catch((error: unknown) => {
        loading = null;
        throw error;
    });
    return loading;
}
