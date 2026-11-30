import type { UiLocale } from '../../platform/locale.js';
import { hasTranslation, translateMessage } from '../../platform/messages.js';

export type DeveloperLocale = UiLocale;

export function developerText(
  locale: DeveloperLocale,
  source: string,
  values: Record<string, string | number> = {},
): string {
  return translateMessage(`developer.${source}`, source, values, locale);
}

export function hasDeveloperText(source: string): boolean {
  return hasTranslation(`developer.${source}`);
}
