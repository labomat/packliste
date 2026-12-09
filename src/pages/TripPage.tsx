import { useCallback, useEffect, useRef, useState } from 'react';
import { applyTemplate, copyTrip, deleteTrip, updateTrip } from '../actions';
import type { ID } from '../db';
import { Empty, Menu, Modal, SearchInput, SortIcons, useWrapped } from '../components/ui';
import { fmtDateRange, fmtWeight, tripDays } from '../logic';
import { go, href } from '../router';
import { useTripData, type TripData } from '../useTripData';
import { usePersistentState } from '../usePersistentState';
import { Icon } from '../icons';
import { NewTripDialog, TemplatePicker } from './TripsPage';
import { TemplateSyncBar } from './TemplateSync';
import { linkTemplates } from '../templateSync';
import { TRIP_SORT_OPTIONS, TripListView, type CompactSort, type PickerState, type Where } from './TripListView';
import { PackView } from './PackView';
import { WeightView } from './WeightView';
import { CalcView } from './CalcView';
import { PrintSheet, type PrintLayout } from './PrintSheet';

const TABS = [
  ['list', 'Liste'],
  ['pack', 'Packen'],
  ['weight', 'Gewicht'],
  ['calc', 'Essen & Wasser'],
] as const;

export function TripPage({ id, tab = 'list' }: { id: ID; tab?: string }) {
  const [inclOptional, setInclOptional] = usePersistentState('trip.inclOptional', true);
  const data = useTripData(id, inclOptional);
  const [dialog, setDialog] = useState<null | 'edit' | 'stage' | 'saveTpl' | 'applyTpl'>(null);
  const [compact, setCompact] = usePersistentState('trip.compact', false);
  const [where, setWhere] = usePersistentState<Where>('trip.where', { pack: true, worn: true });
  const [picker, setPicker] = useState<PickerState>(null);
  // Massenbearbeitung: mehrere Einträge markieren, dann entfernen/verschieben
  const [selecting, setSelecting] = useState(false);
  const [search, setSearch] = useState('');
  useEffect(() => setSearch(''), [id]);
  // Suchfeld der Liste nach oben gescrollt (unter der Gewichtsleiste verschwunden) → es rückt in die Gewichtsleiste
  const summaryRef = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);
  const [stuckFocus, setStuckFocus] = useState(false);
  const listSearchOn = tab === 'list' && !compact;
  useEffect(() => {
    if (!listSearchOn) { setStuck(false); return; }
    let normalH = 0;
    const check = () => {
      const sum = summaryRef.current;
      const box = document.querySelector('.trip-page .list-search');
      if (!sum || !box) return setStuck(false);
      const r = sum.getBoundingClientRect();
      // Höhe der Leiste im Normalzustand merken – im eingerückten Zustand ist sie niedriger (sonst Flackern)
      if (!sum.classList.contains('stuck')) normalH = r.height;
      setStuck(box.getBoundingClientRect().bottom < r.top + (normalH || r.height));
    };
    check();
    window.addEventListener('scroll', check, { passive: true });
    window.addEventListener('resize', check);
    const t = setInterval(check, 500); // Inhalt ändert sich (Filter, Einklappen) ohne Scroll-Ereignis
    return () => { window.removeEventListener('scroll', check); window.removeEventListener('resize', check); clearInterval(t); };
  }, [listSearchOn, id]);
  // solange das Feld oben den Fokus hat, bleibt es stehen (sonst verliert man beim Tippen den Cursor, wenn die Liste kürzer wird)
  const showStuck = listSearchOn && (stuck || stuckFocus);
  useEffect(() => setSelecting(false), [id, tab]);
  const [tabsRef, tabsWrapped] = useWrapped<HTMLElement>();
  const [csort, setCsort] = usePersistentState<CompactSort>('trip.csort', { key: 'name', desc: false });
  const [printing, setPrinting] = useState<null | { groupBy: 'container' | 'category'; layout: PrintLayout }>(null);
  const stopPrinting = useCallback(() => setPrinting(null), []);
  // Filter-Icons: einzeln umschaltbar, mindestens eines bleibt aktiv
  const toggleWhere = (k: keyof Where) => {
    const n = { ...where, [k]: !where[k] };
    if (!n.pack && !n.worn) n[k === 'pack' ? 'worn' : 'pack'] = true;
    setWhere(n);
  };

  const print = (layout: PrintLayout) => {
    // gleiche Gliederung wie in der Liste (Kompakt = nach Kategorie)
    let g: unknown = 'container';
    try { g = JSON.parse(localStorage.getItem('pl.trip.groupBy') ?? '"container"'); } catch { /* Standard */ }
    setPrinting({ groupBy: compact || g === 'category' ? 'category' : 'container', layout });
  };

  if (data === undefined) return <div className="page" />;
  if (data === null) return <div className="page"><Empty>Trip nicht gefunden. <a href="#/">Zur Übersicht</a></Empty></div>;

  const { trip, chain, children, weights } = data;
  const days = tripDays(trip);

  return (
    <div className="page trip-page">
      <nav className="crumbs small">
        <a href="#/">{trip.isTemplate ? 'Vorlagen' : 'Trips'}</a>
        {chain.slice(0, -1).map((t) => <span key={t.id}> / <a href={href('trip/' + t.id + '/' + tab)}>{t.name}</a></span>)}
      </nav>
      <header className="page-head">
        <div>
          <h1>{trip.name} {trip.isTemplate && <span className="badge">Vorlage</span>}</h1>
          <div className="muted small">
            {fmtDateRange(trip.startDate, trip.endDate)}{days ? ` · ${days} Tage` : ''}
            {chain.length > 1 && ' · erbt von ' + chain[chain.length - 2].name}
          </div>
        </div>
        <div className="actions">
          <Menu>
            <button onClick={() => setDialog('edit')}>Bearbeiten</button>
            {!trip.isTemplate && <button onClick={() => setDialog('stage')}>Etappe hinzufügen</button>}
            <button onClick={() => setDialog('applyTpl')}>Vorlage einfügen…</button>
            <button onClick={() => setDialog('saveTpl')}>Als Vorlage speichern</button>
            <button onClick={() => print('a4')}>Drucken / PDF – A4</button>
            <button onClick={() => print('a5x2')}>Drucken / PDF – kompakt (2× A5 auf A4 quer)</button>
            <button onClick={async () => go('trip/' + (await copyTrip(trip.id, { name: trip.name + ' (Kopie)', isTemplate: trip.isTemplate, startDate: trip.startDate, endDate: trip.endDate, templateIds: trip.templateIds })))}>Duplizieren</button>
            <button className="danger-text" onClick={async () => {
              const n = children.length;
              if (confirm(`„${trip.name}" löschen?${n ? ` Auch ${n} Etappe(n) werden gelöscht.` : ''}`)) {
                await deleteTrip(trip.id);
                go(trip.parentId ? 'trip/' + trip.parentId : '');
              }
            }}>Löschen</button>
          </Menu>
        </div>
      </header>

      {children.length > 0 && (
        <div className="chip-row stages">
          <span className="muted small">Etappen:</span>
          {children.map((c) => <a key={c.id} className="chip clickable" href={href('trip/' + c.id + '/' + tab)}>{c.name}</a>)}
        </div>
      )}
      {trip.notes && <p className="notes">{trip.notes}</p>}
      {trip.isTemplate && <TemplateSyncBar data={data} />}

      <div className={'summary' + (showStuck ? ' stuck' : '')} ref={summaryRef}>
        <Stat label="Gesamt" value={weights.total} strong>
          <label className="stat-opt" title="Als „optional“ markierte Gegenstände beim Gewicht mitzählen">
            <input type="checkbox" checked={inclOptional} onChange={(e) => setInclOptional(e.target.checked)}/><span className="stat-opt-text"> inkl. optional</span>
          </label>
        </Stat>
        <Stat label="Basis" value={weights.base} />
        <Stat label="Am Körper" value={weights.worn} />
        <Stat label="Verbrauch" value={weights.consumable + weights.food + weights.water} />
        {showStuck && (
          <div className="stat-search" onFocus={() => setStuckFocus(true)} onBlur={() => setStuckFocus(false)}>
            <SearchInput placeholder="In Liste suchen…" value={search} onChange={setSearch} />
          </div>
        )}
      </div>

      {data.rolledCount > 0 && (
        <p className="muted small rollup-note">
          Inkl. {data.rolledCount} {data.rolledCount === 1 ? 'Gegenstand' : 'Gegenstände'} aus den Etappen (ohne Doppelungen, jeweils größte Menge).{' '}
          <button className="link" onClick={() => setDialog('edit')}>Ändern</button>
        </p>
      )}

      <nav className={'tabs' + (tabsWrapped ? ' wrapped' : '')} ref={tabsRef}>
        <div className="tab-links" role="tablist">
          {TABS.map(([k, l]) => (
            <a key={k} role="tab" aria-selected={tab === k} href={href(`trip/${id}/${k}`)}>{l}</a>
          ))}
        </div>
        {tab === 'list' && (
          <div className="tab-tools">
            {compact && <SortIcons value={csort} onChange={setCsort} options={TRIP_SORT_OPTIONS} />}
            <button type="button" className={'where-btn' + (where.pack ? ' on' : '')} aria-pressed={where.pack}
              onClick={() => toggleWhere('pack')} title="Gegenstände im Rucksack zeigen"><Icon name="personal_bag" /></button>
            <button type="button" className={'where-btn' + (where.worn ? ' on' : '')} aria-pressed={where.worn}
              onClick={() => toggleWhere('worn')} title="Am Körper getragene Gegenstände zeigen"><Icon name="accessibility_new" /></button>
            {compact && <button type="button" className="btn primary icon-only" onClick={() => setPicker({})}
              aria-label="Gegenstände hinzufügen" title="Gegenstände hinzufügen"><Icon name="add" /></button>}
            <button type="button" className={'where-btn' + (selecting ? ' on' : '')} aria-pressed={selecting}
              onClick={() => setSelecting(!selecting)} title={selecting ? 'Auswahl beenden' : 'Mehrere auswählen (entfernen/verschieben)'}><Icon name="checklist" /></button>
          <label className="switch" title="Kompakte Darstellung: ohne Suche und Filter, nach Kategorien gegliedert">
            <input type="checkbox" role="switch" checked={compact} onChange={(e) => setCompact(e.target.checked)} />
            <span className="switch-track" aria-hidden="true" />
            <span>Kompakt</span>
          </label>
          </div>
        )}
        {tab === 'pack' && <div className="tab-tools"><SortIcons value={csort} onChange={setCsort} options={TRIP_SORT_OPTIONS} /></div>}
      </nav>

      {tab === 'list' && <TripListView data={data} compact={compact} compactSort={csort} where={where} picker={picker} setPicker={setPicker}
        selecting={selecting} onDoneSelecting={() => setSelecting(false)} search={search} setSearch={setSearch} />}
      {tab === 'pack' && <PackView data={data} sort={csort} />}
      {tab === 'weight' && <WeightView data={data} />}
      {tab === 'calc' && <CalcView data={data} />}

      {printing && <PrintSheet data={data} groupBy={printing.groupBy} layout={printing.layout} onDone={stopPrinting} />}
      {dialog === 'edit' && <EditTripDialog data={data} onClose={() => setDialog(null)} />}
      {dialog === 'stage' && <NewTripDialog parentId={trip.id} trips={data.trips} onClose={() => setDialog(null)} />}
      {dialog === 'saveTpl' && <SaveTemplateDialog data={data} onClose={() => setDialog(null)} />}
      {dialog === 'applyTpl' && <ApplyTemplateDialog data={data} onClose={() => setDialog(null)} />}
    </div>
  );
}

function Stat({ label, value, strong, children }: { label: string; value: number; strong?: boolean; children?: React.ReactNode }) {
  return (
    <div className={'stat' + (strong ? ' strong' : '')}>
      <span className="stat-label">{label}</span>
      {children ? <span className="stat-line"><span className="stat-value">{fmtWeight(value)}</span>{children}</span> : <span className="stat-value">{fmtWeight(value)}</span>}
    </div>
  );
}

function EditTripDialog({ data, onClose }: { data: TripData; onClose: () => void }) {
  const { trip } = data;
  const [name, setName] = useState(trip.name);
  const [short, setShort] = useState(trip.shortName ?? '');
  const [start, setStart] = useState(trip.startDate ?? '');
  const [end, setEnd] = useState(trip.endDate ?? '');
  const [notes, setNotes] = useState(trip.notes ?? '');
  const [parent, setParent] = useState(trip.parentId ?? '');
  const [inherit, setInherit] = useState(!trip.noInherit);
  const [rollup, setRollup] = useState(!trip.noRollup);
  const [tplIds, setTplIds] = useState<ID[]>(trip.templateIds ?? []);
  const hasStages = data.trips.some((t) => t.parentId === trip.id);
  // keine Zyklen: weder sich selbst noch eigene Nachfahren als Elternreise
  const descendants = new Set<ID>([trip.id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const t of data.trips) if (t.parentId && descendants.has(t.parentId) && !descendants.has(t.id)) { descendants.add(t.id); grew = true; }
  }
  const parents = data.trips.filter((t) => !t.isTemplate && !descendants.has(t.id));
  const save = async () => {
    await updateTrip(trip.id, {
      name: name.trim() || trip.name, shortName: short.trim() || undefined, startDate: start || undefined, endDate: end || undefined,
      notes: notes.trim() || undefined, parentId: parent || undefined,
      noInherit: parent && !inherit ? true : undefined,
      noRollup: rollup ? undefined : true,
      ...(trip.isTemplate ? {} : { templateIds: tplIds.length ? tplIds : undefined }),
    });
    onClose();
  };
  return (
    <Modal title="Trip bearbeiten" onClose={onClose} footer={
      <><span className="spacer" /><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn primary" onClick={save}>Speichern</button></>
    }>
      <form className="form" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <label className="field"><span>Name</span><input value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="field"><span>Kurzname</span><input value={short} maxLength={12} placeholder="optional" onChange={(e) => setShort(e.target.value)} /></label>
        {!trip.isTemplate && (
          <>
            <label className="field"><span>Von</span><input type="date" value={start} onChange={(e) => setStart(e.target.value)} /></label>
            <label className="field"><span>Bis</span><input type="date" value={end} onChange={(e) => setEnd(e.target.value)} /></label>
            <label className="field span2">
              <span>Gehört zu Reise</span>
              <select value={parent} onChange={(e) => setParent(e.target.value)}>
                <option value="">– eigenständig –</option>
                {parents.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </label>
            {parent && (
              <label className="toggle span2">
                <input type="checkbox" checked={inherit} onChange={(e) => setInherit(e.target.checked)} />
                Die Etappe erbt automatisch die Liste der Reise.
              </label>
            )}
            {hasStages && (
              <label className="toggle span2">
                <input type="checkbox" checked={rollup} onChange={(e) => setRollup(e.target.checked)} />
                Gegenstände der Etappen hier mit anzeigen (jeder nur einmal, mit der größten Menge).
              </label>
            )}
            {data.templates.length > 0 && (
              <div className="field span2">
                <span>Basiert auf Vorlagen – Änderungen daran können übertragen werden</span>
                <TemplatePicker templates={data.templates} value={tplIds} onChange={setTplIds} />
              </div>
            )}
          </>
        )}
        <label className="field span2"><span>Notizen</span><textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

function SaveTemplateDialog({ data, onClose }: { data: TripData; onClose: () => void }) {
  const [name, setName] = useState('Vorlage: ' + data.trip.name);
  const save = async () => {
    const id = await copyTrip(data.trip.id, { name: name.trim(), isTemplate: true, startDate: undefined, endDate: undefined, parentId: undefined });
    onClose();
    go('trip/' + id);
  };
  return (
    <Modal title="Als Vorlage speichern" onClose={onClose} footer={
      <><span className="spacer" /><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn primary" onClick={save} disabled={!name.trim()}>Speichern</button></>
    }>
      <form className="form" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <label className="field span2"><span>Name der Vorlage</span><input value={name} onChange={(e) => setName(e.target.value)} autoFocus /></label>
        <p className="muted span2">Übernommen werden alle {data.resolved.entries.length} Einträge (inkl. geerbter), Container sowie Essen- und Wasserplanung. Packstatus und Datum nicht.</p>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

function ApplyTemplateDialog({ data, onClose }: { data: TripData; onClose: () => void }) {
  const [tpls, setTpls] = useState<ID[]>([]);
  const [msg, setMsg] = useState('');
  return (
    <Modal title="Vorlage einfügen" onClose={onClose} footer={
      <><span className="spacer" /><button className="btn" onClick={onClose}>Schließen</button>
        <button className="btn primary" disabled={!tpls.length} onClick={async () => {
          let n = 0;
          const ids = data.templates.filter((t) => tpls.includes(t.id)).map((t) => t.id);
          for (const t of ids) n += await applyTemplate(t, data.trip.id);
          if (!data.trip.isTemplate) await linkTemplates(data.trip.id, ids);
          setMsg(`${n} Gegenstand/Gegenstände hinzugefügt.`);
          setTpls([]);
        }}>Einfügen</button></>
    }>
      {data.templates.length === 0 ? <p className="muted">Es gibt noch keine Vorlagen.</p> : (
        <div className="form">
          <div className="field span2">
            <span>Vorlagen (mehrere möglich)</span>
            <TemplatePicker templates={data.templates} value={tpls} onChange={setTpls} />
          </div>
          <p className="muted span2">Fehlende Gegenstände werden ergänzt, vorhandene bleiben unverändert. Container werden über den Namen zugeordnet. So lassen sich mehrere Vorlagen kombinieren, z. B. „Basis“ + „Winter“.</p>
          {msg && <p className="ok span2">{msg}</p>}
        </div>
      )}
    </Modal>
  );
}
