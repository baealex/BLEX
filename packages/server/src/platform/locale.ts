export type UiLocale = 'ko' | 'en';

const languages = [
  { code: 'ko', label: '한국어' },
  { code: 'en', label: 'English' },
] satisfies Array<{ code: UiLocale; label: string }>;

export function uiLanguageChoices(): Array<{ code: UiLocale; label: string }> {
  return languages;
}

export function supportedUiLocale(value: string | null | undefined): UiLocale | undefined {
  const language = value?.trim().toLowerCase().split(/[-_]/)[0];
  return uiLanguageChoices().find(({ code }) => code === language)?.code;
}

export function defaultUiLocale(): UiLocale {
  return supportedUiLocale(process.env.BLEX_DEFAULT_LANGUAGE) ?? 'ko';
}

function browserUiLocale(acceptLanguage: string | undefined): UiLocale | undefined {
  let preferred: UiLocale | undefined;
  let highestWeight = 0;
  for (const entry of acceptLanguage?.split(',') ?? []) {
    const [tag, weight] = entry.split(';');
    const language = supportedUiLocale(tag);
    const quality =
      weight === undefined
        ? 1
        : Number(/^\s*q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?|\.\d{1,3})\s*$/i.exec(weight)?.[1]);
    if (language && quality > highestWeight) {
      preferred = language;
      highestWeight = quality;
    }
  }
  return preferred;
}

export function resolveUiLocale(userLanguage: string | null | undefined, acceptLanguage?: string): UiLocale {
  return supportedUiLocale(userLanguage) ?? browserUiLocale(acceptLanguage) ?? defaultUiLocale();
}
