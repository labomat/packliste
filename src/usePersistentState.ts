import { useEffect, useState } from 'react';

/** UI-Einstellungen (Filter, Sortierung) pro Gerät merken – Fehler beim Speicher werden ignoriert */
export function usePersistentState<T>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => {
    try {
      const s = localStorage.getItem('pl.' + key);
      return s ? (JSON.parse(s) as T) : initial;
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('pl.' + key, JSON.stringify(v));
    } catch {
      /* egal */
    }
  }, [key, v]);
  return [v, setV];
}
