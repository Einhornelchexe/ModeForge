// Redirect only after an explicit language choice; never use browser language, so crawlers see English.
import type { Lang } from "./i18n.ts";

export const LANGUAGE_STORAGE_KEY = "modeforge-lang";

export function readStoredLanguage(storage: Pick<Storage, "getItem"> | undefined): string | null {
  if (!storage) return null;
  try {
    return storage.getItem(LANGUAGE_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function germanRedirectTarget(pageLang: Lang, stored: string | null, germanPath: string, hash: string): string | null {
  return pageLang === "en" && stored === "de" ? germanPath + hash : null;
}
