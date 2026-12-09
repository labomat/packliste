import { DEFAULT_CATEGORY_ICONS } from './icons';
import { db, isItemContainerId, newId, TABLES, type Photo, type Category, type Container, type ContainerKind, type ID, type Item, type Trip, type TripItem } from './db';
import { PALETTE, itemChainIds, resolveEntries, tripChain, type Entry } from './logic';

const now = () => Date.now();

// ---------- Kategorien ----------

export async function createCategory(name: string): Promise<ID> {
  const count = await db.categories.count();
  // ans Ende: höchste vorhandene Position + 1 (nach Löschungen ist count schon vergeben)
  const last = await db.categories.orderBy('order').last();
  const id = newId();
  await db.categories.add({ id, name: name.trim(), color: PALETTE[count % PALETTE.length], order: last ? last.order + 1 : 0, icon: DEFAULT_CATEGORY_ICONS[name.trim().toLowerCase()] });
  return id;
}

/**
 * neue Reihenfolge der Kategorien speichern (ids in gewünschter Reihenfolge).
 * Nummeriert lückenlos 0, 1, 2 … durch – repariert dabei auch doppelte Positionen –
 * und schreibt nur, was sich wirklich ändert (weniger Abgleich).
 */
export async function reorderCategories(ids: ID[]) {
  const cur = new Map((await db.categories.toArray()).map((c) => [c.id, c.order]));
  await db.categories.bulkUpdate(ids.filter((key, order) => cur.get(key) !== order).map((key) => ({ key, changes: { order: ids.indexOf(key) } })));
}

/** Kategorie um eine Stelle nach oben (-1) oder unten (+1) schieben */
export async function moveCategory(id: ID, dir: -1 | 1) {
  const ids = (await db.categories.orderBy('order').toArray()).map((c) => c.id);
  const i = ids.indexOf(id), j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  await reorderCategories(ids);
}

export async function deleteCategory(id: ID) {
  await db.transaction('rw', db.categories, db.items, async () => {
    await db.categories.delete(id);
    const items = await db.items.where('categoryIds').equals(id).toArray();
    for (const it of items) await db.items.update(it.id, { categoryIds: it.categoryIds.filter((c) => c !== id) });
  });
}

// ---------- Gegenstände ----------

export async function saveItem(data: Omit<Item, 'id' | 'createdAt' | 'updatedAt'> & { id?: ID }): Promise<ID> {
  if (data.id) {
    await db.items.update(data.id, { ...data, updatedAt: now() });
    return data.id;
  }
  const id = newId();
  await db.items.add({ ...data, id, createdAt: now(), updatedAt: now() });
  return id;
}

export async function deleteItem(id: ID) {
  await db.transaction('rw', db.items, db.tripItems, db.packStates, async () => {
    await db.items.delete(id);
    await db.tripItems.where('itemId').equals(id).delete();
    await db.packStates.filter((p) => p.itemId === id).delete();
  });
}

// ---------- Trips ----------

export async function createTrip(data: Partial<Trip> & { name: string }, withDefaultContainers = true): Promise<ID> {
  const id = newId();
  await db.trips.add({ isTemplate: false, ...data, id, createdAt: now(), updatedAt: now() });
  if (withDefaultContainers && !data.parentId) {
    await db.containers.bulkAdd([
      { id: newId(), tripId: id, name: 'Am Körper', kind: 'worn', order: 0 },
    ]);
  }
  return id;
}

export async function updateTrip(id: ID, changes: Partial<Trip>) {
  await db.trips.update(id, { ...changes, updatedAt: now() });
}

export async function deleteTrip(id: ID) {
  await db.transaction('rw', [db.trips, db.containers, db.tripItems, db.packStates], async () => {
    const children = await db.trips.where('parentId').equals(id).toArray();
    for (const c of children) await deleteTrip(c.id);
    await db.containers.where('tripId').equals(id).delete();
    await db.tripItems.where('tripId').equals(id).delete();
    await db.packStates.where('tripId').equals(id).delete();
    await db.trips.delete(id);
  });
}

/** Lädt die aufgelöste Liste eines Trips (inkl. geerbter Einträge) */
export async function loadResolved(tripId: ID) {
  const trips = await db.trips.toArray();
  const chain = tripChain(tripId, new Map(trips.map((t) => [t.id, t])));
  const ids = chain.map((t) => t.id);
  const [tripItems, containers] = await Promise.all([
    db.tripItems.where('tripId').anyOf(ids).toArray(),
    db.containers.where('tripId').anyOf(ids).toArray(),
  ]);
  return { chain, containers, ...resolveEntries(itemChainIds(chain), tripItems) };
}

/**
 * Kopiert einen Trip (aufgelöst, also inkl. geerbter Gegenstände) als neuen Trip oder als Vorlage.
 * Container werden mitkopiert und neu verknüpft.
 */
export async function copyTrip(srcId: ID, target: Partial<Trip> & { name: string }): Promise<ID> {
  const src = await db.trips.get(srcId);
  const { entries, containers } = await loadResolved(srcId);
  const id = newId();
  await db.transaction('rw', db.trips, db.containers, db.tripItems, async () => {
    const cmap = new Map<ID, ID>();
    const sorted = [...containers].sort((a, b) => a.order - b.order);
    await db.containers.bulkAdd(
      sorted.map((c, i) => {
        const nid = newId();
        cmap.set(c.id, nid);
        return { ...c, id: nid, tripId: id, order: i };
      }),
    );
    // Gegenstands-Container behalten ihre ID (gelten überall)
    const mapCid = (cid?: ID) => (cid ? (isItemContainerId(cid) ? cid : cmap.get(cid)) : undefined);
    const remap = <T extends { containerId?: ID }>(p?: T): T | undefined =>
      p ? { ...p, containerId: mapCid(p.containerId) } : undefined;
    await db.trips.add({
      isTemplate: false,
      containerOrder: src?.containerOrder?.map((cid) => mapCid(cid)).filter((cid): cid is ID => !!cid),
      food: remap(src?.food),
      water: remap(src?.water),
      notes: src?.notes,
      ...target,
      id,
      createdAt: now(),
      updatedAt: now(),
    });
    await db.tripItems.bulkAdd(
      entries.map((e) => ({
        id: newId(), tripId: id, itemId: e.itemId, qty: e.qty, notes: e.notes, addedAt: e.addedAt, wornQty: e.wornQty,
        containerId: mapCid(e.containerId),
      })),
    );
  });
  return id;
}

/** Fügt die Gegenstände einer Vorlage zu einem bestehenden Trip hinzu (Container per Name zugeordnet) */
export async function applyTemplate(templateId: ID, tripId: ID): Promise<number> {
  const tpl = await loadResolved(templateId);
  const target = await loadResolved(tripId);
  const existing = new Set(target.entries.map((e) => e.itemId));
  const byName = new Map(target.containers.map((c) => [c.name.toLowerCase(), c.id]));
  let added = 0;
  await db.transaction('rw', db.containers, db.tripItems, async () => {
    let order = target.containers.length;
    for (const e of tpl.entries) {
      if (existing.has(e.itemId)) continue;
      let containerId: ID | undefined = isItemContainerId(e.containerId) ? e.containerId : undefined;
      const src = tpl.containers.find((c) => c.id === e.containerId);
      if (src) {
        containerId = byName.get(src.name.toLowerCase());
        if (!containerId) {
          containerId = newId();
          await db.containers.add({ id: containerId, tripId, name: src.name, kind: src.kind, capacityL: src.capacityL, order: order++ });
          byName.set(src.name.toLowerCase(), containerId);
        }
      }
      const removedRow = target.removed.find((r) => r.itemId === e.itemId);
      if (removedRow) await db.tripItems.delete(removedRow.ownId);
      else await db.tripItems.add({ id: newId(), tripId, itemId: e.itemId, qty: e.qty, containerId, notes: e.notes, wornQty: e.wornQty, addedAt: now() });
      existing.add(e.itemId);
      added++;
    }
  });
  return added;
}

// ---------- Listeneinträge ----------

export async function addItemsToTrip(tripId: ID, itemIds: ID[], containerId?: ID) {
  const { removed, entries } = await loadResolved(tripId);
  const present = new Set(entries.map((e) => e.itemId));
  for (const itemId of itemIds) {
    if (present.has(itemId)) continue;
    const r = removed.find((x) => x.itemId === itemId);
    if (r) await db.tripItems.delete(r.ownId);
    else await db.tripItems.add({ id: newId(), tripId, itemId, qty: 1, containerId, addedAt: now() });
  }
}

/** Ändert einen Eintrag; geerbte Einträge bekommen dabei eine eigene Überschreibung */
export async function updateEntry(tripId: ID, e: Entry, changes: Partial<Pick<TripItem, 'qty' | 'containerId' | 'notes' | 'wornQty'>>) {
  // Aufteilung aufheben, wenn sie nach der Änderung nicht mehr passt (alles oder nichts am Körper)
  const qty = changes.qty ?? e.qty;
  const worn = 'wornQty' in changes ? changes.wornQty : e.wornQty;
  if (worn !== undefined && (worn <= 0 || worn >= qty)) changes = { ...changes, wornQty: undefined };
  if (e.ownId) {
    await db.tripItems.update(e.ownId, changes);
  } else {
    await db.tripItems.add({ id: newId(), tripId, itemId: e.itemId, qty: e.qty, containerId: e.containerId, notes: e.notes, addedAt: e.addedAt, wornQty: e.wornQty, ...changes });
  }
}

export async function removeEntry(tripId: ID, e: Entry) {
  if (e.inherited || e.inParent) {
    // in übergeordneter Reise vorhanden → für diese Etappe ausblenden
    if (e.ownId) await db.tripItems.update(e.ownId, { removed: true });
    else await db.tripItems.add({ id: newId(), tripId, itemId: e.itemId, qty: e.qty, removed: true });
  } else if (e.ownId) {
    await db.tripItems.delete(e.ownId);
  }
  await db.packStates.delete([tripId, e.itemId]);
}

/** Vorlagen-Reihenfolge speichern (ids in gewünschter Reihenfolge; schreibt nur Änderungen) */
export async function reorderTemplates(ids: ID[]) {
  const cur = new Map((await db.trips.bulkGet(ids)).filter(Boolean).map((t) => [t!.id, t!.order]));
  await db.trips.bulkUpdate(ids.map((key, order) => ({ key, order })).filter((x) => cur.get(x.key) !== x.order).map(({ key, order }) => ({ key, changes: { order } })));
}

/** Mehrere Einträge auf einmal entfernen (Etappe: geerbte werden ausgeblendet) */
export async function removeEntries(tripId: ID, entries: Entry[]) {
  await db.transaction('rw', db.tripItems, db.packStates, async () => {
    for (const e of entries) await removeEntry(tripId, e);
  });
}

/** Mehrere Einträge in einen Container verschieben (undefined = ohne Zuordnung) */
export async function moveEntries(tripId: ID, entries: Entry[], containerId: ID | undefined, clearSplit = false) {
  await db.transaction('rw', db.tripItems, async () => {
    for (const e of entries) {
      if (e.containerId !== containerId) await updateEntry(tripId, e, clearSplit ? { containerId, wornQty: undefined } : { containerId });
      else if (clearSplit && e.wornQty) await updateEntry(tripId, e, { wornQty: undefined });
    }
  });
}

/** Gegenstand aus den Etappen als eigenen Eintrag in die Reise übernehmen (vererbt sich dann an alle Etappen) */
export async function adoptEntry(tripId: ID, e: Entry) {
  await db.tripItems.add({ id: newId(), tripId, itemId: e.itemId, qty: e.qty, containerId: e.containerId, addedAt: now() });
}

/** Überschreibung entfernen → wieder Wert der übergeordneten Reise */
export async function resetEntry(e: Entry) {
  if (e.ownId && e.inParent) await db.tripItems.delete(e.ownId);
}

export async function restoreRemoved(ownId: ID) {
  await db.tripItems.delete(ownId);
}

export async function setPacked(tripId: ID, itemId: ID, packed: boolean) {
  if (packed) await db.packStates.put({ tripId, itemId });
  else await db.packStates.delete([tripId, itemId]);
}

export async function resetPacked(tripId: ID) {
  await db.packStates.where('tripId').equals(tripId).delete();
}

// ---------- Container ----------

export async function saveContainer(c: Partial<Container> & { tripId: ID; name: string; kind: ContainerKind }) {
  if (c.id) {
    await db.containers.update(c.id, c);
    return c.id;
  }
  // ans Ende: höchste vorhandene Position + 1 (nach Löschungen ist die Anzahl schon vergeben)
  const order = (await db.containers.where('tripId').equals(c.tripId).toArray()).reduce((m, x) => Math.max(m, x.order + 1), 0);
  const id = newId();
  await db.containers.add({ order, ...c, id });
  return id;
}

export async function deleteContainer(id: ID) {
  await db.transaction('rw', db.containers, db.tripItems, async () => {
    await db.containers.delete(id);
    await db.tripItems.filter((t) => t.containerId === id).modify({ containerId: undefined });
  });
}

// ---------- Export / Import ----------

export async function exportAll(withPhotos = false) {
  const data: Record<string, unknown[]> = {};
  for (const t of TABLES) data[t] = await db.table(t).toArray();
  if (withPhotos) {
    const photos: { id: ID; full?: string; thumb?: string }[] = [];
    for (const p of await db.photos.toArray()) {
      photos.push({ id: p.id, full: p.full && (await blobToDataUrl(p.full)), thumb: p.thumb && (await blobToDataUrl(p.thumb)) });
    }
    data.photos = photos;
  }
  return { app: 'packliste', version: 1, exportedAt: new Date().toISOString(), data };
}

function blobToDataUrl(b: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result as string);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(b);
  });
}

async function dataUrlToBlob(s: unknown): Promise<Blob | undefined> {
  return typeof s === 'string' && s.startsWith('data:image/') ? (await fetch(s)).blob() : undefined;
}

export async function importAll(json: { app?: string; data?: Record<string, unknown[]> }) {
  if (json.app !== 'packliste' || !json.data) throw new Error('Keine gültige Packliste-Sicherung');
  // Fotos vorab umwandeln (Blobs lassen sich nicht innerhalb der Transaktion per fetch erzeugen)
  const raw = json.data.photos;
  const photos: Photo[] = [];
  if (Array.isArray(raw)) {
    for (const p of raw as { id?: string; full?: unknown; thumb?: unknown }[]) {
      if (!p?.id) continue;
      photos.push({ id: p.id, full: await dataUrlToBlob(p.full), thumb: await dataUrlToBlob(p.thumb), pending: 1, t: Date.now() });
    }
  }
  await db.transaction('rw', [...TABLES.map((t) => db.table(t)), db.photos], async () => {
    for (const t of TABLES) {
      await db.table(t).clear();
      const rows = json.data![t];
      if (Array.isArray(rows) && rows.length) await db.table(t).bulkAdd(rows);
    }
    // Sicherung ohne Fotos: vorhandene behalten, soweit noch verwendet (Aufräumen übernimmt gcLocalPhotos)
    if (photos.length) await db.photos.bulkPut(photos);
  });
}

// ---------- LighterPack-CSV ----------

function parseCsv(text: string, delim = ','): string[][] {
  text = text.replace(/^﻿/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

const UNIT: Record<string, number> = { g: 1, gram: 1, grams: 1, kg: 1000, oz: 28.3495, ounce: 28.3495, lb: 453.592, lbs: 453.592, pound: 453.592 };

/** Importiert einen LighterPack-CSV-Export ins Inventar und als neuen Trip */
export async function importLighterPack(text: string, tripName: string): Promise<{ tripId: ID; items: number }> {
  const rows = parseCsv(text);
  const head = rows.shift()?.map((h) => h.trim().toLowerCase()) ?? [];
  const col = (n: string) => head.indexOf(n);
  const iName = col('item name'), iCat = col('category'), iDesc = col('desc'), iQty = col('qty'),
    iW = col('weight'), iU = col('unit'), iUrl = col('url'), iPrice = col('price'), iWorn = col('worn'), iCons = col('consumable');
  if (iName < 0 || iW < 0) throw new Error('Unbekanntes CSV-Format (Spalten "Item Name" und "weight" erwartet)');

  const cats = await db.categories.toArray();
  const catByName = new Map(cats.map((c) => [c.name.toLowerCase(), c.id]));
  const tripId = await createTrip({ name: tripName });
  const conts = await db.containers.where('tripId').equals(tripId).toArray();
  const packId = conts.find((c) => c.kind === 'pack')?.id;
  const wornId = conts.find((c) => c.kind === 'worn')?.id;

  let n = 0;
  for (const r of rows) {
    const name = r[iName]?.trim();
    if (!name) continue;
    const catName = iCat >= 0 ? r[iCat]?.trim() : '';
    let catId: ID | undefined;
    if (catName) {
      catId = catByName.get(catName.toLowerCase());
      if (!catId) { catId = await createCategory(catName); catByName.set(catName.toLowerCase(), catId); }
    }
    const unit = (iU >= 0 ? r[iU] : 'g').trim().toLowerCase();
    const weight = Math.round((parseFloat(r[iW]) || 0) * (UNIT[unit] ?? 1) * 10) / 10;
    const itemId = await saveItem({
      name,
      notes: iDesc >= 0 ? r[iDesc]?.trim() || undefined : undefined,
      weight,
      url: iUrl >= 0 ? r[iUrl]?.trim() || undefined : undefined,
      price: iPrice >= 0 && r[iPrice] ? parseFloat(r[iPrice]) || undefined : undefined,
      categoryIds: catId ? [catId] : [],
      kind: iCons >= 0 && r[iCons]?.trim() ? 'consumable' : 'gear',
    });
    const worn = iWorn >= 0 && !!r[iWorn]?.trim();
    await db.tripItems.add({ id: newId(), tripId, itemId, qty: Math.max(1, parseInt(r[iQty]) || 1), containerId: worn ? wornId : packId, addedAt: now() });
    n++;
  }
  return { tripId, items: n };
}

// ---------- Inventar-CSV ----------

/**
 * Importiert eine Inventarliste (CSV, Trenner ; oder ,) ins Inventar.
 * Spalten (Kopfzeile, Groß-/Kleinschreibung egal): Name, Kategorie(n) – mehrere mit Komma,
 * Gewicht (g), Notiz, Art („Verbrauch“ → Verbrauchsmaterial), optional Marke, Volumen, Preis, Link.
 * Gegenstände, deren Name schon im Inventar existiert, werden übersprungen.
 */
export async function importInventoryCsv(text: string): Promise<{ added: number; skipped: number; newCats: number }> {
  const firstLine = text.replace(/^﻿/, '').split(/\r?\n/, 1)[0];
  const delim = (firstLine.match(/;/g)?.length ?? 0) >= (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows = parseCsv(text, delim);
  const head = rows.shift()?.map((h) => h.trim().toLowerCase()) ?? [];
  const find = (...keys: string[]) => head.findIndex((h) => keys.some((k) => h.startsWith(k)));
  const iName = find('name', 'gegenstand', 'ausrüstung', 'item'), iCat = find('kategorie', 'category'),
    iW = find('gewicht', 'weight'), iNote = find('notiz', 'notes', 'desc'), iKind = find('art', 'typ', 'kind'),
    iBrand = find('marke', 'brand'), iVol = find('volumen', 'volume'), iPrice = find('preis', 'price'), iUrl = find('link', 'url');
  if (iName < 0 || iW < 0) throw new Error('Unbekanntes CSV-Format (Spalten „Name“ und „Gewicht“ erwartet)');

  const cats = await db.categories.toArray();
  const catByName = new Map(cats.map((c) => [c.name.toLowerCase(), c.id]));
  const existing = new Set((await db.items.toArray()).map((i) => i.name.trim().toLowerCase()));
  const num = (s?: string) => (s && s.trim() ? parseFloat(s.replace(',', '.')) : undefined);
  let added = 0, skipped = 0, newCats = 0;

  for (const r of rows) {
    const name = r[iName]?.trim();
    if (!name) continue;
    if (existing.has(name.toLowerCase())) { skipped++; continue; }
    const categoryIds: ID[] = [];
    for (const cn of (iCat >= 0 ? r[iCat] ?? '' : '').split(/[,|]/).map((s) => s.trim()).filter(Boolean)) {
      let id = catByName.get(cn.toLowerCase());
      if (!id) { id = await createCategory(cn); catByName.set(cn.toLowerCase(), id); newCats++; }
      if (!categoryIds.includes(id)) categoryIds.push(id);
    }
    const kindRaw = iKind >= 0 ? (r[iKind] ?? '').toLowerCase() : '';
    await saveItem({
      name,
      weight: num(r[iW]) ?? 0,
      notes: iNote >= 0 ? r[iNote]?.trim() || undefined : undefined,
      brand: iBrand >= 0 ? r[iBrand]?.trim() || undefined : undefined,
      volume: iVol >= 0 ? num(r[iVol]) : undefined,
      price: iPrice >= 0 ? num(r[iPrice]) : undefined,
      url: iUrl >= 0 ? r[iUrl]?.trim() || undefined : undefined,
      categoryIds,
      kind: /verbrauch|consum/.test(kindRaw) ? 'consumable' : 'gear',
    });
    existing.add(name.toLowerCase());
    added++;
  }
  return { added, skipped, newCats };
}

// ---------- Beispieldaten ----------

let seeding: Promise<void> | undefined;
/** Legt beim ersten Start Standardkategorien an (einmalig, auch bei doppeltem Aufruf) */
export function seedDefaults(): Promise<void> {
  return (seeding ??= seedDefaultsOnce());
}

async function seedDefaultsOnce() {
  await assignDefaultIcons();
  await migrateBagIcon();
  if ((await db.categories.count()) > 0 || (await db.settings.get('seeded'))) return;
  await db.settings.put({ key: 'seeded', value: true });
  const names = ['Tragen', 'Schlafen', 'Unterkunft', 'Kleidung', 'Küche', 'Wasser', 'Hygiene', 'Erste Hilfe', 'Elektronik', 'Navigation', 'Essen', 'Sonstiges'];
  await db.categories.bulkAdd(names.map((name, i) => ({ id: newId(), name, color: PALETTE[i % PALETTE.length], order: i, icon: DEFAULT_CATEGORY_ICONS[name.toLowerCase()] }) satisfies Category));
}

/** einmalig: bekannten Kategorien ohne Icon ein passendes Icon geben */
async function assignDefaultIcons() {
  if (await db.settings.get('catIcons')) return;
  await db.settings.put({ key: 'catIcons', value: true });
  const cats = await db.categories.toArray();
  const upd = cats.filter((c) => c.icon === undefined && DEFAULT_CATEGORY_ICONS[c.name.toLowerCase()])
    .map((c) => ({ key: c.id, changes: { icon: DEFAULT_CATEGORY_ICONS[c.name.toLowerCase()] } }));
  if (upd.length) await db.categories.bulkUpdate(upd);
}

/** einmalig: altes Rucksack-Icon durch „personal_bag“ ersetzen */
async function migrateBagIcon() {
  if (await db.settings.get('catIcons2')) return;
  await db.settings.put({ key: 'catIcons2', value: true });
  await db.categories.where('id').anyOf((await db.categories.toArray()).filter((c) => c.icon === 'backpack').map((c) => c.id)).modify({ icon: 'personal_bag' });
}

export async function seedExample() {
  await seedDefaults();
  const cats = await db.categories.toArray();
  const c = (n: string) => cats.find((x) => x.name === n)?.id;
  const ids = (...n: string[]) => n.map(c).filter((x): x is ID => !!x);
  const add = (name: string, weight: number, categoryIds: ID[], extra: Partial<Item> = {}) =>
    saveItem({ name, weight, categoryIds, kind: 'gear', ...extra });

  const pack = await add('Rucksack 45 l', 850, ids('Tragen'), { brand: 'Beispiel', volume: 45, asContainer: true });
  const daypack = await add('Tagesrucksack 20 l', 380, ids('Tragen'), { volume: 20 });
  const tent = await add('Zelt 1P', 1100, ids('Unterkunft', 'Schlafen'));
  const quilt = await add('Quilt 0 °C', 650, ids('Schlafen'));
  const mat = await add('Isomatte', 420, ids('Schlafen'));
  const stove = await add('Gaskocher', 85, ids('Küche'));
  const pot = await add('Topf 750 ml Titan', 105, ids('Küche'));
  const gas = await add('Gaskartusche 230 g', 360, ids('Küche'), { kind: 'consumable' });
  const filter = await add('Wasserfilter', 85, ids('Wasser'));
  const bottle = await add('Flasche 1 l', 35, ids('Wasser'));
  const rain = await add('Regenjacke', 300, ids('Kleidung'));
  const fleece = await add('Fleecejacke', 330, ids('Kleidung'));
  const shoes = await add('Trailrunner', 640, ids('Kleidung'));
  const shirt = await add('Funktionsshirt', 140, ids('Kleidung'));
  const lamp = await add('Stirnlampe', 75, ids('Elektronik', 'Navigation'));
  const pb = await add('Powerbank 10 Ah', 190, ids('Elektronik'));
  const phone = await add('Smartphone', 200, ids('Elektronik', 'Navigation'));
  const fa = await add('Erste-Hilfe-Set', 120, ids('Erste Hilfe'));
  const sun = await add('Sonnencreme 50 ml', 60, ids('Hygiene'), { kind: 'consumable' });
  const crampons = await add('Grödel', 380, ids('Sonstiges'));

  const big = await createTrip({ name: 'Beispiel: Fernwanderung', startDate: '2027-06-01', endDate: '2027-06-21', notes: 'Großreise mit zwei Etappen' });
  const conts = await db.containers.where('tripId').equals(big).toArray();
  const p = 'item:' + pack; // der Rucksack selbst ist Container (und steckt in sich selbst, damit sein Gewicht dort zählt)
  const w = conts.find((x) => x.kind === 'worn')!.id;
  const day = await saveContainer({ tripId: big, name: 'Tagesrucksack', kind: 'pack' });
  const rows: [ID, number, ID][] = [
    [pack, 1, p], [tent, 1, p], [quilt, 1, p], [mat, 1, p], [stove, 1, p], [pot, 1, p], [gas, 1, p], [filter, 1, p],
    [bottle, 2, p], [rain, 1, p], [fleece, 1, p], [shoes, 1, w], [shirt, 1, w], [lamp, 1, p], [pb, 1, p], [phone, 1, w],
    [fa, 1, p], [sun, 1, p], [daypack, 1, day],
  ];
  await db.tripItems.bulkAdd(rows.map(([itemId, qty, containerId]) => ({ id: newId(), tripId: big, itemId, qty, containerId })));
  await updateTrip(big, { food: { enabled: true, days: 4, persons: 1, kcalPerDay: 3200, kcalPerGram: 4.5, reservePct: 10, containerId: p } });

  const s1 = await createTrip({ name: 'Etappe 1: Mittelgebirge', parentId: big, startDate: '2027-06-01', endDate: '2027-06-08' });
  const s2 = await createTrip({ name: 'Etappe 2: Alpen', parentId: big, startDate: '2027-06-09', endDate: '2027-06-21' });
  await db.tripItems.add({ id: newId(), tripId: s2, itemId: crampons, qty: 1, containerId: p });
  await db.tripItems.add({ id: newId(), tripId: s1, itemId: daypack, qty: 1, removed: true });
  void s1;

  await copyTrip(big, { name: 'Vorlage: Mehrtagestour Sommer', isTemplate: true, startDate: undefined, endDate: undefined });
}
