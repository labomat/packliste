import { isItemContainerId, itemContainerId, type Category, type Container, type FoodPlan, type ID, type Item, type Trip, type TripItem, type WaterPlan } from './db';

// ---------- Formatierung ----------

const nf0 = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 });
const nf2 = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nf1 = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 });

export function fmtWeight(g: number): string {
  if (!isFinite(g)) return '–';
  if (Math.abs(g) < 1000) return `${nf0.format(g)} g`;
  return `${nf2.format(g / 1000)} kg`;
}

export const fmtNum = (n: number, digits = 1) =>
  digits === 0 ? nf0.format(n) : digits === 1 ? nf1.format(n) : nf2.format(n);

export function fmtDateRange(start?: string, end?: string): string {
  const f = (s: string) => new Date(s + 'T00:00:00').toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
  if (start && end) return `${f(start)} – ${f(end)}`;
  if (start) return `ab ${f(start)}`;
  if (end) return `bis ${f(end)}`;
  return '';
}

export function tripDays(trip: Trip): number | undefined {
  if (!trip.startDate || !trip.endDate) return undefined;
  const d = (Date.parse(trip.endDate) - Date.parse(trip.startDate)) / 86400000 + 1;
  return d > 0 ? Math.round(d) : undefined;
}

/** Akzeptiert "850", "850 g", "1,2 kg", "12 oz", "1.5lb" → Gramm */
export function parseWeight(input: string): number | undefined {
  const m = input.trim().toLowerCase().replace(',', '.').match(/^(-?\d*\.?\d+)\s*(g|kg|oz|lb|lbs)?$/);
  if (!m) return undefined;
  const v = parseFloat(m[1]);
  const unit = m[2] ?? 'g';
  const factor = unit === 'kg' ? 1000 : unit === 'oz' ? 28.3495 : unit.startsWith('lb') ? 453.592 : 1;
  return Math.round(v * factor * 10) / 10;
}

export function parseNum(input: string): number | undefined {
  const s = input.trim().replace(',', '.');
  if (s === '') return undefined;
  const v = Number(s);
  return isFinite(v) ? v : undefined;
}

// ---------- Vererbung (Großreise → Etappen) ----------

export interface Entry {
  itemId: ID;
  qty: number;
  containerId?: ID;
  notes?: string;
  /** stammt (unverändert) aus einer übergeordneten Reise */
  inherited: boolean;
  /** eigener Datensatz in diesem Trip (neu oder Überschreibung) */
  ownId?: ID;
  /** existiert auch in einer übergeordneten Reise */
  inParent: boolean;
  /** wann der Gegenstand in die Liste kam (Überschreibungen behalten den Wert der Reise) */
  addedAt?: number;
  /** davon am Körper (Rest im Container) */
  wornQty?: number;
  /** nur aus Etappen gesammelt (Namen der Etappen) – kein eigener Eintrag der Reise */
  rolled?: string[];
}

export interface Resolved {
  entries: Entry[];
  /** geerbte, in diesem Trip ausgeblendete Gegenstände */
  removed: { itemId: ID; ownId: ID }[];
}

/** chainIds: von der obersten Reise bis zum aktuellen Trip */
export function resolveEntries(chainIds: ID[], tripItems: TripItem[]): Resolved {
  const map = new Map<ID, Entry>();
  const removed: Resolved['removed'] = [];
  chainIds.forEach((tid, idx) => {
    const own = idx === chainIds.length - 1;
    for (const ti of tripItems) {
      if (ti.tripId !== tid) continue;
      const prev = map.get(ti.itemId);
      if (ti.removed) {
        map.delete(ti.itemId);
        if (own && prev) removed.push({ itemId: ti.itemId, ownId: ti.id });
        continue;
      }
      map.set(ti.itemId, {
        itemId: ti.itemId,
        qty: ti.qty,
        containerId: ti.containerId,
        notes: ti.notes,
        inherited: !own,
        ownId: own ? ti.id : undefined,
        inParent: own && !!prev,
        addedAt: prev?.addedAt ?? ti.addedAt,
        wornQty: ti.wornQty,
      });
    }
  });
  return { entries: [...map.values()], removed };
}

/**
 * „Umgekehrt erben“: Gegenstände aus allen Etappen (auch tieferen Ebenen), die die Reise selbst nicht hat.
 * Jeder Gegenstand nur einmal, mit der größten Menge; Container über den Namen zugeordnet.
 * Reine Ansicht – nichts davon wird gespeichert oder wieder an Etappen vererbt.
 */
export function rollupEntries(
  own: Entry[], descendants: Trip[], tripsById: Map<ID, Trip>, tripItems: TripItem[],
  allContainers: Map<ID, Container>, ownContainers: Container[],
): Entry[] {
  const have = new Set(own.map((e) => e.itemId));
  const acc = new Map<ID, Entry & { rolled: string[] }>();
  const mapContainer = (cid?: ID) => {
    if (!cid) return undefined;
    if (isItemContainerId(cid)) return cid;
    if (ownContainers.some((c) => c.id === cid)) return cid;
    const name = allContainers.get(cid)?.name.toLowerCase();
    return name ? ownContainers.find((c) => c.name.toLowerCase() === name)?.id : undefined;
  };
  for (const d of descendants) {
    for (const e of resolveEntries(itemChainIds(tripChain(d.id, tripsById)), tripItems).entries) {
      if (have.has(e.itemId)) continue;
      const prev = acc.get(e.itemId);
      if (!prev) {
        acc.set(e.itemId, { itemId: e.itemId, qty: e.qty, containerId: mapContainer(e.containerId), inherited: false, inParent: false, addedAt: e.addedAt, rolled: [d.name] });
      } else {
        if (!prev.rolled.includes(d.name)) prev.rolled.push(d.name);
        if (e.qty > prev.qty) { prev.qty = e.qty; prev.containerId = mapContainer(e.containerId); }
      }
    }
  }
  return [...acc.values()];
}

/** Vorlagen: manuell sortierte zuerst (nach order), danach neue/unsortierte alphabetisch */
export function sortTemplates<T extends Pick<Trip, 'name' | 'order'>>(ts: T[]): T[] {
  return [...ts].sort((a, b) =>
    a.order !== undefined && b.order !== undefined ? a.order - b.order
      : a.order !== undefined ? -1 : b.order !== undefined ? 1
        : a.name.localeCompare(b.name, 'de'));
}

/** alle Etappen unterhalb eines Trips (beliebig tief) */
export function descendantsOf(tripId: ID, trips: Trip[]): Trip[] {
  const out: Trip[] = [];
  const ids = new Set([tripId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const t of trips) if (t.parentId && ids.has(t.parentId) && !ids.has(t.id)) { ids.add(t.id); out.push(t); grew = true; }
  }
  return out;
}

/** Trips, deren Gegenstände in die Liste eingehen: ab der letzten Etappe, die nicht erbt */
export function itemChainIds(chain: Trip[]): ID[] {
  let from = 0;
  chain.forEach((t, i) => { if (i > 0 && t.noInherit) from = i; });
  return chain.slice(from).map((t) => t.id);
}

export function tripChain(tripId: ID, tripsById: Map<ID, Trip>): Trip[] {
  const chain: Trip[] = [];
  let t = tripsById.get(tripId);
  const seen = new Set<ID>();
  while (t && !seen.has(t.id)) {
    seen.add(t.id);
    chain.unshift(t);
    t = t.parentId ? tripsById.get(t.parentId) : undefined;
  }
  return chain;
}

// ---------- Aufteilung Körper / Container ----------

/** Container aus Gegenständen mit „als Container nutzen“, die in der Liste sind (Fassungsvermögen = Volumen) */
export function itemContainers(entries: { itemId: ID }[], itemsById: Map<ID, Item>, tripId: ID): Container[] {
  return entries
    .map((e) => itemsById.get(e.itemId))
    .filter((it): it is Item => !!it?.asContainer)
    .sort((a, b) => a.name.localeCompare(b.name, 'de'))
    .map((it, i) => ({ id: itemContainerId(it.id), tripId, name: it.name, kind: 'pack' as const, order: i - 1000, capacityL: it.volume, ignoreWeight: it.ignoreWeight || undefined, fromItem: it.id }));
}

/** erster Container „Am Körper“ */
export function wornContainerId(containers: Iterable<Container>): ID | undefined {
  for (const c of containers) if (c.kind === 'worn') return c.id;
  return undefined;
}

/** wirksame Zahl am Körper (nur bei echter Aufteilung, sonst 0) */
export function splitWorn(e: Entry, wornId: ID | undefined): number {
  const n = e.wornQty ?? 0;
  return wornId && n > 0 && n < e.qty && e.containerId !== wornId ? n : 0;
}

/** Teile eines Eintrags: aufgeteilt → [am Körper, Rest im Container], sonst ein Teil */
export function entryParts(e: Entry, wornId: ID | undefined): { containerId?: ID; qty: number; split: boolean }[] {
  const n = splitWorn(e, wornId);
  if (!n) return [{ containerId: e.containerId, qty: e.qty, split: false }];
  return [{ containerId: wornId, qty: n, split: true }, { containerId: e.containerId, qty: e.qty - n, split: true }];
}

// ---------- Essen & Wasser ----------

export const DEFAULT_FOOD: FoodPlan = { enabled: false, days: 3, persons: 1, kcalPerDay: 3000, kcalPerGram: 4.5, reservePct: 10 };
export const DEFAULT_WATER: WaterPlan = { enabled: false, litersPerHour: 0.5, hours: 4, heatFactor: 1, cookingL: 0, reserveL: 0.5 };

export function foodCalc(f: FoodPlan) {
  const kcalTotal = f.days * f.persons * f.kcalPerDay * (1 + f.reservePct / 100);
  const startG = f.kcalPerGram > 0 ? kcalTotal / f.kcalPerGram : 0;
  const perDayG = f.days > 0 ? startG / f.days : 0;
  // Ø getragen: Essen nimmt linear ab, Reserve bleibt
  const reserveG = startG - startG / (1 + f.reservePct / 100);
  const avgG = (startG - reserveG) / 2 + reserveG;
  return { kcalTotal, startG, perDayG, avgG };
}

export function waterCalc(w: WaterPlan) {
  const drinkL = w.litersPerHour * w.hours * w.heatFactor;
  const totalL = drinkL + w.cookingL + w.reserveL;
  return { drinkL, totalL, grams: totalL * 1000 };
}

// ---------- Gewichte ----------

/** Gegenstand zählt nicht zum Gewicht: jemand anderes trägt ihn, oder Container mit „Gewicht nicht berücksichtigen“ */
export const isWeightIgnored = (it?: Item) => !!it && (!!it.othersCarry || (!!it.asContainer && !!it.ignoreWeight));
/** Gewicht pro Stück, das in Summen zählt – 0, wenn es nicht mitzählt */
export const countedWeight = (it?: Item) => (it && !isWeightIgnored(it) ? it.weight : 0);
/** Gewicht pro Stück für Container-/Gruppenanzeigen: wie countedWeight, aber Container mit „Gewicht nicht berücksichtigen“ zeigen ihr Gewicht trotzdem */
export const shownWeight = (it?: Item) => (it && !it.othersCarry ? it.weight : 0);
/** Eintrag, dessen Bemerkung mit „optional“ beginnt (auch „optional, nur bei Regen“) */
export const isOptional = (e: { notes?: string }) => /^optional(?![a-zäöüß])/i.test((e.notes ?? '').trim());

export interface WeightSummary {
  base: number;
  worn: number;
  consumable: number;
  food: number;
  water: number;
  total: number;
  /** auf dem Rücken / im Gepäck (alles außer am Körper) */
  carried: number;
  count: number;
  byContainer: Map<ID | '', number>;
  /** wie byContainer, aber inkl. Inhalt verschachtelter Container (über alle Ebenen) */
  byContainerTotal: Map<ID | '', number>;
  /** Verschachtelung der Container */
  nest: Nesting;
  /** Mehrfachzuordnung: ein Gegenstand zählt in jeder seiner Kategorien */
  byCategory: Map<ID | '', number>;
}

export interface Nesting {
  /** Container → Container, in dem er steckt */
  parentOf: Map<ID, ID>;
  /** übergeordnete Container, innerster zuerst (bricht bei Kreisen ab) */
  ancestors: (cid: ID) => ID[];
  /** Container, die (über Umwege) in sich selbst stecken – Widerspruch, z. B. nach gleichzeitigen Änderungen */
  cyclic: Set<ID>;
}

/**
 * Verschachtelung: Ein Gegenstands-Container steckt dort, wo sein eigener Eintrag liegt.
 * Es gibt keine zweite Angabe dafür – „in sich selbst“ heißt oberste Ebene.
 */
export function containerNesting(entries: { itemId: ID; containerId?: ID }[], containersById: Map<ID, Container>): Nesting {
  const parentOf = new Map<ID, ID>();
  for (const e of entries) {
    const cid = itemContainerId(e.itemId);
    if (!containersById.has(cid) || !e.containerId || e.containerId === cid || !containersById.has(e.containerId)) continue;
    parentOf.set(cid, e.containerId);
  }
  const ancestors = (cid: ID) => {
    const out: ID[] = []; const seen = new Set([cid]);
    for (let p = parentOf.get(cid); p && !seen.has(p); p = parentOf.get(p)) { out.push(p); seen.add(p); }
    return out;
  };
  const cyclic = new Set<ID>();
  for (const cid of parentOf.keys()) {
    const seen = new Set<ID>();
    for (let p = parentOf.get(cid); p && !seen.has(p); p = parentOf.get(p)) { if (p === cid) { cyclic.add(cid); break; } seen.add(p); }
  }
  return { parentOf, ancestors, cyclic };
}

/** Darf der Eintrag nach target? Nicht, wenn er selbst ein Container ist und target (über Umwege) in ihm steckt. */
export function canNestInto(itemId: ID, target: ID | undefined, nest: Nesting): boolean {
  if (!target) return true;
  const own = itemContainerId(itemId);
  if (target === own) return true; // „in sich selbst“ = oberste Ebene
  return !nest.ancestors(target).includes(own);
}

/** Zählt der Inhalt dieses Containers nicht mit? Gilt auch, wenn ein übergeordneter Container so markiert ist. */
export function containerWeightIgnored(cid: ID | undefined, containersById: Map<ID, Container>, nest: Nesting): boolean {
  if (!cid) return false;
  return !!containersById.get(cid)?.ignoreWeight || nest.ancestors(cid).some((a) => containersById.get(a)?.ignoreWeight);
}

export function computeWeights(
  entries: Entry[],
  itemsById: Map<ID, Item>,
  containersById: Map<ID, Container>,
  trip?: Trip,
  /** false: als optional markierte Einträge zählen nicht mit */
  inclOptional = true,
): WeightSummary {
  const s: WeightSummary = {
    base: 0, worn: 0, consumable: 0, food: 0, water: 0, total: 0, carried: 0, count: 0,
    byContainer: new Map(), byCategory: new Map(), byContainerTotal: new Map(), nest: containerNesting(entries, containersById),
  };
  const addTo = <K,>(m: Map<K, number>, k: K, v: number) => m.set(k, (m.get(k) ?? 0) + v);
  const wornId = wornContainerId(containersById.values());

  for (const e of entries) {
    const item = itemsById.get(e.itemId);
    if (!item || (!inclOptional && isOptional(e))) continue;
    s.count += e.qty;
    // aufgeteilte Einträge: getragene Stücke zählen „am Körper“, der Rest im Container
    for (const p of entryParts(e, wornId)) {
      // w: zählt in den Summen; shown: Anzeige je Container (ignorierte Container zeigen ihr Gewicht trotzdem)
      const w = containerWeightIgnored(p.containerId, containersById, s.nest) ? 0 : countedWeight(item) * p.qty;
      const c = p.containerId ? containersById.get(p.containerId) : undefined;
      if (c?.kind === 'worn') s.worn += w;
      else if (item.kind === 'consumable') s.consumable += w;
      else s.base += w;
      addTo(s.byContainer, c ? c.id : '', shownWeight(item) * p.qty);
      if (item.categoryIds.length === 0) addTo(s.byCategory, '', w);
      for (const cid of item.categoryIds) addTo(s.byCategory, cid, w);
    }
  }
  if (trip?.food?.enabled) {
    const fc = trip.food.containerId && containersById.has(trip.food.containerId) ? trip.food.containerId : '';
    const food = foodCalc(trip.food).startG;
    s.food = containerWeightIgnored(fc, containersById, s.nest) ? 0 : food;
    addTo(s.byContainer, fc, food);
  }
  if (trip?.water?.enabled) {
    const wc = trip.water.containerId && containersById.has(trip.water.containerId) ? trip.water.containerId : '';
    const water = waterCalc(trip.water).grams;
    s.water = containerWeightIgnored(wc, containersById, s.nest) ? 0 : water;
    addTo(s.byContainer, wc, water);
  }
  s.total = s.base + s.worn + s.consumable + s.food + s.water;
  s.carried = s.total - s.worn;
  // Gewicht jedes Containers auch allen übergeordneten zurechnen (Anzeige; Gesamtgewicht bleibt unverändert)
  for (const [cid, w] of s.byContainer) {
    addTo(s.byContainerTotal, cid, w);
    if (cid) for (const a of s.nest.ancestors(cid)) addTo(s.byContainerTotal, a, w);
  }
  return s;
}

// ---------- Sortieren / Filtern ----------

export type SortKey = 'name' | 'weight-desc' | 'weight-asc' | 'category' | 'updated' | 'created';

export function sortItems(items: Item[], key: SortKey, cats: Map<ID, Category>, qty?: (i: Item) => number): Item[] {
  const q = qty ?? (() => 1);
  const catName = (i: Item) => (i.categoryIds.length ? cats.get(i.categoryIds[0])?.name ?? '' : '￿');
  const arr = [...items];
  const byName = (a: Item, b: Item) => a.name.localeCompare(b.name, 'de');
  switch (key) {
    case 'weight-desc': return arr.sort((a, b) => b.weight * q(b) - a.weight * q(a) || byName(a, b));
    case 'weight-asc': return arr.sort((a, b) => a.weight * q(a) - b.weight * q(b) || byName(a, b));
    case 'category': return arr.sort((a, b) => catName(a).localeCompare(catName(b), 'de') || byName(a, b));
    case 'updated': return arr.sort((a, b) => b.updatedAt - a.updatedAt);
    case 'created': return arr.sort((a, b) => b.createdAt - a.createdAt);
    default: return arr.sort(byName);
  }
}

export function matchesFilter(item: Item, search: string, catFilter: ID[], catMode: 'any' | 'all'): boolean {
  if (search) {
    const s = search.toLowerCase();
    if (!item.name.toLowerCase().includes(s) && !(item.brand ?? '').toLowerCase().includes(s) && !(item.notes ?? '').toLowerCase().includes(s)) return false;
  }
  if (catFilter.length) {
    const has = (c: ID) => (c === '' ? item.categoryIds.length === 0 : item.categoryIds.includes(c));
    if (catMode === 'all' ? !catFilter.every(has) : !catFilter.some(has)) return false;
  }
  return true;
}

export const CONTAINER_KIND_LABEL = { pack: 'Rucksack/Tasche', worn: 'Am Körper', other: 'Sonstiges' } as const;

export const PALETTE = ['#2f6f5e', '#c2410c', '#1d4ed8', '#a21caf', '#b45309', '#0f766e', '#be123c', '#4d7c0f', '#6d28d9', '#0369a1', '#78716c', '#ca8a04'];
