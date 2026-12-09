import { useLiveQuery } from 'dexie-react-hooks';
import { Fragment, useEffect, useMemo } from 'react';
import { seedDefaults } from './actions';
import { db, type ID, type Trip } from './db';
import { Icon } from './icons';
import { useRoute, href } from './router';
import { TripsPage } from './pages/TripsPage';
import { TripPage } from './pages/TripPage';
import { InventoryPage } from './pages/InventoryPage';
import { SettingsPage } from './pages/SettingsPage';
import { startAutoSync } from './sync';

const NAV = [
  ['', 'Trips', 'explore'],
  ['inventory', 'Inventar', 'shelves'],
  ['settings', 'Einstellungen', 'settings'],
] as const;

export function App() {
  const route = useRoute();
  const [page, id, tab] = route;

  useEffect(() => {
    seedDefaults();
    // Start: zuletzt geöffneten Trip zeigen (nur beim App-Start ohne konkrete Adresse)
    if (location.hash.replace(/^#\/?/, '') === '') {
      let last: string | null = null;
      try { last = localStorage.getItem('pl.lastTrip'); } catch { /* egal */ }
      if (last) db.trips.get(last).then((t) => { if (t && location.hash.replace(/^#\/?/, '') === '') location.replace('#/trip/' + t.id); });
    }
  }, []);

  useEffect(() => startAutoSync(), []);

  // zuletzt gewählten Trip merken
  useEffect(() => {
    if (page === 'trip' && id) try { localStorage.setItem('pl.lastTrip', id); } catch { /* egal */ }
  }, [page, id]);

  // alle Trips (mit Etappen) für das Menü
  const trips = useLiveQuery(() => db.trips.toArray(), []);
  const tripTree = useMemo(() => {
    const all = (trips ?? []).filter((t) => !t.isTemplate);
    const kids = new Map<ID, Trip[]>();
    for (const t of all) if (t.parentId) kids.set(t.parentId, [...(kids.get(t.parentId) ?? []), t]);
    const out: { t: Trip; depth: number }[] = [];
    const walk = (t: Trip, depth: number) => {
      out.push({ t, depth });
      (kids.get(t.id) ?? []).sort((a, b) => (a.startDate ?? '').localeCompare(b.startDate ?? '') || a.createdAt - b.createdAt).forEach((c) => walk(c, depth + 1));
    };
    all.filter((t) => !t.parentId)
      .sort((a, b) => (b.startDate ?? '9999').localeCompare(a.startDate ?? '9999') || b.createdAt - a.createdAt)
      .forEach((t) => walk(t, 0));
    return out;
  }, [trips]);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [page, id]);

  const active = page === 'trip' ? '' : page ?? '';

  return (
    <div className="app">
      <nav className="nav" aria-label="Hauptnavigation">
        <a className="brand" href="#/">
          <img src="./icon.svg" alt="" width={28} height={28} />
          <span>Packliste</span>
        </a>
        {NAV.map(([p, label, icon]) => (
          <Fragment key={p}>
            <a href={href(p)} className="nav-link" aria-current={active === p ? 'page' : undefined}>
              <Icon name={icon} className="nav-icon" />
              <span>{label}</span>
            </a>
            {p === '' && tripTree.length > 0 && (
              <div className="nav-trips">
                {tripTree.map(({ t, depth }) => (
                  <a key={t.id} href={href('trip/' + t.id + (tab ? '/' + tab : ''))} className="nav-trip"
                    style={{ paddingLeft: depth > 1 ? `calc(40px + ${depth - 1} * var(--sub-step))` : undefined }} aria-current={page === 'trip' && id === t.id ? 'page' : undefined}>
                    {depth > 0 && <Icon name="subdirectory_arrow_right" className="sub-arrow" />}{t.name}
                  </a>
                ))}
              </div>
            )}
          </Fragment>
        ))}
      </nav>
      <main className="main">
        {page === 'trip' && id ? <TripPage id={id} tab={tab} /> :
          page === 'inventory' ? <InventoryPage /> :
          page === 'settings' ? <SettingsPage /> :
          <TripsPage />}
      </main>
    </div>
  );
}
