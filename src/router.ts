import { useEffect, useState } from 'react';

/** Hash-Routing: funktioniert auf jedem Webspace/NAS ohne Server-Konfiguration */
export function useRoute(): string[] {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const f = () => setHash(location.hash);
    window.addEventListener('hashchange', f);
    return () => window.removeEventListener('hashchange', f);
  }, []);
  return hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
}

export function go(path: string) {
  location.hash = '#/' + path;
}

export function href(path: string) {
  return '#/' + path;
}
