import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';
import { applyTemplate, copyTrip, createTrip, reorderTemplates } from '../actions';
import { db, type ID, type Trip, type TripItem } from '../db';
import { Empty, Modal, useDragSort } from '../components/ui';
import { containerNesting, containerWeightIgnored, countedWeight, itemContainers, fmtDateRange, fmtWeight, sortTemplates } from '../logic';
import { go, href } from '../router';
import { Icon } from '../icons';

export function TripsPage() {
  const trips = useLiveQuery(() => db.trips.toArray(), []);
  const counts = useLiveQuery(async () => {
    const m = new Map<ID, number>();
    await db.tripItems.each((t) => { if (!t.removed) m.set(t.tripId, (m.get(t.tripId) ?? 0) + 1); });
    return m;
  }, []);
  // Gewicht je Vorlage (Vorlagen erben nichts – die eigenen Einträge genügen);
  // „trägt jemand anderes“ und Container mit „Gewicht ignorieren“ zählen nicht
  const tplWeights = useLiveQuery(async () => {
    const tplIds = new Set((await db.trips.toArray()).filter((t) => t.isTemplate).map((t) => t.id));
    const items = new Map((await db.items.toArray()).map((i) => [i.id, i]));
    const stored = await db.containers.filter((c) => tplIds.has(c.tripId)).toArray();
    const entriesOf = new Map<ID, TripItem[]>();
    await db.tripItems.each((r) => {
      if (r.removed || !tplIds.has(r.tripId)) return;
      entriesOf.set(r.tripId, [...(entriesOf.get(r.tripId) ?? []), r]);
    });
    const m = new Map<ID, number>();
    for (const [tid, rows] of entriesOf) {
      const containersById = new Map([...itemContainers(rows, items, tid), ...stored.filter((c) => c.tripId === tid)].map((c) => [c.id, c]));
      const nest = containerNesting(rows, containersById);
      m.set(tid, rows.reduce((s, r) => s + (containerWeightIgnored(r.containerId, containersById, nest) ? 0 : countedWeight(items.get(r.itemId)) * r.qty), 0));
    }
    return m;
  }, []);
  const [dialog, setDialog] = useState<null | { parentId?: ID; templateId?: ID; asTemplate?: boolean }>(null);

  const { roots, childrenOf, templates } = useMemo(() => {
    const all = trips ?? [];
    const childrenOf = new Map<ID, Trip[]>();
    for (const t of all) if (t.parentId) childrenOf.set(t.parentId, [...(childrenOf.get(t.parentId) ?? []), t]);
    for (const l of childrenOf.values()) l.sort((a, b) => (a.startDate ?? '').localeCompare(b.startDate ?? '') || a.createdAt - b.createdAt);
    const roots = all.filter((t) => !t.parentId && !t.isTemplate)
      .sort((a, b) => (b.startDate ?? '9999').localeCompare(a.startDate ?? '9999') || b.createdAt - a.createdAt);
    const templates = sortTemplates(all.filter((t) => t.isTemplate && !t.parentId));
    return { roots, childrenOf, templates };
  }, [trips]);

  const tplSort = useDragSort(templates.map((t) => t.id), reorderTemplates);
  const tplById = new Map(templates.map((t) => [t.id, t]));

  const renderTrip = (t: Trip, depth = 0) => (
    <li key={t.id}>
      <a className={'trip-card' + (depth ? ' child' : '')} href={href('trip/' + t.id)}>
        <div>
          <div className="row-title">{depth > 0 && <Icon name="subdirectory_arrow_right" className="sub-arrow" />}{t.name}</div>
          <div className="row-sub muted small">
            {fmtDateRange(t.startDate, t.endDate)}
            {childrenOf.has(t.id) && <span> · {childrenOf.get(t.id)!.length} Etappe(n)</span>}
          </div>
        </div>
        <span className="muted small">{counts?.get(t.id) ?? 0} Einträge</span>
      </a>
      {childrenOf.get(t.id) && <ul className="trip-list">{childrenOf.get(t.id)!.map((c) => renderTrip(c, depth + 1))}</ul>}
    </li>
  );

  return (
    <div className="page">
      <header className="page-head">
        <h1>Trips</h1>
        <div className="actions">
          <button className="btn primary" onClick={() => setDialog({})}><Icon name="add" className="bold-plus" />Neuer Trip</button>
        </div>
      </header>

      {trips && roots.length === 0 && (
        <Empty>Noch keine Trips. Lege einen neuen an – leer oder aus einer Vorlage.</Empty>
      )}
      <ul className="trip-list">{roots.map((t) => renderTrip(t))}</ul>

      <header className="section-head">
        <h2>Vorlagen</h2>
        <button className="btn" onClick={() => setDialog({ asTemplate: true })}><Icon name="add" className="bold-plus" />Neue Vorlage</button>
      </header>
      {templates.length === 0 ? (
        <p className="muted">Noch keine Vorlagen. In jedem Trip kannst du über ⋯ „Als Vorlage speichern“ wählen.</p>
      ) : (
        <ul className={'trip-list' + (tplSort.dragId ? ' sorting' : '')}>
          {tplSort.order.map((id) => tplById.get(id)!).filter(Boolean).map((t) => (
            <li key={t.id} data-sort-id={t.id} className={tplSort.dragId === t.id ? 'dragging' : undefined}>
              <div className="trip-card">
                <button type="button" className="drag-handle" aria-label={`${t.name} verschieben (Pfeiltasten)`} title="Ziehen zum Umsortieren"
                  onPointerDown={(e) => tplSort.start(e, t.id)} onKeyDown={(e) => tplSort.keyMove(e, t.id)}>
                  <Icon name="drag_indicator" />
                </button>
                <a href={href('trip/' + t.id)} className="grow">
                  <div className="row-title">{t.name}</div>
                  <div className="row-sub muted small">{counts?.get(t.id) ?? 0} Einträge · {fmtWeight(tplWeights?.get(t.id) ?? 0)}</div>
                </a>
                <button className="btn small" onClick={() => setDialog({ templateId: t.id })}>Trip daraus erstellen</button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {dialog && <NewTripDialog {...dialog} trips={trips ?? []} onClose={() => setDialog(null)} />}
    </div>
  );
}

export function NewTripDialog({ parentId, templateId, asTemplate, trips, onClose }: {
  parentId?: ID; templateId?: ID; asTemplate?: boolean; trips: Trip[]; onClose: () => void;
}) {
  const [name, setName] = useState('');
  const [short, setShort] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [tpls, setTpls] = useState<ID[]>(templateId ? [templateId] : []);
  const [parent, setParent] = useState<ID>(parentId ?? '');
  const [inherit, setInherit] = useState(true);
  const templates = sortTemplates(trips.filter((t) => t.isTemplate));
  const parents = trips.filter((t) => !t.isTemplate);

  const create = async () => {
    if (!name.trim()) return;
    const base = {
      name: name.trim(), shortName: short.trim() || undefined, isTemplate: !!asTemplate,
      startDate: asTemplate ? undefined : start || undefined, endDate: asTemplate ? undefined : end || undefined,
      parentId: parent || undefined,
      noInherit: parent && !inherit ? true : undefined,
    };
    // Etappen: Vorlage wird als eigene Einträge ergänzt (bei Vererbung nur, was die Reise noch nicht hat)
    // mehrere Vorlagen: in Reihenfolge der Vorlagenliste; die erste wird kopiert, die weiteren ergänzt
    const chosen = templates.filter((t) => tpls.includes(t.id)).map((t) => t.id);
    const [first, ...rest] = chosen;
    const withTpl = { ...base, templateIds: !asTemplate && chosen.length ? chosen : undefined };
    const id = first && !parent ? await copyTrip(first, withTpl) : await createTrip(withTpl);
    for (const t of first && !parent ? rest : chosen) await applyTemplate(t, id);
    onClose();
    go('trip/' + id);
  };

  const title = asTemplate ? 'Neue Vorlage' : parentId ? 'Neue Etappe' : 'Neuer Trip';
  return (
    <Modal title={title} onClose={onClose} footer={
      <>
        <span className="spacer" />
        <button className="btn" onClick={onClose}>Abbrechen</button>
        <button className="btn primary" onClick={create} disabled={!name.trim()}>Anlegen</button>
      </>
    }>
      <form className="form" onSubmit={(e) => { e.preventDefault(); create(); }}>
        <label className="field">
          <span>Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} autoFocus required />
        </label>
        <label className="field">
          <span>Kurzname</span>
          <input value={short} maxLength={12} placeholder="optional" onChange={(e) => setShort(e.target.value)} />
        </label>
        {!asTemplate && (
          <>
            <label className="field"><span>Von</span><input type="date" value={start} onChange={(e) => setStart(e.target.value)} /></label>
            <label className="field"><span>Bis</span><input type="date" value={end} min={start || undefined} onChange={(e) => setEnd(e.target.value)} /></label>
          </>
        )}
        {!asTemplate && (
          <label className="field span2">
            <span>Gehört zu Reise (Etappe)</span>
            <select value={parent} onChange={(e) => setParent(e.target.value)}>
              <option value="">– eigenständiger Trip –</option>
              {parents.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
        )}
        {!asTemplate && parent && (
          <label className="toggle span2">
            <input type="checkbox" checked={inherit} onChange={(e) => setInherit(e.target.checked)} />
            Die Etappe erbt automatisch die Liste der Reise.
          </label>
        )}
        {templates.length > 0 && (
          <div className="field span2">
            <span>Vorlagen (mehrere möglich, keine = leer starten)</span>
            <TemplatePicker templates={templates} value={tpls} onChange={setTpls} />
          </div>
        )}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

/** Mehrfachauswahl von Vorlagen als Checkbox-Liste */
export function TemplatePicker({ templates, value, onChange }: { templates: Trip[]; value: ID[]; onChange: (v: ID[]) => void }) {
  return (
    <div className="tpl-pick">
      {templates.map((t) => (
        <label key={t.id} className="toggle">
          <input type="checkbox" checked={value.includes(t.id)}
            onChange={(e) => onChange(e.target.checked ? [...value, t.id] : value.filter((x) => x !== t.id))} />
          {t.name}
        </label>
      ))}
    </div>
  );
}
