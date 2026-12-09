// Änderungen an einer Vorlage auf die Trips übertragen, die auf ihr basieren.
// Vergleichsbasis ist der Stand bei der letzten Übertragung (trip.tplBase, wird mit synchronisiert).
import { loadResolved, removeEntry, updateEntry } from './actions';
import { db, isItemContainerId, newId, type Container, type ID, type TplSnapEntry, type TripItem } from './db';

export type TplChange =
  | { kind: 'add'; e: TplSnapEntry }
  | { kind: 'remove'; itemId: ID }
  | { kind: 'update'; itemId: ID; from: TplSnapEntry; to: TplSnapEntry; fields: (keyof TplSnapEntry)[] };

const FIELDS = ['qty', 'c', 'notes', 'wornQty'] as const;

function containerKey(cid: ID | undefined, containers: Container[]): string | undefined {
  if (!cid) return undefined;
  if (isItemContainerId(cid)) return cid;
  const c = containers.find((x) => x.id === cid);
  if (!c) return undefined;
  return c.kind === 'worn' ? 'worn' : 'n:' + c.name;
}

/** aktueller Stand einer Vorlage */
export async function snapshotTemplate(tplId: ID): Promise<TplSnapEntry[]> {
  const { entries, containers } = await loadResolved(tplId);
  return entries.map((e) => clean({ itemId: e.itemId, qty: e.qty, c: containerKey(e.containerId, containers), notes: e.notes, wornQty: e.wornQty }));
}

const clean = (e: TplSnapEntry): TplSnapEntry =>
  Object.fromEntries(Object.entries(e).filter(([, v]) => v !== undefined && v !== '')) as unknown as TplSnapEntry;

export function diffTemplate(base: TplSnapEntry[], cur: TplSnapEntry[]): TplChange[] {
  const b = new Map(base.map((e) => [e.itemId, e]));
  const c = new Map(cur.map((e) => [e.itemId, e]));
  const out: TplChange[] = [];
  for (const e of cur) {
    const old = b.get(e.itemId);
    if (!old) { out.push({ kind: 'add', e }); continue; }
    const fields = FIELDS.filter((f) => (old[f] ?? undefined) !== (e[f] ?? undefined));
    if (fields.length) out.push({ kind: 'update', itemId: e.itemId, from: old, to: e, fields });
  }
  for (const e of base) if (!c.has(e.itemId)) out.push({ kind: 'remove', itemId: e.itemId });
  return out;
}

/** Vergleichsbasis auf den aktuellen Stand setzen */
export async function resetTemplateBase(tplId: ID) {
  await db.trips.update(tplId, { tplBase: await snapshotTemplate(tplId) });
}

/** Trips (keine Vorlagen), die auf der Vorlage basieren */
export async function tripsBasedOn(tplId: ID) {
  return (await db.trips.toArray()).filter((t) => !t.isTemplate && t.templateIds?.includes(tplId));
}

/** Trip mit Vorlagen verknüpfen */
export async function linkTemplates(tripId: ID, tplIds: ID[]) {
  const t = await db.trips.get(tripId);
  if (!t || !tplIds.length) return;
  const ids = [...new Set([...(t.templateIds ?? []), ...tplIds])];
  if (ids.length !== (t.templateIds ?? []).length) await db.trips.update(tripId, { templateIds: ids });
}

/** Änderungen auf einen Trip anwenden. Gibt die Zahl der tatsächlich geänderten Einträge zurück. */
export async function applyTemplateChanges(tripId: ID, changes: TplChange[]): Promise<number> {
  const target = await loadResolved(tripId);
  const containers = [...target.containers];
  const byItem = new Map(target.entries.map((e) => [e.itemId, e]));
  let n = 0;
  // Container-Schlüssel → Container im Ziel (fehlende benannte Container werden angelegt)
  const cid = async (key?: string): Promise<ID | undefined> => {
    if (!key) return undefined;
    if (isItemContainerId(key)) return key;
    if (key === 'worn') return containers.find((c) => c.kind === 'worn')?.id;
    const name = key.slice(2);
    const hit = containers.find((c) => c.kind !== 'worn' && c.name.toLowerCase() === name.toLowerCase());
    if (hit) return hit.id;
    const c: Container = { id: newId(), tripId, name, kind: 'pack', order: containers.length };
    await db.containers.add(c);
    containers.push(c);
    return c.id;
  };
  for (const ch of changes) {
    if (ch.kind === 'add') {
      if (byItem.has(ch.e.itemId)) continue;
      const removedRow = target.removed.find((r) => r.itemId === ch.e.itemId);
      if (removedRow) await db.tripItems.delete(removedRow.ownId);
      else {
        const row: TripItem = { id: newId(), tripId, itemId: ch.e.itemId, qty: ch.e.qty, containerId: await cid(ch.e.c), notes: ch.e.notes, wornQty: ch.e.wornQty, addedAt: Date.now() };
        await db.tripItems.add(row);
      }
      n++;
    } else if (ch.kind === 'remove') {
      const e = byItem.get(ch.itemId);
      if (!e) continue;
      await removeEntry(tripId, e);
      n++;
    } else {
      const e = byItem.get(ch.itemId);
      if (!e) continue;
      const upd: Partial<Pick<TripItem, 'qty' | 'containerId' | 'notes' | 'wornQty'>> = {};
      if (ch.fields.includes('qty')) upd.qty = ch.to.qty;
      if (ch.fields.includes('c')) upd.containerId = await cid(ch.to.c);
      if (ch.fields.includes('notes')) upd.notes = ch.to.notes;
      if (ch.fields.includes('wornQty')) upd.wornQty = ch.to.wornQty;
      await updateEntry(tripId, e, upd);
      n++;
    }
  }
  return n;
}
