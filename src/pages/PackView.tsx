import { useMemo } from 'react';
import { resetPacked, setPacked } from '../actions';
import { Empty, LuggageBadge, OthersBadge } from '../components/ui';
import { Icon, isLastMinute, noteClass, noteIcon } from '../icons';
import { CONTAINER_KIND_LABEL, shownWeight, isWeightIgnored, entryParts, fmtWeight, wornContainerId, type Entry } from '../logic';
import type { TripData } from '../useTripData';
import { usePersistentState } from '../usePersistentState';
import type { CompactSort } from './TripListView';

/** Zeile beim Packen: bei Gruppierung nach Container kann ein aufgeteilter Eintrag in zwei Gruppen stehen */
type PackRow = Entry & { partQty: number };
type PackGroup = { key: string; title: string; sub?: string; color?: string; icon?: string; entries: PackRow[]; extra?: number; lastMinute?: boolean };

/**
 * Abhak-Liste zum Packen – nach Kategorie oder nach Rucksack/Container, mit Checkboxen statt Bedienelementen.
 * Oben zusätzlich „Last Minute“: Einträge mit der Bemerkung „Lastminute“. Der Haken gilt pro Gegenstand und erscheint daher an beiden Stellen.
 */
export function PackView({ data, sort }: { data: TripData; sort: CompactSort }) {
  const { trip, resolved, itemsById, cats, packed, containers, containersById, weights } = data;
  const [hideDone, setHideDone] = usePersistentState('pack.hideDone', false);
  const [groupBy, setGroupBy] = usePersistentState<'category' | 'container'>('pack.groupBy', 'category');

  const groups = useMemo(() => {
    const entries = resolved.entries.filter((e) => itemsById.has(e.itemId));
    const nameOf = (e: Entry) => itemsById.get(e.itemId)!.name;
    const val = (e: Entry) => sort.key === 'added' ? e.addedAt ?? 0 : itemsById.get(e.itemId)!.weight * e.qty;
    const dir = sort.desc ? -1 : 1;
    const ordered = [...entries].sort((a, b) => sort.key === 'name'
      ? dir * nameOf(a).localeCompare(nameOf(b), 'de')
      : dir * (val(a) - val(b)) || nameOf(a).localeCompare(nameOf(b), 'de'));
    const whole = (e: Entry): PackRow => ({ ...e, partQty: e.qty });
    let gs: PackGroup[];
    if (groupBy === 'container') {
      const wornId = wornContainerId(containers);
      const rows = ordered.flatMap((e) => entryParts(e, wornId).map((p) => ({ ...e, partQty: p.qty, containerId: p.containerId })));
      gs = containers.map((c) => {
        const parent = weights.nest.parentOf.get(c.id);
        return {
          key: c.id, title: c.name,
          sub: CONTAINER_KIND_LABEL[c.kind] + (parent && containersById.has(parent) ? ` · in ${containersById.get(parent)!.name}` : ''),
          entries: rows.filter((r) => r.containerId === c.id),
          extra: (weights.byContainerTotal.get(c.id) ?? 0) - (weights.byContainer.get(c.id) ?? 0),
        };
      });
      const loose = rows.filter((r) => !r.containerId || !containersById.has(r.containerId));
      if (loose.length) gs.push({ key: '', title: 'Nicht zugeordnet', entries: loose });
    } else {
      gs = cats.map((c) => ({
        key: c.id, title: c.name, color: c.color, icon: c.icon,
        entries: ordered.filter((e) => itemsById.get(e.itemId)!.categoryIds[0] === c.id).map(whole),
      }));
      const none = ordered.filter((e) => !itemsById.get(e.itemId)!.categoryIds.length).map(whole);
      if (none.length) gs.push({ key: '', title: 'Ohne Kategorie', entries: none });
    }
    const last = ordered.filter(isLastMinute).map(whole);
    if (last.length) gs.unshift({ key: 'last-minute', title: 'Last Minute', sub: 'zuletzt einpacken', icon: 'alarm', entries: last, lastMinute: true });
    return gs.filter((g) => g.entries.length);
  }, [resolved, itemsById, cats, sort, groupBy, containers, containersById, weights]);

  const total = resolved.entries.length;
  const done = resolved.entries.filter((e) => packed.has(e.itemId)).length;
  const pct = total ? Math.round((done / total) * 100) : 0;

  if (!total) return <Empty>Noch nichts zu packen – füge zuerst Gegenstände in der Liste hinzu.</Empty>;

  return (
    <section className="pack compact">
      <div className="pack-progress">
        <div className="progress"><div style={{ width: pct + '%' }} /></div>
        <span><strong>{done}</strong> / {total} gepackt</span>
        <div className="segmented pack-group-by" role="group" aria-label="Gruppieren">
          <button type="button" aria-pressed={groupBy === 'category'} onClick={() => setGroupBy('category')}>Kategorien</button>
          <button type="button" aria-pressed={groupBy === 'container'} onClick={() => setGroupBy('container')}>Container</button>
        </div>
        <label className="toggle"><input type="checkbox" checked={hideDone} onChange={(e) => setHideDone(e.target.checked)} /> Gepacktes ausblenden</label>
        <button className="btn small" disabled={!done} onClick={() => confirm('Alle Haken entfernen?') && resetPacked(trip.id)}>Zurücksetzen</button>
      </div>
      {done === total && <p className="ok big"><Icon name="check" className="inline-icon" /> Alles gepackt. Gute Tour!</p>}

      {groups.map((g) => {
        const gDone = g.entries.filter((e) => packed.has(e.itemId)).length;
        const visible = hideDone ? g.entries.filter((e) => !packed.has(e.itemId)) : g.entries;
        if (!visible.length && hideDone) return null;
        const sum = g.entries.reduce((s, e) => s + (data.entryShown(e) ? shownWeight(itemsById.get(e.itemId)) * e.partQty : 0), 0) + (g.extra && g.extra > 0 ? g.extra : 0);
        return (
          <div key={g.key} className={'group' + (g.lastMinute ? ' last-minute' : '')}>
            <header className="group-head">
              {g.icon ? <Icon name={g.icon} className="group-icon" style={{ color: g.color }} /> : g.color && <span className="dot" style={{ background: g.color }} />}
              <h3>{g.title}</h3>
              {g.sub && <span className="muted small">{g.sub}</span>}
              <span className="muted small">{gDone}/{g.entries.length}</span>
              <span className="spacer" />
              {!g.lastMinute && <span className="group-weight">{fmtWeight(sum)}</span>}
            </header>
            <ul className="rows">
              {visible.map((e) => {
                const it = itemsById.get(e.itemId)!;
                const isDone = packed.has(e.itemId);
                // in der Last-Minute-Liste steht dabei, wohin der Gegenstand gehört
                const home = g.lastMinute ? (e.containerId && containersById.get(e.containerId)?.name) : undefined;
                return (
                  <li key={e.itemId + '|' + (e.containerId ?? '')} className={'row pack-row' + (isDone ? ' done' : '') + (it.asContainer ? ' is-container' + (it.ignoreWeight ? ' weight-ignored' : '') : '')}>
                    <label className="pack-label">
                      <input type="checkbox" checked={isDone} onChange={(ev) => setPacked(trip.id, e.itemId, ev.target.checked)} />
                      <span className="row-main">
                        <span className="row-title row-title-inline">
                          <span className="pack-name">{e.partQty > 1 && <strong>{e.partQty}× </strong>}{it.name}</span>
                          {e.partQty !== e.qty && <span className="badge" title={`insgesamt ${e.qty}×`}>von {e.qty}</span>}
                          {it.kind === 'consumable' && <span className="badge">Verbrauch</span>}
                          <LuggageBadge value={it.luggage} />
                          <OthersBadge show={it.othersCarry} />
                          {home && <span className="muted small">→ {home}</span>}
                          {e.notes && !g.lastMinute && <span className={'entry-note ' + noteClass(e.notes)}><Icon name={noteIcon(e.notes)} /><span>{e.notes}</span></span>}
                        </span>
                      </span>
                      <span className={'row-weight' + (isWeightIgnored(it) || !data.entryCounts(e) ? ' not-counted' : '')}>{fmtWeight(it.weight * e.partQty)}</span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </section>
  );
}
