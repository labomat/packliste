import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { addItemsToTrip, adoptEntry, deleteContainer, updateTrip, moveEntries, reorderCategories, removeEntries, removeEntry, resetEntry, restoreRemoved, saveContainer, updateEntry } from '../actions';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Container, type ContainerKind, type ID, type Trip } from '../db';
import { useDragSort, LuggageBadge, OthersBadge, RowCats, useCatsColumn, CatFilter, Empty, Menu, Modal, NumInput, SearchInput, type SortOption, type SortState } from '../components/ui';
import { CONTAINER_KIND_LABEL, canNestInto, containerWeightIgnored, shownWeight, isWeightIgnored, entryParts, fmtWeight, matchesFilter, sortItems, splitWorn, wornContainerId, type Entry, type SortKey } from '../logic';
import type { TripData } from '../useTripData';
import { usePersistentState } from '../usePersistentState';
import { ItemEditor } from './ItemEditor';
import { Icon, NOTE_PRESETS, noteClass, noteIcon } from '../icons';

export type Where = { pack: boolean; worn: boolean };
/** Sortierung in der Kompaktansicht (Icons in der Tab-Leiste) */
export type CompactSort = SortState<'name' | 'added' | 'weight'>;
export const TRIP_SORT_OPTIONS: readonly SortOption<CompactSort['key']>[] = [
  { key: 'name', icon: 'sort_by_alpha', label: 'Alphabetisch', asc: 'A–Z', desc: 'Z–A' },
  { key: 'added', icon: 'history', label: 'Zuletzt hinzugefügt', asc: 'älteste zuerst', desc: 'neueste zuerst', startDesc: true },
  { key: 'weight', icon: 'weight', label: 'Gewicht', asc: 'leichteste zuerst', desc: 'schwerste zuerst', startDesc: true },
];
export type PickerState = null | { containerId?: ID };

/** Sortierung der Packliste: wie Inventar, dazu „Zuletzt hinzugefügt“ (Zeitpunkt in der Liste) */
type ListSort = Exclude<SortKey, 'updated' | 'created'> | 'added';

/** Zeile der Liste: ein Eintrag oder – bei Aufteilung Körper/Rucksack in der Container-Ansicht – ein Teil davon */
type Row = Entry & { partQty: number; partCid?: ID; split: boolean; rowKey: string };
type Group = { key: string; title: string; sub?: string; color?: string; icon?: string; entries: Row[] };

export function TripListView({ data, compact, compactSort, where, picker, setPicker, selecting = false, onDoneSelecting, search, setSearch }: {
  data: TripData; compact?: boolean; /** Suchtext – liegt im Trip, weil das Feld beim Scrollen in die Gewichtsleiste wandert */ search: string; setSearch: (s: string) => void; compactSort: CompactSort; where: Where; picker: PickerState; setPicker: (p: PickerState) => void;
  /** Massenbearbeitung aktiv */
  selecting?: boolean; onDoneSelecting?: () => void;
}) {
  const { trip, resolved, itemsById, catMap, containers, containersById, cats } = data;
  const [groupBy, setGroupBy] = usePersistentState<'container' | 'category'>('trip.groupBy', 'container');
  const [sort, setSort] = usePersistentState<ListSort>('trip.sort', 'category');
  // eingeklappte Gruppen (pro Gerät): „Trip|Gruppierung|Gruppe“
  const [folded, setFolded] = usePersistentState<string[]>('trip.folded', []);
  const [catFilter, setCatFilter] = useState<ID[]>([]);
  const [contOpen, setContOpen] = useState(false);
  const [editItem, setEditItem] = useState<ID | null>(null);
  const [showRemoved, setShowRemoved] = useState(false);
  const [noteFor, setNoteFor] = useState<Entry | null>(null);
  // markierte Einträge (nach itemId); Auswahl endet → leeren
  const [sel, setSel] = useState<Set<ID>>(new Set());
  useEffect(() => { if (!selecting) setSel(new Set()); }, [selecting]);
  useEffect(() => {
    if (!selecting) return;
    const f = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.modal')) onDoneSelecting?.(); };
    window.addEventListener('keydown', f);
    return () => window.removeEventListener('keydown', f);
  }, [selecting, onDoneSelecting]);
  const toggleSel = (ids: ID[], on: boolean) => setSel((s) => {
    const n = new Set(s);
    for (const id of ids) { if (on) n.add(id); else n.delete(id); }
    return n;
  });

  // Kompakt: keine Suche/Filter, immer nach (erster) Kategorie gegliedert
  const effGroup = compact ? 'category' : groupBy;
  const wornId = wornContainerId(containers);
  // Container-Reihenfolge per Griff an der Gruppe – gilt nur für diesen Trip
  const contSort = useDragSort(containers.map((c) => c.id), (ids) => updateTrip(trip.id, { containerOrder: ids }));
  // Beim Ziehen (Container oder Gegenstand) sind alle Gruppen eingeklappt. Damit nichts springt, bleibt eine
  // Überschrift an ihrer Stelle: beim Einklappen die gezogene bzw. die Herkunft, beim Ausklappen die zuletzt berührte.
  const anchor = useRef<{ id: string; top: number; was: boolean } | null>(null);
  const groupEl = (id: string) => document.querySelector<HTMLElement>(`.group[data-drop-cid="${CSS.escape(id)}"]`);
  const startContDrag = (ev: React.PointerEvent, id: string) => {
    const el = (ev.currentTarget as HTMLElement).closest('.group');
    if (el) anchor.current = { id, top: el.getBoundingClientRect().top, was: false };
    contSort.start(ev, id);
  };
  const [itemDrag, setItemDrag] = useState<{ key: string; name: string; x: number; y: number; over?: string } | null>(null);
  const collapsed = !!contSort.dragId || !!itemDrag;
  useLayoutEffect(() => {
    const a = anchor.current;
    if (!a) return;
    const el = groupEl(a.id);
    if (el && a.was !== collapsed) window.scrollBy(0, el.getBoundingClientRect().top - a.top);
    a.was = collapsed;
    if (!collapsed) { anchor.current = null; return; }
    if (itemDrag?.over !== undefined) a.id = itemDrag.over;
    const cur = groupEl(a.id);
    if (cur) a.top = cur.getBoundingClientRect().top;
  });

  // Gegenstände per Ziehen in einen anderen Container (Maus: ziehen, Touch: kurz halten, dann ziehen)
  const startItemDrag = (ev: React.PointerEvent, e: Row, name: string) => {
    if (ev.button > 0 || (ev.target as HTMLElement).closest('button, a, input, select, textarea, summary, details, .entry-note')) return;
    const x0 = ev.clientX, y0 = ev.clientY, touch = ev.pointerType !== 'mouse';
    let active = false, over: string | undefined, px = x0, py = y0, raf = 0;
    const hit = () => {
      const cid = (document.elementFromPoint(px, py) as HTMLElement | null)?.closest<HTMLElement>('[data-drop-cid]')?.dataset.dropCid;
      return cid !== undefined && canNestInto(e.itemId, cid || undefined, nest) ? cid : undefined; // nicht in einen Container, der in ihm steckt
    };
    const begin = () => {
      active = true;
      if (touch) navigator.vibrate?.(15);
      document.body.classList.add('item-dragging'); window.getSelection()?.removeAllRanges();
      document.addEventListener('touchmove', block, { passive: false });
      window.addEventListener('contextmenu', noMenu, true);
      over = hit();
      // Überschrift der Herkunftsgruppe nach dem Einklappen unter den Finger/Zeiger holen
      anchor.current = { id: e.partCid && containersById.has(e.partCid) ? e.partCid : '', top: py - 20, was: false };
      setItemDrag({ key: e.rowKey, name, x: px, y: py, over });
      // am Rand automatisch scrollen
      const tick = () => {
        const edge = 70, d = py < edge ? -(edge - py) / 4 : py > innerHeight - edge ? (py - innerHeight + edge) / 4 : 0;
        if (d) { window.scrollBy(0, d); over = hit(); setItemDrag((s) => s && { ...s, over }); }
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    };
    const block = (t: TouchEvent) => t.preventDefault();
    const noMenu = (c: Event) => c.preventDefault();
    const timer = touch ? window.setTimeout(begin, 350) : 0;
    const move = (m: PointerEvent) => {
      px = m.clientX; py = m.clientY;
      if (!active) {
        const dist = Math.hypot(px - x0, py - y0);
        if (touch && dist > 8) cleanup(); // Finger bewegt sich → normales Scrollen
        else if (!touch && dist > 6) begin();
        return;
      }
      over = hit();
      setItemDrag((s) => s && { ...s, x: px, y: py, over });
    };
    const cleanup = () => {
      clearTimeout(timer); cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cleanup);
      document.removeEventListener('touchmove', block);
      window.removeEventListener('contextmenu', noMenu, true);
      document.body.classList.remove('item-dragging');
      setItemDrag(null);
    };
    const up = () => {
      const was = active, target = over;
      cleanup();
      if (!was) return;
      // den Klick nach dem Loslassen schlucken (würde sonst den Gegenstand öffnen)
      const swallow = (c: MouseEvent) => { c.stopPropagation(); c.preventDefault(); };
      window.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 50);
      if (target === undefined || target === (e.partCid ?? '') && !e.split) return;
      moveEntries(trip.id, [e], target || undefined, true);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cleanup);
  };
  const groups = useMemo<Group[]>(() => {
    // Ort-Filter (Rucksack/Körper) – bei aufgeteilten Einträgen reicht ein passender Teil
    const whereOk = (cid?: ID) => {
      if (where.pack && where.worn) return true;
      const kind = cid ? containersById.get(cid)?.kind : undefined;
      return kind === undefined ? false : kind === 'worn' ? where.worn : where.pack;
    };
    const entries = resolved.entries.filter((e) => {
      const it = itemsById.get(e.itemId);
      if (!it || !(compact || matchesFilter(it, search, catFilter, 'any'))) return false;
      return entryParts(e, wornId).some((p) => whereOk(p.containerId));
    });
    const qtyOf = new Map(entries.map((e) => [e.itemId, e.qty]));
    const byItem = new Map(entries.map((e) => [e.itemId, e]));
    // „Zuletzt hinzugefügt“: neueste zuerst, ältere Einträge ohne Zeitstempel danach alphabetisch
    const sorted = sortItems(entries.map((e) => itemsById.get(e.itemId)!), sort === 'added' ? 'name' : sort, catMap, (i) => qtyOf.get(i.id) ?? 1);
    if (sort === 'added') sorted.sort((a, b) => (byItem.get(b.id)!.addedAt ?? 0) - (byItem.get(a.id)!.addedAt ?? 0));
    let ordered = sorted.map((i) => byItem.get(i.id)!);
    if (compact) {
      const nameOf = (e: Entry) => itemsById.get(e.itemId)!.name;
      const val = (e: Entry) => compactSort.key === 'added' ? e.addedAt ?? 0 : (itemsById.get(e.itemId)!.weight * e.qty);
      const dir = compactSort.desc ? -1 : 1;
      ordered = [...entries].sort((a, b) => compactSort.key === 'name'
        ? dir * nameOf(a).localeCompare(nameOf(b), 'de')
        : dir * (val(a) - val(b)) || nameOf(a).localeCompare(nameOf(b), 'de'));
    }
    if (effGroup === 'container') {
      // aufgeteilte Einträge erscheinen in beiden Containern mit ihrer Teilmenge
      const rows: Row[] = ordered.flatMap((e) => entryParts(e, wornId)
        .filter((p) => whereOk(p.containerId))
        .map((p) => ({ ...e, partQty: p.qty, partCid: p.containerId, split: p.split, rowKey: e.itemId + '|' + (p.containerId ?? '') })));
      const gs: Group[] = containers.map((c) => ({
        key: c.id, title: c.name, sub: CONTAINER_KIND_LABEL[c.kind] + (c.capacityL ? ` · ${c.capacityL} l` : ''),
        entries: rows.filter((r) => r.partCid === c.id),
      }));
      const loose = rows.filter((r) => !r.partCid || !containersById.has(r.partCid));
      if (loose.length || containers.length === 0) gs.push({ key: '', title: 'Nicht zugeordnet', entries: loose });
      return gs;
    }
    const rows: Row[] = ordered.map((e) => ({ ...e, partQty: e.qty, partCid: e.containerId, split: splitWorn(e, wornId) > 0, rowKey: e.itemId }));
    const gs: Group[] = cats.map((c) => ({
      key: c.id, title: c.name, color: c.color, icon: c.icon,
      entries: rows.filter((e) => itemsById.get(e.itemId)!.categoryIds[0] === c.id),
    })).filter((g) => g.entries.length);
    const none = rows.filter((e) => !itemsById.get(e.itemId)!.categoryIds.length);
    if (none.length) gs.push({ key: '', title: 'Ohne Kategorie', entries: none });
    return gs;
  }, [resolved, itemsById, search, catFilter, sort, catMap, effGroup, compact, compactSort, where, containers, containersById, cats, wornId]);

  /** Ort-Icons: 'pack' = jeder Container außer „Am Körper“ */
  const kindOf = (e: Entry): 'pack' | 'worn' | undefined => {
    const c = e.containerId ? containersById.get(e.containerId) : undefined;
    return c ? (c.kind === 'worn' ? 'worn' : 'pack') : undefined;
  };
  // Ort-Icons wirken immer auf den ganzen Eintrag (eine Aufteilung wird dabei aufgehoben)
  const setWhereOf = async (e: Entry, k: 'pack' | 'worn') => {
    if (kindOf(e) === k && !splitWorn(e, wornId)) return updateEntry(trip.id, e, { containerId: undefined, wornQty: undefined }); // nochmal klicken = ohne Zuordnung
    const target = k === 'worn' ? containers.find((c) => c.kind === 'worn') : packFor(e);
    if (!target && k === 'pack') { alert('In dieser Liste gibt es noch keinen Rucksack. Füge über „Container“ einen hinzu.'); return; }
    const id = target?.id ?? await saveContainer({ tripId: trip.id, name: 'Am Körper', kind: 'worn' });
    await updateEntry(trip.id, e, { containerId: id, wornQty: undefined });
  };
  /** Standard-Rucksack für einen Eintrag: der größte Rucksack mit Literangabe, sonst der erste Rucksack/Container (nie der Gegenstand selbst) */
  const packFor = (e: Entry) => {
    const other = containers.filter((c) => c.fromItem !== e.itemId && c.kind !== 'worn' && canNestInto(e.itemId, c.id, nest));
    const liters = (c: Container) => c.capacityL ?? (/rucksack/i.test(c.name) ? Number(c.name.match(/(d+)/)?.[1] ?? 0) : 0);
    return [...other].sort((a, b) => liters(b) - liters(a))[0];
  };
  /** Behälter für den Rest einer Aufteilung: eigener Container, sonst der Standard-Rucksack */
  const restContainer = (e: Entry) =>
    (e.containerId && e.containerId !== wornId && containersById.has(e.containerId) ? containersById.get(e.containerId) : undefined) ?? packFor(e);
  /** n Stück am Körper, Rest im Rucksack/Container */
  const splitTo = async (e: Entry, n: number) => {
    if (!wornId) await saveContainer({ tripId: trip.id, name: 'Am Körper', kind: 'worn' });
    const cid = restContainer(e)?.id;
    if (!cid) { alert('In dieser Liste gibt es noch keinen Rucksack. Füge über „Container“ einen hinzu.'); return; }
    await updateEntry(trip.id, e, { containerId: cid, wornQty: n });
  };
  // Summen ohne Gegenstände, die jemand anderes trägt; die Zeile zeigt deren Gewicht durchgestrichen
  const nest = data.weights.nest;
  /** zusätzlich zur Gruppe: Gewicht verschachtelter Container + Hinweis */
  const nestedInfo = (cid: string) => {
    if (!cid) return undefined;
    const extra = (data.weights.byContainerTotal.get(cid) ?? 0) - (data.weights.byContainer.get(cid) ?? 0);
    const kids = containers.filter((c) => nest.parentOf.get(c.id) === cid && (data.weights.byContainerTotal.get(c.id) ?? 0) > 0);
    return { extra, kids, parent: nest.parentOf.get(cid), cyclic: nest.cyclic.has(cid) };
  };
  const weightOf = (e: Row) => (data.entryShown(e) ? shownWeight(itemsById.get(e.itemId)) * e.partQty : 0);
  // aus Etappen gesammelte Einträge lassen sich hier nicht bearbeiten → nicht auswählbar
  const visibleIds = groups.flatMap((g) => g.entries.filter((e) => !e.rolled).map((e) => e.itemId));
  const selected = resolved.entries.filter((e) => sel.has(e.itemId) && !e.rolled);
  const isStage = !!trip.parentId;
  // In Vorlagen: in welchen anderen Vorlagen steckt der Gegenstand schon? (Kürzel aus erstem und letztem Buchstaben)
  const otherTpls = useLiveQuery(async () => {
    if (!trip.isTemplate) return new Map<ID, Trip[]>();
    const tpls = (await db.trips.toArray()).filter((t) => t.isTemplate && t.id !== trip.id);
    const byId = new Map(tpls.map((t) => [t.id, t]));
    const m = new Map<ID, Trip[]>();
    for (const r of await db.tripItems.where('tripId').anyOf([...byId.keys()]).toArray()) {
      if (r.removed) continue;
      const l = m.get(r.itemId) ?? [];
      if (!l.includes(byId.get(r.tripId)!)) l.push(byId.get(r.tripId)!);
      m.set(r.itemId, l);
    }
    for (const l of m.values()) l.sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name, 'de'));
    return m;
  }, [trip.id, trip.isTemplate]);
  const listRef = useRef<HTMLElement>(null);
  useCatsColumn(listRef);

  const sortSelect = (
    <select value={sort} onChange={(e) => setSort(e.target.value as ListSort)} aria-label="Sortierung">
      <option value="category">Kategorie</option>
      <option value="name">Name A–Z</option>
      <option value="added">Zuletzt hinzugefügt</option>
      <option value="weight-desc">Schwerste zuerst</option>
      <option value="weight-asc">Leichteste zuerst</option>
    </select>
  );

  return (
    <section className={(compact ? 'compact' : '') + (collapsed ? ' collapsed' : '') || undefined} ref={listRef}>
      {itemDrag && <div className='drag-ghost' style={{ left: itemDrag.x, top: itemDrag.y }}>{itemDrag.name}<span className='muted small'>{itemDrag.over === undefined ? '' : ' → ' + (itemDrag.over ? containersById.get(itemDrag.over)?.name : 'nicht zugeordnet')}</span></div>}
      {!compact && <>
      <div className="toolbar">
        <SearchInput placeholder="In Liste suchen…" value={search} onChange={setSearch} className="grow list-search" />
        <select value={groupBy} onChange={(e) => setGroupBy(e.target.value as typeof groupBy)} aria-label="Gruppieren">
          <option value="container">nach Rucksack/Container</option>
          <option value="category">nach Kategorie</option>
        </select>
        {sortSelect}
        <button className="btn" onClick={() => setContOpen(true)}>Container</button>
        <button className="btn primary" onClick={() => setPicker({})}><Icon name="add" className="bold-plus" />Gegenstände</button>
      </div>
      <CatFilter cats={cats} value={catFilter} onChange={setCatFilter} onReorder={reorderCategories} />
      </>}


      {resolved.entries.length === 0 && (
        <Empty>Die Liste ist leer. Füge Gegenstände aus dem Inventar hinzu oder füge über ⋯ eine Vorlage ein.</Empty>
      )}

      {(effGroup === 'container'
        ? [...contSort.order.map((id) => groups.find((g) => g.key === id)).filter((g): g is Group => !!g), ...groups.filter((g) => !g.key)]
        : groups).map((g) => {
        const sum = g.entries.reduce((s, e) => s + weightOf(e), 0);
        const sortable = effGroup === 'container' && !!g.key && !selecting && containers.length > 1;
        // leere Gegenstands-Container (z. B. Rucksack) nicht als Gruppe zeigen – der Gegenstand selbst steht ja in der Liste
        const foldKey = trip.id + '|' + (compact ? 'compact' : effGroup) + '|' + g.key;
        const isFolded = folded.includes(foldKey);
        if (!g.entries.length && (compact || (containersById.get(g.key)?.fromItem && !itemDrag) || search || catFilter.length || !(where.pack && where.worn))) return null;
        return (
          <div key={g.key} className={'group' + (isFolded ? ' folded' : '') + (contSort.dragId === g.key ? ' dragging' : '') + (itemDrag?.over === g.key ? ' drop-target' : '')}
            data-sort-id={sortable ? g.key : undefined} data-drop-cid={effGroup === 'container' ? g.key : undefined}>
            <header className="group-head">
              {g.icon ? <Icon name={g.icon} className="group-icon" style={{ color: g.color }} /> : g.color && <span className="dot" style={{ background: g.color }} />}
              <h3>{g.title}</h3>
              {g.sub && <span className="muted small">{g.sub}</span>}
              {effGroup === 'container' && (() => {
                const n = nestedInfo(g.key);
                if (!n) return null;
                return <>
                  {n.parent && containersById.has(n.parent) && <span className="muted small nest-in" title="steckt in diesem Container – das Gewicht zählt dort mit">↳ in {containersById.get(n.parent)!.name}</span>}
                  {n.cyclic && <span className="badge warn" title="Dieser Container steckt über Umwege in sich selbst. Verschiebe einen der beteiligten Container woandershin.">Verschachtelung im Kreis</span>}
                </>;
              })()}
              <span className="spacer" />
              {g.entries.length > 0 && (
                <button type="button" className="icon-btn fold-btn" aria-expanded={!isFolded}
                  aria-label={`${g.title} ${isFolded ? 'aufklappen' : 'einklappen'}`} title={isFolded ? `Aufklappen (${g.entries.length} Einträge)` : 'Einklappen'}
                  onClick={() => setFolded(isFolded ? folded.filter((k) => k !== foldKey) : [...folded, foldKey])}><Icon name="keyboard_arrow_down" /></button>
              )}
              {sortable && (
                <button type="button" className="drag-handle sort-handle" aria-label={`${g.title} verschieben (Pfeiltasten)`} title="Ziehen zum Umsortieren (nur für diesen Trip)"
                  onPointerDown={(e) => startContDrag(e, g.key)} onKeyDown={(e) => contSort.keyMove(e, g.key)}><Icon name="height" /></button>
              )}
              {(() => {
                const n = effGroup === 'container' ? nestedInfo(g.key) : undefined;
                if (!n || n.extra <= 0) return <span className="group-weight">{fmtWeight(sum)}</span>;
                const where = n.kids.length === 1 ? n.kids[0].name : `${n.kids.length} Containern`;
                return <span className="group-weight" title={`direkt: ${fmtWeight(sum)} · inkl. ${fmtWeight(n.extra)} in ${where}`}>
                  {fmtWeight(sum + n.extra)}<span className="nest-extra">davon {fmtWeight(n.extra)} in {where}</span></span>;
              })()}
              {selecting && g.entries.some((e) => !e.rolled) && (() => {
                const own = g.entries.filter((e) => !e.rolled);
                const all = own.every((e) => sel.has(e.itemId));
                return <input type="checkbox" className="sel-box" checked={all} aria-label={`Alle in ${g.title} auswählen`}
                  ref={(el) => { if (el) el.indeterminate = !all && own.some((e) => sel.has(e.itemId)); }}
                  onChange={() => toggleSel(own.map((e) => e.itemId), !all)} />;
              })()}
              {!selecting && effGroup === 'container' && (
                <button className="icon-btn add-btn" onClick={() => setPicker({ containerId: g.key || undefined })} aria-label={`Zu ${g.title} hinzufügen`}><Icon name="add" /></button>
              )}
            </header>
            {g.entries.length === 0 ? <p className="muted small pad">leer</p> : (
              <ul className="rows">
                {g.entries.map((e) => {
                  const it = itemsById.get(e.itemId)!;
                  return (
                    <li key={e.rowKey} className={'row' + (e.inherited || e.rolled ? ' inherited' : '') + (selecting && !e.rolled ? ' selectable' : '') + (sel.has(e.itemId) ? ' selected' : '') + (it.asContainer ? ' is-container' + (it.ignoreWeight ? ' weight-ignored' : '') : '')}
                      onClick={selecting && !e.rolled ? () => toggleSel([e.itemId], !sel.has(e.itemId)) : undefined}
                      onPointerDown={effGroup === 'container' && !selecting && !e.rolled ? (ev) => startItemDrag(ev, e, (e.partQty > 1 ? e.partQty + '× ' : '') + it.name) : undefined}>
                      {selecting && (e.rolled ? <span className="sel-box" aria-hidden="true" style={{ width: 20 }} /> : <input type="checkbox" className="sel-box" checked={sel.has(e.itemId)} aria-label={`${it.name} auswählen`}
                        onClick={(ev) => ev.stopPropagation()} onChange={(ev) => toggleSel([e.itemId], ev.target.checked)} />)}
                      <div className="row-main" onClick={selecting ? undefined : () => setEditItem(it.id)} role="button">
                        <div className="row-title row-title-inline">
                          <span>{e.partQty > 1 && <strong>{e.partQty}× </strong>}{it.name}</span>
                          {e.split && effGroup === 'container' && <span className="badge" title={`insgesamt ${e.qty}×, aufgeteilt auf Körper und ${restContainer(e)?.name ?? 'Rucksack'}`}>von {e.qty}</span>}
                          {e.inherited && <span className="badge" title="aus übergeordneter Reise">geerbt</span>}
                          {e.rolled && <span className="badge rolled" title={'aus den Etappen: ' + e.rolled.join(', ')}>
                            {e.rolled.length === 1 ? 'aus ' + e.rolled[0] : `aus ${e.rolled.length} Etappen`}</span>}
                          {!e.inherited && e.inParent && <span className="badge warn" title="weicht von übergeordneter Reise ab">angepasst</span>}
                          {it.kind === 'consumable' && <span className="badge">Verbrauch</span>}
                          {otherTpls?.get(it.id)?.map((t) => <span key={t.id} className="badge tpl" title={'auch in Vorlage „' + t.name + '“'}>{tplAbbr(t.name)}</span>)}
                          <LuggageBadge value={it.luggage} />
                          <OthersBadge show={it.othersCarry} />
                        </div>
                        {(e.notes || it.brand) && (
                          <div className="row-sub">
                            {/* Bemerkung (Flagge) vor Marke/Modell in einer Zeile */}
                            {e.notes && (
                              <button type="button" className={'entry-note ' + noteClass(e.notes)} title={e.rolled ? 'Bemerkung aus der Etappe' : 'Bemerkung bearbeiten'}
                                onClick={(ev) => { ev.stopPropagation(); if (!selecting && !e.rolled) setNoteFor(e); }}>
                                <Icon name={noteIcon(e.notes)} /><span>{e.notes}</span>
                              </button>
                            )}
                            {it.brand && <span className="muted small">{it.brand}</span>}
                          </div>
                        )}
                      </div>
                      <div className="row-controls">
                        <span className={'row-weight' + (isWeightIgnored(it) || !data.entryCounts(e, e.partCid) ? ' not-counted' : '')} title={it.othersCarry ? 'trägt jemand anderes – zählt nicht mit' : isWeightIgnored(it) || containerWeightIgnored(e.partCid, data.containersById, data.weights.nest) ? 'Gewicht nicht berücksichtigt – zählt nicht mit' : !data.entryCounts(e, e.partCid) ? 'optional – zählt gerade nicht mit' : undefined}>{fmtWeight(it.weight * e.partQty)}</span>
                        {!compact && <div className="row-cats"><RowCats ids={it.categoryIds} catMap={catMap} /></div>}
                        {!selecting && e.rolled && <div className="where-row" aria-hidden="true" style={{ visibility: 'hidden' }}><span className="where-btn" /><span className="where-btn" /></div>}
                        {!selecting && e.rolled && (
                          <Menu>
                            <button onClick={() => setEditItem(it.id)}>Gegenstand bearbeiten</button>
                            <button onClick={() => adoptEntry(trip.id, e)}>In die Reise übernehmen</button>
                            <p className="muted small menu-note">Stammt aus {e.rolled.join(', ')}. Übernommen gehört er zur Reise und wird an alle Etappen vererbt.</p>
                          </Menu>
                        )}
                        {!selecting && !e.rolled && <>
                        <div className="where-row">
                          {(() => {
                            // aufgeteilt: beide Icons „halb-halb“ (schräg geteilt), mit Stückzahl
                            const n = splitWorn(e, wornId);
                            const packOn = kindOf(e) === 'pack', wornOn = n > 0 || kindOf(e) === 'worn';
                            const icon = (name: string) => n > 0
                              ? <span className="half-icon"><Icon name={name} /><Icon name={name} className="half-on" /></span>
                              : <Icon name={name} />;
                            const cls = (on: boolean) => 'where-btn' + (n > 0 ? ' half' : on ? ' on' : '');
                            return <>
                              <button type="button" className={cls(packOn)} aria-pressed={n > 0 ? 'mixed' : packOn}
                                title={n ? `${e.qty - n} im ${containersById.get(e.containerId!)?.name}` : packOn ? `im ${containersById.get(e.containerId!)?.name}` : 'in den Rucksack'}
                                onClick={() => setWhereOf(e, 'pack')}>{icon('personal_bag')}{n > 0 && <span className="where-n">{e.qty - n}</span>}</button>
                              <button type="button" className={cls(wornOn)} aria-pressed={n > 0 ? 'mixed' : wornOn}
                                title={n ? `${n} am Körper` : wornOn ? 'am Körper' : 'am Körper tragen'}
                                onClick={() => setWhereOf(e, 'worn')}>{icon('accessibility_new')}{n > 0 && <span className="where-n">{n}</span>}</button>
                            </>;
                          })()}
                        </div>
                        <Menu>
                          <button onClick={() => setEditItem(it.id)}>Gegenstand bearbeiten</button>
                          <button onClick={() => setNoteFor(e)}>{e.notes ? 'Bemerkung ändern…' : 'Bemerkung hinzufügen…'}</button>
                          {e.qty > 1 && <button onClick={() => updateEntry(trip.id, e, { qty: e.qty - 1 })}>Anzahl verringern ({e.qty - 1}×)</button>}
                          <button onClick={() => updateEntry(trip.id, e, { qty: e.qty + 1 })}>Anzahl erhöhen ({e.qty + 1}×)</button>
                          {containers.length > 2 && containers.filter((c) => c.id !== e.containerId && canNestInto(e.itemId, c.id, nest)).map((c) => (
                            <button key={c.id} onClick={() => updateEntry(trip.id, e, { containerId: c.id })}>{c.fromItem === e.itemId ? `In sich selbst – Gewicht zählt zu „${c.name}“` : `Zu „${c.name}“ verschieben`}</button>
                          ))}
                          {e.containerId && containersById.has(e.containerId) && (
                            <button onClick={() => updateEntry(trip.id, e, { containerId: undefined, wornQty: undefined })}>Aus „{containersById.get(e.containerId)!.name}“ entfernen</button>
                          )}
                          {e.qty > 1 && (() => {
                            // Aufteilen: n Stück am Körper, Rest im Rucksack/Container
                            const cur = splitWorn(e, wornId);
                            const rest = restContainer(e)?.name ?? 'Rucksack';
                            const opts = Array.from({ length: Math.min(e.qty - 1, 3) }, (_, i) => i + 1);
                            return <>
                              {opts.map((n) => (
                                <button key={'w' + n} onClick={() => splitTo(e, n)} aria-pressed={cur === n}>
                                  {cur === n ? '✓ ' : ''}{n} am Körper, {e.qty - n} in „{rest}“
                                </button>
                              ))}
                              {e.qty - 1 > 3 && (
                                <button onClick={() => {
                                  const v = Number(prompt(`Wie viele von ${e.qty} trägst du am Körper? (1–${e.qty - 1})`, String(cur || 1)));
                                  if (Number.isInteger(v) && v >= 1 && v < e.qty) splitTo(e, v);
                                }}>{cur > 3 ? `✓ ${cur} am Körper – ändern…` : 'Andere Anzahl am Körper…'}</button>
                              )}
                              {cur > 0 && <button onClick={() => updateEntry(trip.id, e, { wornQty: undefined })}>Aufteilung aufheben</button>}
                            </>;
                          })()}
                          {!e.inherited && e.inParent && <button onClick={() => resetEntry(e)}>Auf Reise-Wert zurücksetzen</button>}
                          <button className="danger-text" onClick={() => removeEntry(trip.id, e)}>
                            {e.inherited || e.inParent ? 'Für diese Etappe entfernen' : 'Aus Liste entfernen'}
                          </button>
                        </Menu>
                        </>}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        );
      })}

      {isStage && resolved.removed.length > 0 && (
        <div className="group removed">
          <button className="link" onClick={() => setShowRemoved(!showRemoved)}>
            <Icon name={showRemoved ? 'keyboard_arrow_down' : 'chevron_right'} /> {resolved.removed.length} geerbte(r) Gegenstand/Gegenstände in dieser Etappe ausgeblendet
          </button>
          {showRemoved && (
            <ul className="rows">
              {resolved.removed.map((r) => (
                <li key={r.ownId} className="row inherited">
                  <div className="row-main"><div className="row-title">{itemsById.get(r.itemId)?.name ?? '?'}</div></div>
                  <button className="btn small" onClick={() => restoreRemoved(r.ownId)}>Wiederherstellen</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {selecting && (
        <div className="bulk-bar" role="toolbar" aria-label="Auswahl bearbeiten">
          <div className="bulk-row">
          <span className="bulk-count">{selected.length} ausgewählt</span>
          <button type="button" className="btn small" onClick={() => toggleSel(visibleIds, selected.length < visibleIds.length)}>
            {visibleIds.length && visibleIds.every((id) => sel.has(id)) ? 'Keine' : 'Alle'}
          </button>
          <span className="spacer" />
          <button type="button" className="btn small primary bulk-done" onClick={onDoneSelecting}>Fertig</button>
          </div>
          <div className="bulk-row">
          <label className="bulk-move" title="Ausgewählte verschieben">
            <Icon name="move_item" />
            <select value="" disabled={!selected.length} aria-label="Ausgewählte zu … verschieben"
              onChange={async (ev) => {
                const v = ev.target.value;
                if (!v) return;
                const target = v === '-' ? undefined : v;
                const ok = selected.filter((e) => canNestInto(e.itemId, target, nest));
                if (ok.length < selected.length) alert(`${selected.length - ok.length} Container bleiben, wo sie sind – das Ziel steckt in ihnen.`);
                if (ok.length) await moveEntries(trip.id, ok, target, v === wornId || v === '-');
                setSel(new Set());
              }}>
              <option value="">Zu … verschieben</option>
              {containers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              <option value="-">Aus Container entfernen (nicht zugeordnet)</option>
            </select>
          </label>
          <button type="button" className="btn small danger-text" disabled={!selected.length} onClick={async () => {
            const n = selected.length;
            const hidden = selected.filter((e) => e.inherited || e.inParent).length;
            if (!confirm(`${n} ${n > 1 ? 'Gegenstände' : 'Gegenstand'} aus der Liste entfernen?` + (hidden ? ` ${hidden} davon stammen aus der Reise und werden nur für diese Etappe ausgeblendet.` : ''))) return;
            await removeEntries(trip.id, selected);
            setSel(new Set());
          }}><Icon name="delete" /> Entfernen</button>
          </div>
        </div>
      )}

      {picker && <ItemPicker data={data} initialContainer={picker.containerId} onClose={() => setPicker(null)} />}
      {contOpen && <ContainerManager data={data} onClose={() => setContOpen(false)} />}
      {editItem && <ItemEditor item={itemsById.get(editItem)} onClose={() => setEditItem(null)} />}
      {noteFor && <NoteDialog name={itemsById.get(noteFor.itemId)?.name ?? ''} entry={noteFor} isStage={isStage}
        onSave={(v) => updateEntry(trip.id, noteFor, { notes: v })} onClose={() => setNoteFor(null)} />}
    </section>
  );
}


/** Bemerkung (Flag) für einen Eintrag – gilt nur für diesen Trip */
function NoteDialog({ name, entry, isStage, onSave, onClose }: {
  name: string; entry: Entry; isStage: boolean; onSave: (v: string | undefined) => Promise<void>; onClose: () => void;
}) {
  const [text, setText] = useState(entry.notes ?? '');
  const save = async (v: string) => { await onSave(v.trim() || undefined); onClose(); };
  return (
    <Modal title={'Bemerkung: ' + name} onClose={onClose} footer={<>
      {entry.notes && <button className="btn danger-text" onClick={() => save('')}>Entfernen</button>}
      <span className="spacer" />
      <button className="btn" onClick={onClose}>Abbrechen</button>
      <button className="btn primary" onClick={() => save(text)}>Speichern</button>
    </>}>
      <form className="form" onSubmit={(ev) => { ev.preventDefault(); save(text); }}>
        <label className="field span2">
          <span>Bemerkung für diesen Trip</span>
          <textarea rows={2} value={text} onChange={(ev) => setText(ev.target.value)} autoFocus
            onKeyDown={(ev) => { if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); save(text); } }} />
        </label>
        <div className="note-suggest span2">
          {NOTE_PRESETS.map((p) => (
            <button key={p.text} type="button" className={'chip clickable note-' + p.key + (text.trim().toLowerCase() === p.text ? ' active' : '')} onClick={() => setText(p.text)}>
              <Icon name={p.icon} />{p.text}
            </button>
          ))}
        </div>
        {isStage && entry.inherited && <p className="muted small span2">Der Gegenstand ist von der Reise geerbt. Mit einer Bemerkung bekommt diese Etappe einen eigenen Eintrag (Menge und Container wie bisher).</p>}
        {!isStage && <p className="muted small span2">Etappen, die die Liste erben, zeigen die Bemerkung mit an.</p>}
      </form>
    </Modal>
  );
}

function ItemPicker({ data, initialContainer, onClose }: { data: TripData; initialContainer?: ID; onClose: () => void }) {
  const { items, cats, catMap, containers, resolved, trip } = data;
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState<ID[]>([]);
  const [selected, setSelected] = useState<Set<ID>>(new Set());
  const [containerId, setContainerId] = useState<ID>(initialContainer ?? containers.find((c) => c.kind === 'pack')?.id ?? '');
  const [creating, setCreating] = useState(false);
  const [sort, setSort] = usePersistentState<SortKey>('pick.sort', 'category');
  const present = new Set(resolved.entries.map((e) => e.itemId));
  // noch nicht in der Liste enthaltene Gegenstände zuerst
  const list = sortItems(items.filter((i) => !i.archived && matchesFilter(i, search, catFilter, 'any')), sort, catMap)
    .sort((a, b) => Number(present.has(a.id)) - Number(present.has(b.id)));
  const toggle = (id: ID) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const add = async () => {
    await addItemsToTrip(trip.id, [...selected], containerId || undefined);
    onClose();
  };
  return (
    <Modal title="Gegenstände hinzufügen" onClose={onClose} wide footer={
      <>
        <button className="btn" onClick={() => setCreating(true)}><Icon name="add" className="bold-plus" />Neu anlegen</button>
        <span className="spacer" />
        <select value={containerId} onChange={(e) => setContainerId(e.target.value)} aria-label="Ziel-Container">
          <option value="">– ohne Container –</option>
          {containers.map((c) => <option key={c.id} value={c.id}>in: {c.name}</option>)}
        </select>
        <button className="btn primary" onClick={add} disabled={!selected.size}>{selected.size} hinzufügen</button>
      </>
    }>
      <div className="toolbar">
        <SearchInput placeholder="Inventar durchsuchen…" value={search} onChange={setSearch} autoFocus className="grow" />
        <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="Sortierung">
          <option value="category">Kategorie</option>
          <option value="name">Name A–Z</option>
          <option value="created">Zuletzt hinzugefügt</option>
        </select>
      </div>
      <CatFilter cats={cats} value={catFilter} onChange={setCatFilter} />
      {items.length === 0 && <Empty>Das Inventar ist leer – lege zuerst Gegenstände an.</Empty>}
      <ul className="rows pick">
        {list.map((i) => {
          const inList = present.has(i.id);
          return (
            <li key={i.id} className={'row clickable' + (inList ? ' disabled' : '') + (selected.has(i.id) ? ' selected' : '') + (i.asContainer ? ' is-container' + (i.ignoreWeight ? ' weight-ignored' : '') : '')}
              onClick={() => !inList && toggle(i.id)}>
              <input type="checkbox" checked={inList || selected.has(i.id)} disabled={inList} readOnly tabIndex={-1} />
              <div className="row-main">
                <div className="row-title">{i.name} {inList && <span className="badge">schon in Liste</span>}</div>
                <div className="row-sub"><RowCats ids={i.categoryIds} catMap={catMap} /></div>
              </div>
              <span className="row-weight">{fmtWeight(i.weight)}</span>
            </li>
          );
        })}
      </ul>
      {creating && <ItemEditor onClose={() => setCreating(false)} onSaved={(id) => setSelected((s) => new Set(s).add(id))} />}
    </Modal>
  );
}

/** Schalter „Gewicht nicht berücksichtigen“ (durchgestrichenes Gewicht) */
function IgnoreWeightBtn({ active, onToggle }: { active: boolean; onToggle: () => void }) {
  const title = active ? 'Gewicht (inkl. Inhalt) wird nicht berücksichtigt – klicken zum Aufheben' : 'Gewicht nicht berücksichtigen (Container und Inhalt zählen nicht zum Gesamtgewicht)';
  return (
    <button type="button" className={'icon-btn ignore-weight' + (active ? ' on' : '')} aria-pressed={active} aria-label="Gewicht nicht berücksichtigen" title={title} onClick={onToggle}>
      <Icon name="weight_off" />
    </button>
  );
}

function ContainerManager({ data, onClose }: { data: TripData; onClose: () => void }) {
  const { trip, containers, weights, items, resolved } = data;
  const [name, setName] = useState('');
  // Gegenstände mit „als Container nutzen“, die noch nicht in der Liste sind
  const inList = new Set(resolved.entries.map((e) => e.itemId));
  const spare = items.filter((i) => i.asContainer && !i.archived && !inList.has(i.id)).sort((a, b) => a.name.localeCompare(b.name, 'de'));
  const [kind, setKind] = useState<ContainerKind>('pack');
  const own = (c: Container) => c.tripId === trip.id;
  const byId = new Map(containers.map((c) => [c.id, c]));
  // Reihenfolge gilt nur für diesen Trip (Etappen ohne eigene Reihenfolge übernehmen die der Reise)
  const sort = useDragSort(containers.map((c) => c.id), (ids) => updateTrip(trip.id, { containerOrder: ids }));
  return (
    <Modal title="Rucksäcke & Container" onClose={onClose} footer={<button className="btn primary" onClick={onClose}>Fertig</button>}>
      <p className="muted small">Reihenfolge per Ziehen am Griff ändern – sie gilt nur für diesen Trip. „Am Körper“-Container zählen nicht zum Rucksackgewicht. Gegenstände mit „Als Container nutzen“ (z. B. dein Rucksack) erscheinen hier automatisch, sobald sie in der Liste sind.</p>
      <ul className={'cat-list cont-list' + (sort.dragId ? ' sorting' : '')}>
        {sort.order.map((id) => byId.get(id)!).filter(Boolean).map((c) => (
          <li key={c.id} data-sort-id={c.id} className={sort.dragId === c.id ? 'dragging' : undefined}>
            {containers.length > 1 && (
              <button type="button" className="drag-handle" aria-label={`${c.name} verschieben (Pfeiltasten)`} title="Ziehen zum Umsortieren"
                onPointerDown={(e) => sort.start(e, c.id)} onKeyDown={(e) => sort.keyMove(e, c.id)}><Icon name="height" /></button>
            )}
            {c.fromItem ? (
              <>
                <span className="grow">{c.name} <span className="badge" title="Gegenstand aus dem Inventar – Name und Volumen dort ändern">Gegenstand</span></span>
                <span className="muted small nowrap">{c.capacityL ? c.capacityL + ' l' : ''}</span>
                <span className="muted small nowrap">{fmtWeight(weights.byContainerTotal.get(c.id) ?? 0)}</span>
                <IgnoreWeightBtn active={!!c.ignoreWeight} onToggle={() => db.items.update(c.fromItem!, { ignoreWeight: c.ignoreWeight ? undefined : true, updatedAt: Date.now() })} />
              </>
            ) : own(c) ? (
              <>
                <input defaultValue={c.name} onBlur={(e) => e.target.value.trim() && saveContainer({ ...c, name: e.target.value.trim() })} />
                <select value={c.kind} onChange={(e) => saveContainer({ ...c, kind: e.target.value as ContainerKind })}>
                  {Object.entries(CONTAINER_KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
                <NumInput value={c.capacityL} onChange={(v) => saveContainer({ ...c, capacityL: v })} suffix="l" min={0} />
                <span className="muted small nowrap">{fmtWeight(weights.byContainerTotal.get(c.id) ?? 0)}</span>
                <IgnoreWeightBtn active={!!c.ignoreWeight} onToggle={() => saveContainer({ ...c, ignoreWeight: c.ignoreWeight ? undefined : true })} />
                <button className="icon-btn" aria-label="löschen" onClick={() => confirm(`Container „${c.name}" löschen? Gegenstände bleiben in der Liste (nicht zugeordnet).`) && deleteContainer(c.id)}><Icon name="delete" /></button>
              </>
            ) : (
              <>
                <span className="grow">{c.name} <span className="badge">geerbt</span></span>
                <span className="muted small">{CONTAINER_KIND_LABEL[c.kind]}</span>
                <span className="muted small nowrap">{fmtWeight(weights.byContainerTotal.get(c.id) ?? 0)}</span>
                {c.ignoreWeight && <span className="icon-btn ignore-weight on" title="Gewicht wird nicht berücksichtigt (in der übergeordneten Reise festgelegt)"><Icon name="weight_off" /></span>}
              </>
            )}
          </li>
        ))}
      </ul>
      {spare.length > 0 && <>
        <p className="muted small">Aus dem Inventar in die Liste übernehmen und als Container nutzen:</p>
        <div className="chip-row">
          {spare.map((i) => (
            <button key={i.id} type="button" className="chip clickable add-chip" onClick={() => addItemsToTrip(trip.id, [i.id])}>
              <Icon name="add" className="bold-plus" />{i.name}
            </button>
          ))}
        </div>
      </>}
      <p className="muted small">Eigener Container (ohne Gegenstand):</p>
      <form className="inline" onSubmit={async (e) => {
        e.preventDefault();
        if (!name.trim()) return;
        await saveContainer({ tripId: trip.id, name: name.trim(), kind });
        setName('');
      }}>
        <input placeholder="z. B. Tagesrucksack, Lenkertasche" value={name} onChange={(e) => setName(e.target.value)} />
        <select value={kind} onChange={(e) => setKind(e.target.value as ContainerKind)}>
          {Object.entries(CONTAINER_KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <button className="btn" disabled={!name.trim()}>Hinzufügen</button>
      </form>
    </Modal>
  );
}

/** Vorlagen-Kürzel: erster und letzter Buchstabe des Namens (z. B. „Tagestour“ → „Tr“) */
function tplAbbr(name: string) {
  const l = name.match(/\p{L}/gu) ?? [];
  if (!l.length) return '?';
  return l[0]!.toUpperCase() + (l.length > 1 ? l[l.length - 1]!.toLowerCase() : '');
}
