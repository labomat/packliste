import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { createCategory, deleteItem, saveItem } from '../actions';
import { db, type ID, type Item } from '../db';
import { CatChip, Modal, NumInput, WeightInput } from '../components/ui';
import { PhotoViewer } from '../components/Photo';
import { Icon } from '../icons';
import { gcLocalPhotos, processPhoto, storePhoto, usePhotosEnabled, usePhotoUrl } from '../photos';

export function ItemEditor({ item, onClose, onSaved }: { item?: Item; onClose: () => void; onSaved?: (id: ID) => void }) {
  const cats = useLiveQuery(() => db.categories.orderBy('order').toArray(), []) ?? [];
  const usage = useLiveQuery(async () => (item ? db.tripItems.where('itemId').equals(item.id).count() : 0), [item?.id]) ?? 0;
  const [name, setName] = useState(item?.name ?? '');
  const [brand, setBrand] = useState(item?.brand ?? '');
  const [weight, setWeight] = useState(item?.weight ?? 0);
  const [volume, setVolume] = useState(item?.volume);
  const [price, setPrice] = useState(item?.price);
  const [url, setUrl] = useState(item?.url ?? '');
  const [notes, setNotes] = useState(item?.notes ?? '');
  const [categoryIds, setCategoryIds] = useState<ID[]>(item?.categoryIds ?? []);
  const [kind, setKind] = useState(item?.kind ?? 'gear');
  const [newCat, setNewCat] = useState('');
  const [archived, setArchived] = useState(!!item?.archived);
  const [luggage, setLuggage] = useState(item?.luggage);
  const [othersCarry, setOthersCarry] = useState(!!item?.othersCarry);
  const [asContainer, setAsContainer] = useState(!!item?.asContainer);
  const [ignoreWeight, setIgnoreWeight] = useState(!!item?.ignoreWeight);
  // Foto: neues erst beim Speichern ablegen
  const [newPhoto, setNewPhoto] = useState<{ full: Blob; thumb: Blob } | null>(null);
  const [photoRemoved, setPhotoRemoved] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoErr, setPhotoErr] = useState('');
  const photosOn = usePhotosEnabled();

  const save = async () => {
    if (!name.trim()) return;
    let photo = photoRemoved ? undefined : item?.photo;
    if (newPhoto) photo = await storePhoto(newPhoto);
    const id = await saveItem({
      id: item?.id, name: name.trim(), brand: brand.trim() || undefined, weight, volume, price,
      url: url.trim() || undefined, notes: notes.trim() || undefined, categoryIds, kind,
      archived: archived || undefined, photo, luggage, othersCarry: othersCarry || undefined, asContainer: asContainer || undefined,
      ignoreWeight: (asContainer && ignoreWeight) || undefined,
    });
    if (item?.photo && item.photo !== photo) gcLocalPhotos().catch(() => {});
    onSaved?.(id);
    onClose();
  };

  const addCat = async () => {
    if (!newCat.trim()) return;
    const existing = cats.find((c) => c.name.toLowerCase() === newCat.trim().toLowerCase());
    const id = existing?.id ?? (await createCategory(newCat));
    setCategoryIds((v) => (v.includes(id) ? v : [...v, id]));
    setNewCat('');
  };

  return (
    <Modal
      title={item ? 'Gegenstand bearbeiten' : 'Neuer Gegenstand'}
      onClose={onClose}
      footer={
        <>
          {item && (
            <button
              className="btn danger-text"
              onClick={async () => {
                if (confirm(`„${item.name}" löschen?${usage ? ` Er wird aus ${usage} Liste(n) entfernt.` : ''}`)) {
                  await deleteItem(item.id);
                  gcLocalPhotos().catch(() => {});
                  onClose();
                }
              }}
            >Löschen</button>
          )}
          <span className="spacer" />
          <button className="btn" onClick={onClose}>Abbrechen</button>
          <button className="btn primary" onClick={save} disabled={!name.trim()}>Speichern</button>
        </>
      }
    >
      <form className="form" onSubmit={(e) => { e.preventDefault(); save(); }}>
        {/* Name links, Foto mit Bedien-Icons rechts daneben */}
        <div className="span2 name-photo">
        <label className="field">
          <span>Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} autoFocus={!item} required />
        </label>
        {photosOn && <div className="photo-col">
          <PhotoField
            existing={photoRemoved ? undefined : item?.photo} fresh={newPhoto} busy={photoBusy}
            onPick={async (file) => {
              setPhotoErr('');
              setPhotoBusy(true);
              try {
                setNewPhoto(await processPhoto(file));
                setPhotoRemoved(false);
              } catch (e) {
                setPhotoErr((e as Error).message);
              } finally {
                setPhotoBusy(false);
              }
            }}
            onRemove={() => { setNewPhoto(null); setPhotoRemoved(true); }}
          />
        </div>}
        </div>
        {photosOn && photoErr && <p className="error small span2">{photoErr}</p>}
        <label className="field">
          <span>Marke / Modell</span>
          <input value={brand} onChange={(e) => setBrand(e.target.value)} />
        </label>
        <label className="field">
          <span>Gewicht pro Stück</span>
          <WeightInput value={weight} onChange={setWeight} />
        </label>
        <div className="field span2">
          <span>Art</span>
          <div className="segmented">
            <button type="button" aria-pressed={kind === 'gear'} onClick={() => setKind('gear')}>Ausrüstung</button>
            <button type="button" aria-pressed={kind === 'consumable'} onClick={() => setKind('consumable')}>Verbrauchsmaterial</button>
          </div>
        </div>
        <div className="field span2">
          <span>Kategorien (mehrere möglich)</span>
          <div className="chip-row">
            {cats.map((c) => (
              <CatChip key={c.id} cat={c} active={categoryIds.includes(c.id)}
                onClick={() => setCategoryIds((v) => (v.includes(c.id) ? v.filter((x) => x !== c.id) : [...v, c.id]))} />
            ))}
          </div>
          <div className="inline">
            <input placeholder="Neue Kategorie…" value={newCat} onChange={(e) => setNewCat(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addCat(); } }} />
            <button type="button" className="btn" onClick={addCat} disabled={!newCat.trim()}>Hinzufügen</button>
          </div>
        </div>
        <label className="field">
          <span>Volumen</span>
          <NumInput value={volume} onChange={setVolume} suffix="l" min={0} />
        </label>
        <label className="field">
          <span>Preis</span>
          <NumInput value={price} onChange={setPrice} suffix="€" min={0} />
        </label>
        <label className="field span2">
          <span>Link</span>
          <input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" />
        </label>
        <label className="field span2">
          <span>Notizen</span>
          <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
        <div className="field span2">
          <span>Bei Flügen</span>
          {/* schließen sich gegenseitig aus */}
          <label className="toggle">
            <input type="checkbox" checked={luggage === 'cabin'} onChange={(e) => setLuggage(e.target.checked ? 'cabin' : undefined)} />
            nur Kabinengepäck (z. B. Powerbank, Akkus)
          </label>
          <label className="toggle">
            <input type="checkbox" checked={luggage === 'checked'} onChange={(e) => setLuggage(e.target.checked ? 'checked' : undefined)} />
            nur Aufgabegepäck (z. B. Messer, Trekkingstöcke)
          </label>
        </div>
        <label className="toggle span2">
          <input type="checkbox" checked={asContainer} onChange={(e) => setAsContainer(e.target.checked)} />
          Als Container nutzen (z. B. Rucksack, Packsack) – steht in jeder Liste, in der er ist, als Container bereit; Volumen = Fassungsvermögen
        </label>
        {asContainer && (
          <label className="toggle span2">
            <input type="checkbox" checked={ignoreWeight} onChange={(e) => setIgnoreWeight(e.target.checked)} />
            Gewicht nicht berücksichtigen – Eigengewicht und Gewicht aller Gegenstände darin zählen in keiner Gesamtsumme mit
          </label>
        )}
        <label className="toggle span2">
          <input type="checkbox" checked={othersCarry} onChange={(e) => setOthersCarry(e.target.checked)} />
          Trägt jemand anderes – zählt nicht zum Gewicht
        </label>
        <label className="toggle span2">
          <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} />
          Archiviert – selten genutzt, wird nur im Inventar angezeigt und nicht mehr zum Hinzufügen angeboten.
        </label>
        {item && <p className="muted span2">In {usage} Liste(n) verwendet.</p>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

function PhotoField({ existing, fresh, busy, onPick, onRemove }: {
  existing?: ID; fresh: { full: Blob; thumb: Blob } | null; busy: boolean; onPick: (f: File) => void; onRemove: () => void;
}) {
  const stored = usePhotoUrl(fresh ? undefined : existing, 'thumb');
  const [freshUrls, setFreshUrls] = useState<{ thumb: string; full: string }>();
  useEffect(() => {
    if (!fresh) { setFreshUrls(undefined); return; }
    const u = { thumb: URL.createObjectURL(fresh.thumb), full: URL.createObjectURL(fresh.full) };
    setFreshUrls(u);
    return () => { URL.revokeObjectURL(u.thumb); URL.revokeObjectURL(u.full); };
  }, [fresh]);
  const [view, setView] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const url = freshUrls?.thumb ?? stored;
  const has = !!fresh || !!existing;
  return (
    <div className="photo-field">
      <button type="button" className="photo-thumb large" disabled={busy}
        onClick={() => (has ? setView(true) : input.current?.click())} title={has ? 'Foto ansehen' : 'Foto aufnehmen oder wählen'}>
        {url ? <img src={url} alt="" /> : <Icon name={busy ? 'sync' : has ? 'photo_camera' : 'add_a_photo'} />}
      </button>
      <div className="photo-actions">
        {has ? <>
          <button type="button" className="icon-btn photo-act" disabled={busy} onClick={() => input.current?.click()}
            title="Foto tauschen" aria-label="Foto tauschen"><Icon name="cached" /></button>
          <button type="button" className="icon-btn photo-act danger" disabled={busy} onClick={onRemove}
            title="Foto entfernen" aria-label="Foto entfernen"><Icon name="delete" /></button>
        </> : null /* ohne Foto ist die Kachel selbst der Hinzufügen-Knopf */}
        {busy && <span className="muted small">Wird verkleinert…</span>}
      </div>
      <input ref={input} type="file" accept="image/*" hidden
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onPick(f); }} />
      {view && <PhotoViewer id={fresh ? undefined : existing} src={freshUrls?.full} onClose={() => setView(false)} />}
    </div>
  );
}
