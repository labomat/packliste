/**
 * Fotos der Gegenstände: beim Aufnehmen verkleinern, lokal speichern,
 * bei Bedarf vom Server nachladen und nicht mehr benötigte aufräumen.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { db, newId, type ID } from './db';
import { downloadPhoto } from './sync';

export type PhotoSize = 'full' | 'thumb';
/** Kantenlänge höchstens, Startqualität und Dateigröße höchstens */
const SPEC = {
  full: { max: 1000, quality: 0.72, bytes: 150 * 1024, minEdge: 480 },
  thumb: { max: 240, quality: 0.72, bytes: 10 * 1024, minEdge: 120 },
} as const;

type Source = ImageBitmap | HTMLImageElement;

async function load(file: Blob): Promise<Source> {
  try {
    // dreht Handyfotos anhand der EXIF-Angabe richtig herum
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch { /* älterer Browser → über <img> */ }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } catch {
    throw new Error('Das Bild kann nicht gelesen werden (Format wird vom Browser nicht unterstützt).');
  } finally {
    URL.revokeObjectURL(url);
  }
}

function encode(src: Source, edge: number, quality: number): Promise<Blob> {
  const w = 'naturalWidth' in src ? src.naturalWidth : src.width;
  const h = 'naturalHeight' in src ? src.naturalHeight : src.height;
  const f = Math.min(1, edge / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * f));
  canvas.height = Math.max(1, Math.round(h * f));
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff'; // transparente PNGs nicht schwarz werden lassen
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Bild konnte nicht umgewandelt werden.'))), 'image/jpeg', quality));
}

/**
 * Bild in die Größenvorgabe bringen: erst die Qualität senken (bis 0,5),
 * reicht das nicht, zusätzlich die Kantenlänge schrittweise verkleinern.
 */
async function shrink(src: Source, size: PhotoSize): Promise<Blob> {
  const spec = SPEC[size];
  let edge: number = spec.max;
  let quality: number = spec.quality;
  for (;;) {
    const b = await encode(src, edge, quality);
    if (b.size <= spec.bytes) return b;
    if (quality > 0.5) quality = Math.max(0.5, quality - 0.08);
    else if (edge > spec.minEdge) edge = Math.max(spec.minEdge, Math.round(edge * 0.85));
    else return b; // kleiner geht es nicht sinnvoll
  }
}

/** Aufgenommenes/gewähltes Bild verkleinern (noch nicht speichern) */
export async function processPhoto(file: Blob): Promise<{ full: Blob; thumb: Blob }> {
  const src = await load(file);
  try {
    return { full: await shrink(src, 'full'), thumb: await shrink(src, 'thumb') };
  } finally {
    if ('close' in src) src.close();
  }
}

/** Neues Foto speichern; wird beim nächsten Abgleich hochgeladen */
export async function storePhoto(p: { full: Blob; thumb: Blob }): Promise<ID> {
  const id = newId();
  await db.photos.put({ id, full: p.full, thumb: p.thumb, pending: 1, t: Date.now() });
  // Fotos sollen nicht bei Speicherknappheit verschwinden
  navigator.storage?.persist?.().catch(() => {});
  return id;
}

/** Fotos löschen, auf die kein Gegenstand mehr verweist (frisch angelegte bleiben 10 Minuten verschont) */
export async function gcLocalPhotos() {
  const refs = new Set<string>();
  await db.items.each((i) => { if (i.photo) refs.add(i.photo); });
  const limit = Date.now() - 10 * 60_000;
  const del: ID[] = [];
  await db.photos.each((p) => { if (!refs.has(p.id) && !(p.t && p.t > limit)) del.push(p.id); });
  if (del.length) await db.photos.bulkDelete(del);
}

// ---------- Ein/aus ----------

/**
 * Fotos verwenden? (Einstellung „Fotos deaktivieren“, Standard: nicht deaktiviert)
 * Aus blendet nur die Oberfläche aus – Fotos und Verweise bleiben erhalten und werden weiter abgeglichen.
 */
export function usePhotosEnabled(): boolean {
  return useLiveQuery(async () => (await db.settings.get('photosEnabled'))?.value !== false, []) ?? false;
}

export function setPhotosEnabled(on: boolean) {
  return db.settings.put({ key: 'photosEnabled', value: on });
}

// ---------- Anzeige ----------

const inflight = new Map<string, Promise<void>>();
const failedAt = new Map<string, number>();

function fetchMissing(id: ID, size: PhotoSize) {
  const k = id + '|' + size;
  if (inflight.has(k) || Date.now() - (failedAt.get(k) ?? 0) < 60_000) return;
  const p = (async () => {
    const blob = await downloadPhoto(id, size).catch(() => null);
    if (!blob) { failedAt.set(k, Date.now()); return; }
    await db.transaction('rw', db.photos, async () => {
      const cur = await db.photos.get(id);
      await db.photos.put({ ...(cur ?? { id }), [size]: blob });
    });
  })().finally(() => inflight.delete(k));
  inflight.set(k, p);
}

/**
 * Objekt-URL eines Fotos. Fehlt es lokal, wird es vom Server geholt und danach offline behalten.
 * Beim großen Foto dient bis dahin die Vorschau als Ersatz.
 */
export function usePhotoUrl(id: ID | undefined, size: PhotoSize): string | undefined {
  const blob = useLiveQuery(async () => {
    if (!id) return null;
    const p = await db.photos.get(id);
    return p?.[size] ?? (size === 'full' ? p?.thumb : undefined) ?? null;
  }, [id, size]);
  const exact = useLiveQuery(async () => (id ? !!(await db.photos.get(id))?.[size] : true), [id, size]);
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!blob) { setUrl(undefined); return; }
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  useEffect(() => {
    if (id && exact === false) fetchMissing(id, size);
  }, [id, size, exact]);
  return url;
}
