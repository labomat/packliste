import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useRef, useState } from 'react';
import { exportAll, importAll, importInventoryCsv, importLighterPack, seedExample } from '../actions';
import { db } from '../db';
import { NumInput } from '../components/ui';
import { Icon } from '../icons';
import { go } from '../router';
import { setPhotosEnabled, usePhotosEnabled } from '../photos';
import { CAT_FILTER_MOBILE, CAT_FILTER_MODES, setBoolSetting, setSetting, TEMPLATES_COUNT, useBoolSetting, useChoiceSetting, type CatFilterMode } from '../settings';
import { readSyncCodeFromPhoto, syncQr } from '../syncCode';
import { checkServer, connectSync, defaultSyncUrl, disconnectSync, generateSyncKey, getSyncConfig, syncNow, useSyncStatus } from '../sync';

export function SettingsPage() {
  const bodyWeight = useLiveQuery(() => db.settings.get('bodyWeight'), []);
  const counts = useLiveQuery(async () => ({ items: await db.items.count(), trips: await db.trips.count() }), []);
  const [msg, setMsg] = useState<{ card: 'backup' | 'import'; text: string; error: boolean } | null>(null);
  const [persisted, setPersisted] = useState<boolean | undefined>();
  const [withPhotos, setWithPhotos] = useState(false);
  const photosOn = usePhotosEnabled();
  const templatesCount = useBoolSetting(TEMPLATES_COUNT, true);
  const catLook = useChoiceSetting(CAT_FILTER_MOBILE, CAT_FILTER_MODES, 'scroll');
  const photoInfo = useLiveQuery(async () => {
    let bytes = 0, n = 0;
    await db.photos.each((p) => { n++; bytes += (p.full?.size ?? 0) + (p.thumb?.size ?? 0); });
    return { n, mb: bytes / 1048576 };
  }, []);

  useEffect(() => {
    navigator.storage?.persisted?.().then(setPersisted).catch(() => {});
  }, []);

  const download = async () => {
    const data = await exportAll(photosOn && withPhotos);
    const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `packliste-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    await db.settings.put({ key: 'lastExport', value: Date.now() });
  };

  // Meldung direkt in der Karte anzeigen, in der die Aktion ausgelöst wurde
  const show = (card: 'backup' | 'import', text: string, error = false) => setMsg({ card, text, error });

  const readFile = (card: 'backup' | 'import', accept: string, cb: (text: string, name: string) => Promise<void>) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    // im Dokument verankern – sonst feuern manche Browser (v. a. Safari) kein change-Ereignis
    input.style.display = 'none';
    document.body.appendChild(input);
    const cleanup = () => input.remove();
    input.addEventListener('cancel', cleanup);
    input.addEventListener('change', async () => {
      const f = input.files?.[0];
      cleanup();
      if (!f) return;
      show(card, `„${f.name}“ wird eingelesen…`);
      try {
        await cb(await readText(f), f.name);
      } catch (e) {
        show(card, 'Fehler: ' + (e as Error).message, true);
      }
    });
    input.click();
  };

  return (
    <div className="page">
      <header className="page-head"><h1>Einstellungen</h1></header>

      <div className="card">
        <h3>Persönlich</h3>
        <div className="form compact">
          <label className="field">
            <span>Körpergewicht (für Verhältnis Rucksack/Körper)</span>
            <NumInput value={bodyWeight?.value as number | undefined} suffix="kg" min={0} chars={5}
              onChange={(v) => (v ? db.settings.put({ key: 'bodyWeight', value: v }) : db.settings.delete('bodyWeight'))} />
          </label>
          <div className="span2">
          <label className="toggle">
            <input type="checkbox" checked={!photosOn} onChange={(e) => setPhotosEnabled(!e.target.checked)} />
            Fotos deaktivieren
          </label>
          <p className="muted small" style={{ margin: '2px 0 0' }}>
            Blendet Fotos bei den Gegenständen aus – weder Anzeige noch neue Fotos. Vorhandene Fotos bleiben erhalten
            und erscheinen wieder, sobald du den Haken entfernst.
            {!photosOn && !!photoInfo?.n && <> Derzeit {photoInfo.n} Foto{photoInfo.n > 1 ? 's' : ''} auf diesem Gerät.</>}
          </p>
          </div>
          <div className="span2">
          <label className="toggle">
            <input type="checkbox" checked={templatesCount} onChange={(e) => setBoolSetting(TEMPLATES_COUNT, e.target.checked)} />
            Vorlagen zählen als Listen
          </label>
          <p className="muted small" style={{ margin: '2px 0 0' }}>
            Gilt für „Nur ungenutzte“ im Inventar. Ohne Haken gilt ein Gegenstand auch dann als ungenutzt,
            wenn er nur in Vorlagen steckt.
          </p>
          </div>
          <div className="field span2">
            <span>Kategorie-Filter auf dem Handy</span>
            <div className="segmented" style={{ alignSelf: 'flex-start' }}>
              {([['scroll', 'Scrollen'], ['wrap', 'Alle zeigen'], ['icons', 'Nur Icons']] as [CatFilterMode, string][]).map(([k, l]) => (
                <button key={k} type="button" aria-pressed={catLook === k} onClick={() => setSetting(CAT_FILTER_MOBILE, k)}>{l}</button>
              ))}
            </div>
          </div>
        </div>
      </div>

      <SyncCard hasData={(counts?.items ?? 0) + (counts?.trips ?? 0) > 0} />

      <div className="card">
        <h3>Daten sichern & übertragen</h3>
        <p className="muted">
          Deine Daten liegen lokal in diesem Browser ({counts?.items ?? 0} Gegenstände, {counts?.trips ?? 0} Trips/Vorlagen).
          Eine Sicherungsdatei ist zusätzlich zur Synchronisation sinnvoll – oder für Geräte ohne Zugriff auf den Server.
        </p>
        <div className="btn-row">
          <button className="btn primary" onClick={download}>Sicherung herunterladen (JSON)</button>
          <button className="btn" onClick={() => readFile('backup', '.json,application/json', async (text) => {
            if (!confirm('Sicherung einspielen? Alle aktuellen Daten in diesem Browser werden ersetzt.')) { setMsg(null); return; }
            await importAll(JSON.parse(text));
            show('backup', 'Sicherung eingespielt.');
          })}>Sicherung einspielen…</button>
        </div>
        {photosOn && !!photoInfo?.n && (
          <label className="toggle small">
            <input type="checkbox" checked={withPhotos} onChange={(e) => setWithPhotos(e.target.checked)} />
            Fotos einschließen ({photoInfo.n} auf diesem Gerät, ca. {photoInfo.mb < 1 ? '< 1' : Math.round(photoInfo.mb * 1.35)} MB)
          </label>
        )}
        <Msg m={msg?.card === 'backup' ? msg : null} />
        {persisted === false && (
          <p className="small">
            <button className="link" onClick={async () => setPersisted(await navigator.storage.persist())}>Dauerhaften Speicher anfordern</button>
            <span className="muted"> – verhindert, dass der Browser die Daten bei Speicherknappheit löscht.</span>
          </p>
        )}
        {persisted && <p className="muted small"><Icon name="check" className="inline-icon" /> Dauerhafter Speicher aktiv.</p>}
      </div>

      <div className="card">
        <h3>Import</h3>
        <p className="muted">
          <strong>Inventar-CSV:</strong> Spalten <code>Name; Kategorien; Gewicht (g); Notiz; Art</code> (mehrere Kategorien mit Komma, Art „Verbrauch“ für Verbrauchsmaterial).
          Bereits vorhandene Namen werden übersprungen.<br />
          <strong>LighterPack:</strong> In deiner Liste auf „Export to CSV“ klicken und die Datei hier laden. Gegenstände landen im Inventar und als neuer Trip.
        </p>
        <div className="btn-row">
          <button className="btn" onClick={() => readFile('import', '.csv,text/csv,text/plain', async (text) => {
            const r = await importInventoryCsv(text);
            if (!r.added && !r.skipped) throw new Error('Die Datei enthält keine Gegenstände (nur Kopfzeile oder leere Namen).');
            show('import', `${r.added} Gegenstände ins Inventar übernommen${r.skipped ? `, ${r.skipped} schon vorhanden (übersprungen)` : ''}${r.newCats ? `, ${r.newCats} neue Kategorien` : ''}.`);
          })}>Inventar-CSV importieren…</button>
          <button className="btn" onClick={() => readFile('import', '.csv,text/csv,text/plain', async (text, name) => {
            const r = await importLighterPack(text, name.replace(/\.csv$/i, ''));
            show('import', `${r.items} Gegenstände importiert.`);
            go('trip/' + r.tripId);
          })}>LighterPack-CSV importieren…</button>
          <button className="btn" onClick={async () => {
            await seedExample();
            show('import', 'Beispieldaten angelegt.');
          }}>Beispieldaten laden</button>
        </div>
        <Msg m={msg?.card === 'import' ? msg : null} />
      </div>

      <p className="muted small">Packliste v{__APP_VERSION__}</p>
    </div>
  );
}

/** Liest Text als UTF-8; Excel speichert „CSV (Trennzeichen-getrennt)“ aber als Windows-1252 → dann so lesen */
async function readText(f: File): Promise<string> {
  const buf = await f.arrayBuffer();
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder('windows-1252').decode(buf);
  }
}

function Msg({ m }: { m: { text: string; error: boolean } | null }) {
  return m ? <p className={m.error ? 'error' : 'ok'} role="status">{m.text}</p> : null;
}

function fmtTime(ms?: number) {
  if (!ms) return 'noch nie';
  const d = new Date(ms);
  const today = new Date().toDateString() === d.toDateString();
  return (today ? 'heute ' : d.toLocaleDateString('de-DE') + ' ') + d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
}

function SyncCard({ hasData }: { hasData: boolean }) {
  const status = useSyncStatus();
  const pending = useLiveQuery(() => db.outbox.count(), []);
  const cfg = status.state === 'off' ? null : getSyncConfig();
  const [url, setUrl] = useState(defaultSyncUrl);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [choice, setChoice] = useState<number | null>(null); // Datensätze auf dem Server, wenn Rückfrage nötig
  const [showKey, setShowKey] = useState(false);
  const [copied, setCopied] = useState<boolean | null>(null);
  const copyKey = async (k: string) => {
    const ok = await copyText(k);
    setCopied(ok);
    setTimeout(() => setCopied(null), 2000);
  };

  const photo = useRef<HTMLInputElement>(null);
  // Werte aus einem abfotografierten Code (state wäre beim direkten Verbinden noch nicht aktualisiert)
  const scanned = useRef<{ url: string; key: string } | null>(null);

  const connect = async (mode?: 'replace' | 'merge') => {
    setErr('');
    setBusy(true);
    try {
      const u = (scanned.current?.url ?? url).trim();
      const k = (scanned.current?.key ?? key).trim();
      if (!mode) {
        const { records } = await checkServer(u, k);
        if (records > 0 && hasData) { setChoice(records); return; }
        mode = records > 0 ? 'replace' : 'merge';
      }
      setChoice(null);
      await connectSync(u, k, mode);
      scanned.current = null;
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const scanPhoto = async (file?: File) => {
    if (!file) return;
    setErr('');
    setBusy(true);
    try {
      const code = await readSyncCodeFromPhoto(file);
      scanned.current = code;
      setUrl(code.url);
      setKey(code.key);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
      return;
    }
    await connect();
  };

  if (!cfg) {
    return (
      <div className="card">
        <h3>Synchronisation</h3>
        <p className="muted">
          Gleicht deine Daten über <code>sync.php</code> auf deinem NAS oder Webspace zwischen Geräten ab.
          Alle Geräte mit demselben Sync-Schlüssel teilen sich die Daten – erzeuge ihn auf dem ersten Gerät und gib ihn auf den anderen ein.
          Einfacher: Auf dem verbundenen Gerät unter <b>Code anzeigen</b> den QR-Code öffnen und ihn hier abfotografieren.
        </p>
        <div className="btn-row">
          <button type="button" className="btn primary" disabled={busy} onClick={() => photo.current?.click()}>
            <Icon name="qr_code_scanner" />{busy ? 'Verbinde…' : 'Code abfotografieren'}
          </button>
          <input ref={photo} type="file" accept="image/*" capture="environment" hidden
            onChange={(e) => { scanPhoto(e.target.files?.[0]); e.target.value = ''; }} />
        </div>
        <p className="muted small">Oder von Hand eingeben:</p>
        <div className="form">
          <label className="field">
            <span>Server-Adresse</span>
            <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…/packliste/sync.php" />
          </label>
          <label className="field">
            <span>Sync-Schlüssel</span>
            <div className="inline">
              <input value={key} onChange={(e) => setKey(e.target.value)} placeholder="mind. 16 Zeichen" autoComplete="off" spellCheck={false} className="mono grow" />
              <button type="button" className="btn" onClick={() => setKey(generateSyncKey())}>Neu erzeugen</button>
            </div>
          </label>
        </div>
        {choice === null ? (
          <div className="btn-row">
            <button className="btn" disabled={busy || key.trim().length < 16 || !url.trim()} onClick={() => { scanned.current = null; connect(); }}>
              {busy ? 'Verbinde…' : 'Verbinden'}
            </button>
          </div>
        ) : (
          <div className="sync-choice">
            <p>Auf dem Server liegen schon {choice} Datensätze, und auf diesem Gerät gibt es eigene Daten. Was soll passieren?</p>
            <div className="btn-row">
              <button className="btn primary" disabled={busy} onClick={() => connect('replace')}>Daten vom Server übernehmen</button>
              <button className="btn" disabled={busy} onClick={() => connect('merge')}>Zusammenführen</button>
              <button className="btn" disabled={busy} onClick={() => setChoice(null)}>Abbrechen</button>
            </div>
            <p className="muted small">
              „Übernehmen“ ersetzt die Daten auf diesem Gerät. „Zusammenführen“ lädt die Daten dieses Geräts zusätzlich hoch –
              gleiche Kategorien von beiden Geräten erscheinen dann doppelt.
            </p>
          </div>
        )}
        {err && <p className="error">{err}</p>}
      </div>
    );
  }

  return (
    <div className="card">
      <h3>Synchronisation</h3>
      <p className={'sync-status ' + status.state}>
        <Icon name={status.state === 'error' ? 'cloud_off' : status.state === 'syncing' ? 'sync' : 'cloud_done'} className="inline-icon" />{' '}
        {status.state === 'error' ? <>Fehler: {status.error}</> : status.state === 'syncing' ? 'Synchronisiere…' : <>Synchronisiert {fmtTime(status.lastSync ?? cfg.lastSync)}</>}
        {!!pending && status.state !== 'syncing' && <span className="muted"> · {pending} Änderung{pending > 1 ? 'en' : ''} ausstehend</span>}
      </p>
      <p className="muted small">Server: {cfg.url}</p>
      {showKey && <SyncQr url={cfg.url} syncKey={cfg.key} />}
      {showKey && (
        <p className="small">
          Sync-Schlüssel (auf anderen Geräten eingeben):{' '}
          <button type="button" className="key-copy mono" onClick={() => copyKey(cfg.key)} title="In die Zwischenablage kopieren">
            {cfg.key}<Icon name={copied ? 'check' : 'content_copy'} className="inline-icon" />
          </button>
          {copied !== null && <span className={copied ? 'muted' : 'error'}> {copied ? 'kopiert' : 'Kopieren nicht möglich – bitte markieren'}</span>}
        </p>
      )}
      <div className="btn-row">
        <button className="btn primary" disabled={status.state === 'syncing'} onClick={() => syncNow()}>Jetzt synchronisieren</button>
        <button className="btn" onClick={() => setShowKey(!showKey)}><Icon name="qr_code_2" />{showKey ? 'Code verbergen' : 'Code anzeigen'}</button>
        <button className="btn" onClick={() => confirm('Synchronisation auf diesem Gerät beenden? Die Daten bleiben hier und auf dem Server erhalten.') && disconnectSync()}>Trennen</button>
      </div>
    </div>
  );
}

/** Text in die Zwischenablage – über http (ohne sicheren Kontext) fehlt navigator.clipboard, dann per execCommand */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* Fallback unten */ }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;';
  document.body.appendChild(ta);
  ta.select();
  ta.setSelectionRange(0, text.length);
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  return ok;
}

/** Sync-Einstellungen als QR-Code zum Abfotografieren mit einem neuen Gerät */
function SyncQr({ url, syncKey }: { url: string; syncKey: string }) {
  const qr = useMemo(() => syncQr(url, syncKey), [url, syncKey]);
  return (
    <figure className="sync-qr">
      <svg viewBox={`0 0 ${qr.size} ${qr.size}`} role="img" aria-label="QR-Code mit Server-Adresse und Sync-Schlüssel" shapeRendering="crispEdges">
        <rect width={qr.size} height={qr.size} fill="#fff" />
        <path d={qr.path} fill="#000" />
      </svg>
      <figcaption className="muted small">
        Auf dem neuen Gerät unter Einstellungen → Synchronisation „Code abfotografieren“ tippen und nah herangehen,
        sodass der Code einen großen Teil des Fotos füllt.
        Der Code enthält deinen Sync-Schlüssel – nur deinen eigenen Geräten zeigen.
      </figcaption>
    </figure>
  );
}
