import { useLiveQuery } from 'dexie-react-hooks';
import { addItemsToTrip, removeEntry } from '../actions';
import { db, type ID, type Item, type Trip } from '../db';
import { Empty, Modal } from '../components/ui';
import { Icon } from '../icons';
import { itemContainers, fmtDateRange, fmtWeight, itemChainIds, resolveEntries, tripChain } from '../logic';

/** Schnellauswahl: einen Gegenstand aus dem Inventar in einen Trip / eine Vorlage schicken */
export function SendToTrip({ item, onClose }: { item: Item; onClose: () => void }) {
  const data = useLiveQuery(async () => {
    const trips = await db.trips.toArray();
    const byId = new Map(trips.map((t) => [t.id, t]));
    const [tripItems, containers, items] = await Promise.all([db.tripItems.toArray(), db.containers.toArray(), db.items.toArray()]);
    const itemsById = new Map(items.map((i) => [i.id, i]));
    const rows = trips.map((t) => {
      const chain = tripChain(t.id, byId);
      const ids = chain.map((c) => c.id);
      const itemIds = itemChainIds(chain);
      const { entries } = resolveEntries(itemIds, tripItems.filter((r) => itemIds.includes(r.tripId)));
      const conts = [...itemContainers(entries, itemsById, t.id).filter((c) => c.fromItem !== item.id), ...containers
        .filter((c) => ids.includes(c.tripId))
        .sort((a, b) => ids.indexOf(a.tripId) - ids.indexOf(b.tripId) || a.order - b.order)];
      const entry = entries.find((e) => e.itemId === item.id);
      return { trip: t, depth: chain.length - 1, entry, conts, inParent: !!entry?.inherited };
    });
    return { rows, byId };
  }, [item.id]);

  if (!data) return null;

  // Reihenfolge: Trips (neueste zuerst, Etappen direkt darunter), dann Vorlagen
  const childrenOf = (id?: ID) => data.rows.filter((r) => r.trip.parentId === id);
  const sortTrips = (a: { trip: Trip }, b: { trip: Trip }) =>
    (b.trip.startDate ?? '9999').localeCompare(a.trip.startDate ?? '9999') || b.trip.createdAt - a.trip.createdAt;
  const ordered: typeof data.rows = [];
  const walk = (r: (typeof data.rows)[number]) => {
    ordered.push(r);
    childrenOf(r.trip.id).sort((a, b) => (a.trip.startDate ?? '').localeCompare(b.trip.startDate ?? '')).forEach(walk);
  };
  childrenOf(undefined).filter((r) => !r.trip.isTemplate).sort(sortTrips).forEach(walk);
  const templates = childrenOf(undefined).filter((r) => r.trip.isTemplate).sort((a, b) => a.trip.name.localeCompare(b.trip.name, 'de'));

  const add = (r: (typeof data.rows)[number], containerId?: ID) => addItemsToTrip(r.trip.id, [item.id], containerId);

  const renderRow = (r: (typeof data.rows)[number]) => {
    const defaultCont = r.conts.find((c) => c.kind === 'pack') ?? r.conts[0];
    const contName = r.entry?.containerId ? r.conts.find((c) => c.id === r.entry!.containerId)?.name : undefined;
    return (
      <li key={r.trip.id} className={'row send-row' + (r.entry ? ' in' : '')} style={{ paddingLeft: r.depth > 1 ? `calc(12px + ${r.depth - 1} * var(--sub-step))` : 12 }}>
        <div className="row-main">
          <div className="row-title">{r.depth > 0 && <Icon name="subdirectory_arrow_right" className="sub-arrow" />}{r.trip.name}</div>
          <div className="row-sub muted small">
            {r.entry
              ? <><Icon name="check" className="inline-icon" /> enthalten{r.entry.qty > 1 ? ` (${r.entry.qty}×)` : ''}{contName ? ` · ${contName}` : ''}{r.inParent ? ' · geerbt' : ''}</>
              : fmtDateRange(r.trip.startDate, r.trip.endDate)}
          </div>
        </div>
        {r.entry ? (
          <button className="btn small" onClick={() => removeEntry(r.trip.id, r.entry!)}>
            {r.inParent ? 'Hier ausblenden' : 'Entfernen'}
          </button>
        ) : (
          <div className="send-actions">
            {r.conts.length > 1 && (
              <select aria-label="Container" defaultValue={defaultCont?.id} id={'c-' + r.trip.id}>
                {r.conts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            )}
            <button className="btn small primary" onClick={() => {
              const sel = document.getElementById('c-' + r.trip.id) as HTMLSelectElement | null;
              add(r, sel?.value || defaultCont?.id);
            }}>Hinzufügen</button>
          </div>
        )}
      </li>
    );
  };

  return (
    <Modal title={`„${item.name}“ in Liste schicken`} onClose={onClose} footer={<><span className="muted small">{fmtWeight(item.weight)}</span><span className="spacer" /><button className="btn primary" onClick={onClose}>Fertig</button></>}>
      {data.rows.length === 0 && <Empty>Noch keine Trips oder Vorlagen vorhanden.</Empty>}
      {ordered.length > 0 && (
        <>
          <h3>Trips</h3>
          <ul className="rows">{ordered.map(renderRow)}</ul>
        </>
      )}
      {templates.length > 0 && (
        <>
          <h3>Vorlagen</h3>
          <ul className="rows">{templates.map(renderRow)}</ul>
        </>
      )}
    </Modal>
  );
}
