/**
 * Synchronisation mit sync.php (NAS/Webspace).
 *
 * - Jede lokale Änderung an den Sync-Tabellen landet per Dexie-Hook in der Outbox.
 * - syncNow() schickt die Outbox (mit aktuellem Wert bzw. „gelöscht“) und holt alle
 *   Änderungen anderer Geräte seit dem letzten Abgleich (seq).
 * - Konflikte: pro Datensatz gewinnt die jüngste Änderung.
 */
import { useSyncExternalStore } from 'react';
import type { Transaction } from 'dexie';
import { db, SYNC_TABLES, SYNCED_SETTINGS, type OutboxEntry } from './db';
import { gcLocalPhotos } from './photos';

type SyncTable = (typeof SYNC_TABLES)[number];
type RemoteChange = { table: SyncTable; key: unknown; t: number; v: string | null };

export interface SyncConfig {
  url: string;
  key: string;
  lastSeq: number;
  lastSync?: number;
}

export interface SyncStatus {
  state: 'off' | 'idle' | 'syncing' | 'error';
  error?: string;
  lastSync?: number;
}

// ---------- Konfiguration (pro Gerät, localStorage) ----------

const CFG_KEY = 'pl.sync';

export function getSyncConfig(): SyncConfig | null {
  try {
    const c = JSON.parse(localStorage.getItem(CFG_KEY) ?? 'null');
    return c && c.url && c.key ? c : null;
  } catch {
    return null;
  }
}

function setSyncConfig(c: SyncConfig | null) {
  try {
    if (c) localStorage.setItem(CFG_KEY, JSON.stringify(c));
    else localStorage.removeItem(CFG_KEY);
  } catch { /* privater Modus o. Ä. */ }
}

/** Standard-Adresse: sync.php neben der App */
export function defaultSyncUrl() {
  return new URL('sync.php', location.href.split('#')[0]).href;
}

/** zufälliger Schlüssel, gut abtippbar (ohne 0/O/1/l) */
export function generateSyncKey() {
  const abc = 'abcdefghijkmnpqrstuvwxyz23456789';
  const r = crypto.getRandomValues(new Uint8Array(24));
  const s = Array.from(r, (b) => abc[b % abc.length]).join('');
  return s.match(/.{4}/g)!.join('-');
}

// ---------- Status (für die Oberfläche) ----------

let status: SyncStatus = getSyncConfig() ? { state: 'idle', lastSync: getSyncConfig()?.lastSync } : { state: 'off' };
const listeners = new Set<() => void>();
function setStatus(s: Partial<SyncStatus>) {
  status = { ...status, ...s };
  listeners.forEach((l) => l());
}
export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l); },
    () => status,
  );
}

// ---------- Änderungen mitschreiben ----------

const remoteTx = new WeakSet<object>();
const pendingByTx = new WeakMap<object, Map<string, OutboxEntry>>();
const outboxKey = (table: string, key: unknown) => table + '|' + JSON.stringify(key);
const keyOf = (table: SyncTable, obj: Record<string, unknown>) =>
  table === 'packStates' ? [obj.tripId, obj.itemId] : table === 'settings' ? obj.key : obj.id;
/** Einstellungen nur teilweise abgleichen */
const syncable = (table: string, key: unknown) => table !== 'settings' || SYNCED_SETTINGS.includes(key as string);

function isRemote(trans: Transaction | undefined) {
  for (let t = trans as (Transaction & { parent?: Transaction }) | undefined; t; t = t.parent) {
    if (remoteTx.has(t)) return true;
  }
  return false;
}

function record(trans: Transaction, table: SyncTable, key: unknown) {
  if (key === undefined || !syncable(table, key) || isRemote(trans)) return;
  let m = pendingByTx.get(trans);
  if (!m) {
    const map = new Map<string, OutboxEntry>();
    m = map;
    pendingByTx.set(trans, map);
    trans.on('complete', () => {
      db.outbox.bulkPut([...map.values()]).then(scheduleSync, () => {});
    });
  }
  const k = outboxKey(table, key);
  m.set(k, { k, table, key, t: Date.now() });
}

for (const name of SYNC_TABLES) {
  const tbl = db.table(name);
  tbl.hook('creating', function (pk, obj, trans) { record(trans, name, pk ?? keyOf(name, obj)); });
  tbl.hook('updating', function (_mods, pk, _obj, trans) { record(trans, name, pk); });
  tbl.hook('deleting', function (pk, _obj, trans) { record(trans, name, pk); });
}

// ---------- Abgleich ----------

async function request(cfg: Pick<SyncConfig, 'url' | 'key'>, body?: unknown) {
  let res: Response;
  try {
    res = await fetch(cfg.url, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', 'X-Sync-Key': cfg.key },
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
    });
  } catch {
    throw new Error('Server nicht erreichbar');
  }
  const text = await res.text();
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(text);
  } catch {
    // z. B. PHP nicht aktiv → Quelltext statt JSON; Synology ersetzt Fehlerantworten durch eigene HTML-Seiten
    if (text.trimStart().startsWith('<?php')) throw new Error('PHP ist auf dem Server nicht aktiv');
    const known: Record<number, string> = {
      401: 'Sync-Schlüssel fehlt oder ist zu kurz',
      403: 'Dieser Sync-Schlüssel ist auf dem Server nicht freigegeben',
      404: 'sync.php wurde unter dieser Adresse nicht gefunden',
      500: 'Fehler auf dem Server – Schreibrechte für den Ordner sync-data prüfen',
      502: 'PHP antwortet nicht – PHP-Profil in der Web Station prüfen',
    };
    throw new Error(known[res.status] ?? `Unerwartete Antwort (HTTP ${res.status})`);
  }
  if (!res.ok) throw new Error((data.error as string) ?? `HTTP ${res.status}`);
  return data;
}

/** Wie viele Datensätze liegen schon auf dem Server? (prüft dabei Adresse und Schlüssel) */
export async function checkServer(url: string, key: string) {
  const d = await request({ url, key });
  return { records: Number(d.records ?? 0) };
}

// ---------- Fotos (einzelne Dateien neben sync.php) ----------

const photoUrl = (cfg: Pick<SyncConfig, 'url'>, id: string, size: string) =>
  cfg.url + (cfg.url.includes('?') ? '&' : '?') + 'photo=' + encodeURIComponent(id) + '&size=' + size;

/** Foto vom Server holen (null, wenn nicht verbunden, offline oder nicht vorhanden) */
export async function downloadPhoto(id: string, size: 'full' | 'thumb'): Promise<Blob | null> {
  const cfg = getSyncConfig();
  if (!cfg) return null;
  const res = await fetch(photoUrl(cfg, id, size), { headers: { 'X-Sync-Key': cfg.key }, cache: 'no-store' });
  if (!res.ok) return null;
  const b = await res.blob();
  return b.type.startsWith('image/') ? b : null;
}

/** Noch nicht hochgeladene Fotos senden – vor den Daten, damit andere Geräte sie gleich finden */
async function uploadPendingPhotos(cfg: SyncConfig) {
  const pending = await db.photos.where('pending').equals(1).toArray();
  for (const p of pending) {
    for (const size of ['thumb', 'full'] as const) {
      const blob = p[size];
      if (!blob) continue;
      let res: Response;
      try {
        res = await fetch(photoUrl(cfg, p.id, size), {
          method: 'POST', headers: { 'Content-Type': 'image/jpeg', 'X-Sync-Key': cfg.key }, body: blob, cache: 'no-store',
        });
      } catch {
        throw new Error('Server nicht erreichbar');
      }
      if (!res.ok) {
        let msg = '';
        try { msg = (await res.json()).error ?? ''; } catch { /* keine JSON-Antwort */ }
        throw new Error('Foto-Upload: ' + (msg || (res.status === 413 ? 'Foto zu groß für den Server' : `HTTP ${res.status}`)));
      }
    }
    await db.photos.update(p.id, { pending: undefined });
  }
}

async function applyRemote(changes: RemoteChange[]) {
  if (!changes.length) return;
  const pending = new Map((await db.outbox.toArray()).map((e) => [e.k, e.t]));
  await db.transaction('rw', SYNC_TABLES.map((t) => db.table(t)), async (tx) => {
    remoteTx.add(tx);
    for (const c of changes) {
      if (!SYNC_TABLES.includes(c.table) || !syncable(c.table, c.key)) continue;
      const lt = pending.get(outboxKey(c.table, c.key));
      if (lt !== undefined && lt > c.t) continue; // lokale Änderung ist jünger → wird gleich hochgeladen
      const tbl = db.table(c.table);
      if (c.v === null) await tbl.delete(c.key as never);
      else await tbl.put(JSON.parse(c.v));
    }
  });
}

async function doSync() {
  const cfg = getSyncConfig();
  if (!cfg) return setStatus({ state: 'off' });
  setStatus({ state: 'syncing', error: undefined });
  try {
    await gcLocalPhotos();
    await uploadPendingPhotos(cfg);
    const out = await db.outbox.toArray();
    const changes = await Promise.all(out.map(async (e) => {
      const v = await db.table(e.table).get(e.key as never);
      return { table: e.table, key: e.key, t: e.t, v: v === undefined ? null : JSON.stringify(v) };
    }));
    const data = (await request(cfg, { since: cfg.lastSeq, changes })) as { seq: number; changes: RemoteChange[] };
    // gesendete Einträge entfernen – außer sie wurden inzwischen erneut geändert
    await db.transaction('rw', db.outbox, async () => {
      for (const e of out) {
        const cur = await db.outbox.get(e.k);
        if (cur && cur.t === e.t) await db.outbox.delete(e.k);
      }
    });
    await applyRemote(data.changes);
    await gcLocalPhotos();
    const now = Date.now();
    const latest = getSyncConfig();
    if (latest && latest.key === cfg.key) setSyncConfig({ ...latest, lastSeq: data.seq, lastSync: now });
    setStatus({ state: 'idle', lastSync: now });
  } catch (e) {
    setStatus({ state: 'error', error: (e as Error).message });
  }
}

let running: Promise<void> | null = null;
let again = false;
/** Abgleich jetzt starten (läuft schon einer, folgt direkt ein weiterer) */
export function syncNow(): Promise<void> {
  if (running) { again = true; return running; }
  running = (async () => {
    do { again = false; await doSync(); } while (again);
  })().finally(() => { running = null; });
  return running;
}

let timer: number | undefined;
function scheduleSync() {
  if (!getSyncConfig()) return;
  clearTimeout(timer);
  timer = window.setTimeout(syncNow, 1500);
}

/**
 * Einmalig: Einstellungen, die vor ihrer Aufnahme in den Abgleich gesetzt wurden, hochladen.
 * t = 1, damit ein auf einem anderen Gerät schon geänderter Wert nicht überschrieben wird.
 */
async function queueExistingSettings() {
  const FLAG = 'pl.syncSettings1';
  try { if (localStorage.getItem(FLAG)) return; } catch { return; }
  try {
    const rows = (await db.settings.bulkGet([...SYNCED_SETTINGS])).filter((r) => r !== undefined);
    await db.transaction('rw', db.outbox, async () => {
      for (const r of rows) {
        const k = outboxKey('settings', r.key);
        if (!(await db.outbox.get(k))) await db.outbox.put({ k, table: 'settings', key: r.key, t: 1 });
      }
    });
    localStorage.setItem(FLAG, '1');
  } catch { /* beim nächsten Start erneut */ }
}

/** Automatischer Abgleich: beim Start, bei Rückkehr in die App, wieder online, und jede Minute */
export function startAutoSync() {
  queueExistingSettings();
  gcLocalPhotos().catch(() => {});
  const tick = () => { if (document.visibilityState === 'visible' && getSyncConfig()) syncNow(); };
  tick();
  document.addEventListener('visibilitychange', tick);
  window.addEventListener('online', tick);
  const iv = window.setInterval(tick, 60_000);
  return () => {
    document.removeEventListener('visibilitychange', tick);
    window.removeEventListener('online', tick);
    clearInterval(iv);
  };
}

// ---------- Verbinden / Trennen ----------

/**
 * 'replace': lokale Daten durch die vom Server ersetzen (für neue Geräte)
 * 'merge':   lokale Daten zusätzlich hochladen; bei gleichen Datensätzen gewinnt der Server
 */
export async function connectSync(url: string, key: string, mode: 'replace' | 'merge') {
  if (mode === 'replace') {
    await db.transaction('rw', [...SYNC_TABLES.map((t) => db.table(t)), db.outbox], async (tx) => {
      remoteTx.add(tx);
      for (const t of SYNC_TABLES) {
        if (t === 'settings') await db.settings.bulkDelete([...SYNCED_SETTINGS]);
        else await db.table(t).clear();
      }
      await db.outbox.clear();
    });
  } else {
    const entries: OutboxEntry[] = [];
    for (const t of SYNC_TABLES) {
      const tbl = db.table(t);
      for (const k of await tbl.toCollection().primaryKeys()) if (syncable(t, k)) entries.push({ k: outboxKey(t, k), table: t, key: k, t: 1 });
    }
    await db.transaction('rw', db.outbox, db.photos, async () => {
      await db.outbox.clear();
      await db.outbox.bulkPut(entries);
      await db.photos.toCollection().modify({ pending: 1 }); // eigene Fotos ebenfalls hochladen
    });
  }
  setSyncConfig({ url, key, lastSeq: 0 });
  await syncNow();
}

export function disconnectSync() {
  setSyncConfig(null);
  setStatus({ state: 'off', error: undefined, lastSync: undefined });
}
