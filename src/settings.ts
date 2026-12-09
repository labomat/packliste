/** Kleine Helfer für Einstellungen in der Tabelle settings (abgeglichene stehen in SYNCED_SETTINGS) */
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from './db';

/** Ja/Nein-Einstellung; solange noch geladen wird bzw. nichts gespeichert ist: fallback */
export function useBoolSetting(key: string, fallback: boolean): boolean {
  return useLiveQuery(async () => {
    const v = (await db.settings.get(key))?.value;
    return typeof v === 'boolean' ? v : fallback;
  }, [key, fallback]) ?? fallback;
}

export function setBoolSetting(key: string, value: boolean) {
  return db.settings.put({ key, value });
}

/** Auswahl-Einstellung (Text); unbekannte/fehlende Werte → fallback */
export function useChoiceSetting<T extends string>(key: string, choices: readonly T[], fallback: T): T {
  return useLiveQuery(async () => {
    const v = (await db.settings.get(key))?.value;
    return choices.includes(v as T) ? (v as T) : fallback;
  }, [key, fallback]) ?? fallback;
}

export function setSetting(key: string, value: unknown) {
  return db.settings.put({ key, value });
}

/** Kategorie-Filter auf dem Handy: wischbare Zeile, alle Chips umbrechen oder nur Icons */
export const CAT_FILTER_MOBILE = 'catFilterMobile';
export const CAT_FILTER_MODES = ['scroll', 'wrap', 'icons'] as const;
export type CatFilterMode = (typeof CAT_FILTER_MODES)[number];

/** „Nur ungenutzte“ im Inventar: Zählen Vorlagen als Verwendung? (Standard: ja) */
export const TEMPLATES_COUNT = 'unusedCountsTemplates';
