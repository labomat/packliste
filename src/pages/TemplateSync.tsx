import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import type { ID, TplSnapEntry, Trip } from '../db';
import { Modal } from '../components/ui';
import { Icon } from '../icons';
import { applyTemplateChanges, diffTemplate, resetTemplateBase, snapshotTemplate, tripsBasedOn, type TplChange } from '../templateSync';
import type { TripData } from '../useTripData';

/** Hinweisleiste in einer Vorlage: Änderungen seit der letzten Übertragung auf die basierenden Trips übertragen */
export function TemplateSyncBar({ data }: { data: TripData }) {
  const { trip } = data;
  const [open, setOpen] = useState(false);
  const state = useLiveQuery(async () => {
    const [cur, linked] = await Promise.all([snapshotTemplate(trip.id), tripsBasedOn(trip.id)]);
    return { changes: trip.tplBase ? diffTemplate(trip.tplBase, cur) : [], linked };
  }, [trip.id, trip.tplBase]);

  // Vergleichsbasis anlegen; ohne basierende Trips gibt es nichts zu übertragen → Basis mitführen
  const needsReset = !trip.tplBase || (state && state.changes.length > 0 && state.linked.length === 0);
  useEffect(() => { if (needsReset) resetTemplateBase(trip.id).catch(() => {}); }, [needsReset, trip.id]);

  if (!state || !state.changes.length || !state.linked.length) return null;
  const { changes, linked } = state;
  return (
    <div className="tpl-sync">
      <Icon name="sync" />
      <span>
        {changes.length === 1 ? '1 Änderung' : `${changes.length} Änderungen`} an dieser Vorlage.
        Darauf {linked.length === 1 ? 'basiert' : 'basieren'}: <strong>{linked.map((t) => t.name).join(', ')}</strong>.
      </span>
      <span className="spacer" />
      <button className="btn small" onClick={() => confirm('Die Änderungen nur in der Vorlage behalten und nicht übertragen?') && resetTemplateBase(trip.id)}>Nicht übertragen</button>
      <button className="btn small primary" onClick={() => setOpen(true)}>Übertragen…</button>
      {open && <TransferDialog data={data} changes={changes} linked={linked} onClose={() => setOpen(false)} />}
    </div>
  );
}

function TransferDialog({ data, changes, linked, onClose }: { data: TripData; changes: TplChange[]; linked: Trip[]; onClose: () => void }) {
  const [sel, setSel] = useState<ID[]>(linked.map((t) => t.id));
  const [busy, setBusy] = useState(false);
  const name = (id: ID) => data.itemsById.get(id)?.name ?? 'Unbekannter Gegenstand';
  const cont = (k?: string) => !k ? 'nicht zugeordnet' : k === 'worn' ? 'am Körper' : k.startsWith('n:') ? k.slice(2) : name(k.slice(5));
  const run = async () => {
    setBusy(true);
    for (const id of sel) await applyTemplateChanges(id, changes);
    await resetTemplateBase(data.trip.id);
    onClose();
  };
  return (
    <Modal title="Änderungen übertragen" onClose={onClose} footer={
      <><span className="spacer" /><button className="btn" onClick={onClose}>Abbrechen</button>
        <button className="btn primary" disabled={!sel.length || busy} onClick={run}>Auf {sel.length} Trip{sel.length === 1 ? '' : 's'} übertragen</button></>
    }>
      <div className="form">
        <div className="field span2">
          <span>Änderungen in „{data.trip.name}“</span>
          <ul className="tpl-changes">
            {changes.map((c) => <li key={c.kind + (c.kind === 'add' ? c.e.itemId : c.itemId)}>{describe(c, name, cont)}</li>)}
          </ul>
        </div>
        <div className="field span2">
          <span>Übertragen auf</span>
          <div className="tpl-pick">
            {linked.map((t) => (
              <label key={t.id} className="toggle">
                <input type="checkbox" checked={sel.includes(t.id)} onChange={(e) => setSel(e.target.checked ? [...sel, t.id] : sel.filter((x) => x !== t.id))} />
                {t.name}
              </label>
            ))}
          </div>
        </div>
        <p className="muted small span2">Fehlt ein Gegenstand im Trip, wird eine Änderung daran übersprungen; was schon da ist, wird nicht doppelt hinzugefügt. Packstatus bleibt erhalten.</p>
      </div>
    </Modal>
  );
}

function describe(c: TplChange, name: (id: ID) => string, cont: (k?: string) => string) {
  const qty = (e: TplSnapEntry) => (e.qty > 1 ? `${e.qty}× ` : '');
  if (c.kind === 'add') return <><span className="tpl-add">+</span> {qty(c.e)}{name(c.e.itemId)} <span className="muted small">({cont(c.e.c)}{c.e.notes ? ', „' + c.e.notes + '“' : ''})</span></>;
  if (c.kind === 'remove') return <><span className="tpl-rem">−</span> {name(c.itemId)}</>;
  const parts = c.fields.map((f) => {
    if (f === 'qty') return `Anzahl ${c.from.qty} → ${c.to.qty}`;
    if (f === 'c') return `${cont(c.from.c)} → ${cont(c.to.c)}`;
    if (f === 'notes') return c.to.notes ? `Bemerkung „${c.to.notes}“` : 'Bemerkung entfernt';
    return `am Körper ${c.from.wornQty ?? 0} → ${c.to.wornQty ?? 0}`;
  });
  return <><span className="tpl-upd">~</span> {name(c.itemId)} <span className="muted small">({parts.join(', ')})</span></>;
}
