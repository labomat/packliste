import { useLiveQuery } from 'dexie-react-hooks';
import { Fragment, useMemo, useRef, useState } from 'react';
import { createCategory, deleteCategory, moveCategory, reorderCategories } from '../actions';
import { db, type Item, type Trip } from '../db';
import { LuggageBadge, OthersBadge, RowCats, useCatsColumn, CatFilter, Empty, IconGrid, SearchInput, Modal, SortIcons, type SortOption, type SortState } from '../components/ui';
import { Icon } from '../icons';
import { countedWeight, isWeightIgnored, fmtWeight, matchesFilter, PALETTE, resolveEntries, sortItems, tripChain, type SortKey } from '../logic';
import { ItemEditor } from './ItemEditor';
import { PhotoThumb } from '../components/Photo';
import { usePhotosEnabled } from '../photos';
import { TEMPLATES_COUNT, useBoolSetting } from '../settings';
import { SendToTrip } from './SendToTrip';
import { usePersistentState } from '../usePersistentState';

type InvSort = SortState<'name' | 'updated' | 'weight'>;
const INV_SORT_OPTIONS: readonly SortOption<InvSort['key']>[] = [
  { key: 'name', icon: 'sort_by_alpha', label: 'Alphabetisch', asc: 'A–Z', desc: 'Z–A' },
  { key: 'updated', icon: 'history', label: 'Zuletzt geändert', asc: 'älteste zuerst', desc: 'neueste zuerst', startDesc: true },
  { key: 'weight', icon: 'weight', label: 'Gewicht', asc: 'leichteste zuerst', desc: 'schwerste zuerst', startDesc: true },
];

export function InventoryPage() {
  const items = useLiveQuery(() => db.items.toArray(), []);
  const cats = useLiveQuery(() => db.categories.orderBy('order').toArray(), []) ?? [];
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = usePersistentState<string[]>('inv.cats', []);
  const [catMode, setCatMode] = usePersistentState<'any' | 'all'>('inv.catMode', 'any');
  const [sort, setSort] = usePersistentState<SortKey>('inv.sort', 'name');
  const [kind, setKind] = usePersistentState<'all' | 'gear' | 'consumable'>('inv.kind', 'all');
  const [compact, setCompact] = usePersistentState<boolean>('inv.compact', false);
  const [csort, setCsort] = usePersistentState<InvSort>('inv.csort', { key: 'name', desc: false });
  const [showArchived, setShowArchived] = usePersistentState<boolean>('inv.archived', false);
  const [onlyUnused, setOnlyUnused] = usePersistentState<boolean>('inv.unused', false);
  const [editing, setEditing] = useState<Item | 'new' | null>(null);
  const [catsOpen, setCatsOpen] = useState(false);
  const [sending, setSending] = useState<Item | null>(null);
  // in wie vielen Trips/Vorlagen der Gegenstand (sichtbar) enthalten ist – inkl. Vererbung an Etappen;
  // inTrips zählt nur echte Listen (ohne Vorlagen und deren Etappen) für „Nur ungenutzte“
  const usageAll = useLiveQuery(async () => {
    const trips = await db.trips.toArray();
    const byId = new Map(trips.map((x) => [x.id, x]));
    const all = await db.tripItems.toArray();
    const m = new Map<string, Trip[]>();
    const inTrips = new Map<string, number>();
    // Reihenfolge der Anzeige: echte Trips vor Vorlagen, dann nach Startdatum, dann Name
    const ordered = trips.map((t) => ({ t, chain: tripChain(t.id, byId) }))
      .map((x) => ({ ...x, template: x.chain.some((c) => c.isTemplate) }))
      .sort((a, b) => Number(a.template) - Number(b.template)
        || (a.t.startDate ?? '9999').localeCompare(b.t.startDate ?? '9999')
        || a.t.name.localeCompare(b.t.name, 'de'));
    for (const { t, chain, template } of ordered) {
      const ids = chain.map((x) => x.id);
      for (const e of resolveEntries(ids, all.filter((r) => ids.includes(r.tripId))).entries) {
        const l = m.get(e.itemId);
        if (l) l.push(t); else m.set(e.itemId, [t]);
        if (!template) inTrips.set(e.itemId, (inTrips.get(e.itemId) ?? 0) + 1);
      }
    }
    return { m, inTrips };
  }, []);
  const usage = usageAll?.m;
  const templatesCount = useBoolSetting(TEMPLATES_COUNT, true);
  const used = usageAll && (templatesCount ? usageAll.m : usageAll.inTrips) as Map<string, unknown> | undefined;
  const catMap = useMemo(() => new Map(cats.map((c) => [c.id, c])), [cats]);

  const list = useMemo(() => {
    if (!items) return [];
    let visible = showArchived ? items : items.filter((i) => !i.archived);
    // nur Gegenstände, die in keiner Liste stecken (Trips, Etappen, Vorlagen)
    if (onlyUnused && used) visible = visible.filter((i) => !used.get(i.id));
    // Kompakt: ohne Suche/Filter, gewählte Sortierung innerhalb der Kategorie-Abschnitte
    if (compact) {
      const dir = csort.desc ? -1 : 1;
      const byName = (a: Item, b: Item) => a.name.localeCompare(b.name, 'de');
      return [...visible].sort((a, b) => csort.key === 'name' ? dir * byName(a, b)
        : dir * (csort.key === 'updated' ? a.updatedAt - b.updatedAt : a.weight - b.weight) || byName(a, b));
    }
    const f = visible.filter((i) => matchesFilter(i, search, catFilter, catMode) && (kind === 'all' || i.kind === kind));
    return sortItems(f, sort, catMap);
  }, [items, search, catFilter, catMode, sort, kind, catMap, compact, csort, showArchived, onlyUnused, used]);

  /** Kompakt: Abschnitte nach (erster) Kategorie */
  const groups = useMemo(() => {
    if (!compact) return [];
    const gs = cats.map((c) => ({ key: c.id, title: c.name, color: c.color as string | undefined, icon: c.icon, items: list.filter((i) => i.categoryIds[0] === c.id) }));
    const none = list.filter((i) => !i.categoryIds.length || !catMap.has(i.categoryIds[0]));
    if (none.length) gs.push({ key: '', title: 'Ohne Kategorie', color: undefined, icon: undefined, items: none });
    return gs.filter((g) => g.items.length);
  }, [compact, cats, list, catMap]);

  // Vorschau-Spalte nur, wenn überhaupt ein Gegenstand ein Foto hat
  const photosOn = usePhotosEnabled();
  const hasPhotos = photosOn && list.some((i) => i.photo);
  const archivedCount = items?.filter((i) => i.archived).length ?? 0;
  const unusedCount = used ? (items?.filter((i) => (showArchived || !i.archived) && !used.get(i.id)).length ?? 0) : 0;
  const total = list.reduce((s, i) => s + countedWeight(i), 0);

  const renderRow = (i: Item) => (
    <li key={i.id} className={'row clickable' + (i.archived ? ' archived' : '') + (i.asContainer ? ' is-container' + (i.ignoreWeight ? ' weight-ignored' : '') : '')} title={i.asContainer ? 'Als Container nutzbar' : undefined} onClick={() => setEditing(i)}>
      {!compact && hasPhotos && (i.photo ? <PhotoThumb id={i.photo} className="row-photo" /> : <span className="row-photo" aria-hidden="true" />)}
      <div className="row-main">
        <div className="row-title row-title-inline">
          <span>{i.name}</span>
          {i.kind === 'consumable' && <span className="badge">Verbrauch</span>}
          <LuggageBadge value={i.luggage} /><OthersBadge show={i.othersCarry} />
          {i.archived && <span className="badge">archiviert</span>}
        </div>
        {i.brand && <div className="row-sub"><span className="muted small">{i.brand}</span></div>}
      </div>
      <div className="row-controls">
        <div className={'row-weight' + (isWeightIgnored(i) ? ' not-counted' : '')}>{fmtWeight(i.weight)}</div>
        {!compact && <div className="row-cats"><RowCats ids={i.categoryIds} catMap={catMap} /></div>}
        {(() => {
          const lists = usage?.get(i.id) ?? [];
          const label = (t: Trip) => t.shortName || t.name;
          return (
            <button
              type="button"
              className={'list-btn' + (lists.length ? '' : ' none')}
              title={lists.length ? 'In: ' + lists.map((t) => t.name).join(', ') : 'In eine Liste schicken'}
              onClick={(e) => { e.stopPropagation(); setSending(i); }}
            >
              {lists.length === 0 ? <><Icon name="add" className="bold-plus" />Liste</>
                : lists.length <= 2 ? <span className="list-names">{lists.map(label).join(', ')}</span>
                : <><span className="list-names">{label(lists[0])}</span><span className="list-more">+{lists.length - 1}</span></>}
            </button>
          );
        })()}
      </div>
    </li>
  );

  const pageRef = useRef<HTMLDivElement>(null);
  useCatsColumn(pageRef);

  return (
    <div className={'page' + (compact ? ' compact' : '')} ref={pageRef}>
      <header className="page-head">
        <h1>Inventar</h1>
        <div className="actions">
          {compact && <div className="hide-narrow"><SortIcons value={csort} onChange={setCsort} options={INV_SORT_OPTIONS} /></div>}
          <button className="btn" onClick={() => setCatsOpen(true)}>Kategorien</button>
          {compact
            ? <button className="btn primary icon-only" onClick={() => setEditing('new')} aria-label="Gegenstand anlegen" title="Gegenstand anlegen"><Icon name="add" /></button>
            : <button className="btn primary" onClick={() => setEditing('new')}><Icon name="add" className="bold-plus" />Gegenstand</button>}
          <label className="switch" title="Kompakte Darstellung: ohne Suche und Filter, nach Kategorien gegliedert">
            <input type="checkbox" role="switch" checked={compact} onChange={(e) => setCompact(e.target.checked)} />
            <span className="switch-track" aria-hidden="true" />
            <span>Kompakt</span>
          </label>
        </div>
      </header>

      {!compact && <>
      <div className="toolbar">
        <SearchInput placeholder="Suchen…" value={search} onChange={setSearch} className="grow" />
        <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} aria-label="Art">
          <option value="all">Alle Arten</option>
          <option value="gear">Ausrüstung</option>
          <option value="consumable">Verbrauch</option>
        </select>
        <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="Sortierung">
          <option value="name">Name A–Z</option>
          <option value="weight-desc">Schwerste zuerst</option>
          <option value="weight-asc">Leichteste zuerst</option>
          <option value="category">Kategorie</option>
          <option value="updated">Zuletzt geändert</option>
        </select>
      </div>
      <CatFilter cats={cats} value={catFilter} onChange={setCatFilter} mode={catMode} onMode={setCatMode} withNone onReorder={reorderCategories} />
      </>}

      <div className="inv-meta">
        <p className="muted small">{list.length} Gegenstände · zusammen {fmtWeight(total)}</p>
        {/* schmale Bildschirme: Sortier-Icons hier statt im Kopf, damit der Kopf einzeilig bleibt */}
        {compact && <div className="only-narrow"><SortIcons value={csort} onChange={setCsort} options={INV_SORT_OPTIONS} /></div>}
        {(unusedCount > 0 || onlyUnused || archivedCount > 0) && <div className="inv-toggles">
        {(unusedCount > 0 || onlyUnused) && (
          <label className="toggle small" title={templatesCount ? 'Gegenstände, die in keinem Trip, keiner Etappe und keiner Vorlage stecken' : 'Gegenstände, die in keinem Trip und keiner Etappe stecken (Vorlagen zählen nicht)'}>
            <input type="checkbox" checked={onlyUnused} onChange={(e) => setOnlyUnused(e.target.checked)} />
            Nur ungenutzte ({unusedCount})
          </label>
        )}
        {archivedCount > 0 && (
          <label className="toggle small">
            <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
            Archivierte zeigen ({archivedCount})
          </label>
        )}
        </div>}
      </div>

      {items && items.length === 0 ? (
        <Empty>
          Noch nichts im Inventar. Lege deinen ersten Gegenstand an oder lade unter <a href="#/settings">Einstellungen</a> Beispieldaten bzw. einen LighterPack-Export.
        </Empty>
      ) : compact ? (
        groups.map((g) => (
          <div key={g.key} className="group">
            <header className="group-head">
              {g.icon ? <Icon name={g.icon} className="group-icon" style={{ color: g.color }} /> : g.color && <span className="dot" style={{ background: g.color }} />}
              <h3>{g.title}</h3>
              <span className="spacer" />
              <span className="group-weight">{fmtWeight(g.items.reduce((s, i) => s + countedWeight(i), 0))}</span>
            </header>
            <ul className="rows">{g.items.map(renderRow)}</ul>
          </div>
        ))
      ) : (
        <ul className="rows">{list.map(renderRow)}</ul>
      )}

      {editing && <ItemEditor item={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
      {catsOpen && <CategoryManager onClose={() => setCatsOpen(false)} />}
      {sending && <SendToTrip item={sending} onClose={() => setSending(null)} />}
    </div>
  );
}

function CategoryManager({ onClose }: { onClose: () => void }) {
  const cats = useLiveQuery(() => db.categories.orderBy('order').toArray(), []) ?? [];
  const counts = useLiveQuery(async () => {
    const m = new Map<string, number>();
    await db.items.each((i) => i.categoryIds.forEach((c) => m.set(c, (m.get(c) ?? 0) + 1)));
    return m;
  }, []);
  const [name, setName] = useState('');
  const [iconFor, setIconFor] = useState<string | null>(null);
  const [colorFor, setColorFor] = useState<string | null>(null);
  const move = (idx: number, dir: -1 | 1) => cats[idx] && moveCategory(cats[idx].id, dir);
  return (
    <Modal title="Kategorien" onClose={onClose} footer={<button className="btn primary" onClick={onClose}>Fertig</button>}>
      <ul className="cat-list">
        {cats.map((c, idx) => (
          <Fragment key={c.id}>
          <li>
            <button type="button" className={'cat-icon-btn' + (iconFor === c.id ? ' open' : '')} style={{ color: c.color }}
              onClick={() => { setIconFor(iconFor === c.id ? null : c.id); setColorFor(null); }} aria-label="Icon wählen" title="Icon wählen">
              {c.icon ? <Icon name={c.icon} /> : <span className="dot" style={{ background: c.color }} />}
            </button>
            <button type="button" className={'color-pick' + (colorFor === c.id ? ' open' : '')} style={{ background: c.color }}
              onClick={() => { setColorFor(colorFor === c.id ? null : c.id); setIconFor(null); }} aria-label="Farbe wählen" title="Farbe wählen" />
            <input defaultValue={c.name} onBlur={(e) => e.target.value.trim() && db.categories.update(c.id, { name: e.target.value.trim() })} />
            <span className="muted small">{counts?.get(c.id) ?? 0}</span>
            <button className="icon-btn" onClick={() => move(idx, -1)} disabled={idx === 0} aria-label="nach oben"><Icon name="arrow_upward" /></button>
            <button className="icon-btn" onClick={() => move(idx, 1)} disabled={idx === cats.length - 1} aria-label="nach unten"><Icon name="arrow_downward" /></button>
            <button className="icon-btn" aria-label="löschen"
              onClick={() => confirm(`Kategorie „${c.name}" löschen? Gegenstände bleiben erhalten.`) && deleteCategory(c.id)}><Icon name="delete" /></button>
          </li>
          {colorFor === c.id && (
            <li className="icon-grid-row">
              <div className="swatches">
                {PALETTE.map((p) => (
                  <button type="button" key={p} className={'swatch' + (p === c.color ? ' on' : '')} style={{ background: p }} aria-label={p}
                    onClick={() => { db.categories.update(c.id, { color: p }); setColorFor(null); }} />
                ))}
              </div>
            </li>
          )}
          {iconFor === c.id && (
            <li className="icon-grid-row">
              <IconGrid value={c.icon} color={c.color} onChange={(icon) => { db.categories.update(c.id, { icon }); setIconFor(null); }} />
            </li>
          )}
          </Fragment>
        ))}
      </ul>
      <form className="inline" onSubmit={async (e) => { e.preventDefault(); if (name.trim()) { await createCategory(name); setName(''); } }}>
        <input placeholder="Neue Kategorie" value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn" disabled={!name.trim()}>Hinzufügen</button>
      </form>
    </Modal>
  );
}
