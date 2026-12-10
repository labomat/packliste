import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo } from 'react';
import { db, type ID } from './db';
import { isOptional, containerWeightIgnored, computeWeights, itemContainers, descendantsOf, sortTemplates, itemChainIds, resolveEntries, rollupEntries, tripChain } from './logic';

/** Lädt alles, was die Trip-Ansichten brauchen, live aus der Datenbank */
export function useTripData(tripId: ID, inclOptional = true) {
  const raw = useLiveQuery(async () => {
    const trips = await db.trips.toArray();
    const tripsById = new Map(trips.map((t) => [t.id, t]));
    const chain = tripChain(tripId, tripsById);
    const ids = chain.map((t) => t.id);
    const [tripItems, containers, items, cats, packStates, bodyWeight] = await Promise.all([
      db.tripItems.where('tripId').anyOf(ids).toArray(),
      db.containers.where('tripId').anyOf(ids).toArray(),
      db.items.toArray(),
      db.categories.orderBy('order').toArray(),
      db.packStates.where('tripId').equals(tripId).toArray(),
      db.settings.get('bodyWeight'),
    ]);
    // „umgekehrt erben“: Gegenstände der Etappen (nur laden, wenn die Reise sie anzeigt)
    const descendants = chain[chain.length - 1]?.noRollup ? [] : descendantsOf(tripId, trips);
    const descIds = descendants.map((t) => t.id);
    const [descItems, descContainers] = descIds.length
      ? await Promise.all([db.tripItems.where('tripId').anyOf(descIds).toArray(), db.containers.where('tripId').anyOf(descIds).toArray()])
      : [[], []];
    const children = trips.filter((t) => t.parentId === tripId).sort((a, b) => (a.startDate ?? '').localeCompare(b.startDate ?? '') || a.createdAt - b.createdAt);
    const templates = sortTemplates(trips.filter((t) => t.isTemplate && t.id !== tripId));
    return { trips, chain, ids, tripItems, containers, items, cats, packStates, children, templates, descendants, descItems, descContainers, bodyWeight: bodyWeight?.value as number | undefined };
  }, [tripId]);

  return useMemo(() => {
    if (!raw) return undefined;
    const own = raw.chain[raw.chain.length - 1];
    if (!own || own.id !== tripId) return null;
    // Etappen ohne eigene Essen-/Wasserplanung übernehmen die der Reise
    const inherit = <K extends 'food' | 'water'>(k: K) => [...raw.chain].reverse().find((t) => t[k])?.[k];
    const trip = { ...own, food: inherit('food'), water: inherit('water') };
    const inheritedPlans = { food: !own.food && !!trip.food, water: !own.water && !!trip.water };
    let resolved = resolveEntries(itemChainIds(raw.chain), raw.tripItems);
    const itemsById = new Map(raw.items.map((i) => [i.id, i]));
    const catMap = new Map(raw.cats.map((c) => [c.id, c]));
    const order = new Map(raw.ids.map((id, i) => [id, i]));
    const stored = [...raw.containers].sort((a, b) => (order.get(a.tripId)! - order.get(b.tripId)!) || a.order - b.order);
    // Gegenstände aus den Etappen ergänzen (ohne Doppelungen, größte Menge)
    const rolledCount = (() => {
      if (!raw.descendants.length) return 0;
      const rolled = rollupEntries(
        resolved.entries, raw.descendants, new Map(raw.trips.map((t) => [t.id, t])), [...raw.tripItems, ...raw.descItems],
        new Map([...raw.containers, ...raw.descContainers].map((c) => [c.id, c])), stored,
      ).filter((e) => itemsById.has(e.itemId));
      resolved = { ...resolved, entries: [...resolved.entries, ...rolled] };
      return rolled.length;
    })();
    // Gegenstände mit „als Container nutzen“ zuerst, dann die eigenen (logischen) Container
    const byDefault = [...itemContainers(resolved.entries, itemsById, tripId), ...stored];
    // eigene Reihenfolge des Trips (sonst die der nächsten übergeordneten Reise); Unbekanntes behält seinen Platz dahinter
    const custom = [...raw.chain].reverse().find((t) => t.containerOrder?.length)?.containerOrder;
    const rank = new Map(custom?.map((id, i) => [id, i]));
    const containers = custom ? byDefault.map((c, i) => ({ c, i })).sort((a, b) => (rank.get(a.c.id) ?? 1e6 + a.i) - (rank.get(b.c.id) ?? 1e6 + b.i)).map((x) => x.c) : byDefault;
    const containersById = new Map(containers.map((c) => [c.id, c]));
    const packed = new Set(raw.packStates.map((p) => p.itemId));
    const weights = computeWeights(resolved.entries, itemsById, containersById, trip, inclOptional);
    /** zählt der Eintrag beim Gewicht mit? (optionale nur, wenn „inkl. optionale“ an ist) */
    const entryCounts = (e: { notes?: string; containerId?: ID }, cid: ID | undefined = e.containerId) =>
      (inclOptional || !isOptional(e)) && !containerWeightIgnored(cid, containersById, weights.nest);
    /** Anzeige in Container-/Gruppensummen: nur „optional“ blendet aus, ignorierte Container zeigen ihr Gewicht weiter */
    const entryShown = (e: { notes?: string }) => inclOptional || !isOptional(e);
    return { ...raw, trip, inheritedPlans, resolved, rolledCount, itemsById, catMap, containers, containersById, packed, weights, inclOptional, entryCounts, entryShown };
  }, [raw, tripId, inclOptional]);
}

export type TripData = NonNullable<ReturnType<typeof useTripData>>;
