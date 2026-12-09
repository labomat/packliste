/**
 * Sync-Einstellungen als QR-Code: auf dem ersten Gerät anzeigen, auf dem neuen Gerät abfotografieren.
 * Gelesen wird aus einem Foto (nicht aus dem Live-Kamerabild) – das funktioniert auch, wenn die App
 * per http vom NAS kommt, wo der Browser keinen Kamerazugriff erlaubt.
 */
import jsQR from 'jsqr';
import { encode } from 'uqr';

const PREFIX = 'PACKLISTE-SYNC';
const OTHER = { prefix: 'TAUCHLOG-SYNC', msg: 'Das ist der Code der Tauchlog-App – bitte den Code aus den Einstellungen der Packliste fotografieren.' };
const WRONG = 'Das ist kein Packliste-Sync-Code.';

/** Inhalt des Codes: Kennung, Server-Adresse und Schlüssel */
export function syncCodeText(url: string, key: string) {
  return [PREFIX, url, key].join('\n');
}

/** QR-Code als SVG-Pfad (ein Quadrat je dunklem Modul) samt Kantenlänge in Modulen, mit Ruhezone */
export function syncQr(url: string, key: string): { size: number; path: string } {
  const qr = encode(syncCodeText(url, key), { ecc: 'M', border: 4 });
  let path = '';
  qr.data.forEach((row, y) => row.forEach((dark, x) => { if (dark) path += `M${x},${y}h1v1h-1z`; }));
  return { size: qr.size, path };
}

/** Text aus dem Code zerlegen; null, wenn es kein Sync-Code dieser App ist */
export function parseSyncCode(text: string): { url: string; key: string } | null {
  const [p, url, key] = text.trim().split(/\r?\n/);
  if (p !== PREFIX || !url || !key || !/^https?:\/\//.test(url)) return null;
  return { url: url.trim(), key: key.trim() };
}

/**
 * Bild laden (beachtet die EXIF-Drehung von Handyfotos). Die Objekt-URL bleibt bis zum Ende des Lesens
 * gültig: Safari wirft große dekodierte Bilder gern wieder aus dem Speicher und lädt sie dann neu.
 */
async function withImage<T>(file: Blob, f: (img: HTMLImageElement) => Promise<T>): Promise<T> {
  const u = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = u;
    await img.decode();
    return await f(img);
  } finally {
    URL.revokeObjectURL(u);
  }
}

type Region = { x: number; y: number; w: number; h: number; edge: number; blur: number };

/**
 * Weichzeichnen (zweimal Kastenfilter, je Richtung getrennt) auf den Helligkeitswerten. Gegen das Moiré,
 * das entsteht, wenn man einen Bildschirm fotografiert – daran scheitert die QR-Erkennung sonst.
 * Eigene Umsetzung, weil Safari ctx.filter auf Zeichenflächen nicht zuverlässig kann.
 */
function blurGray(d: Uint8ClampedArray, w: number, h: number, r: number) {
  const a = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) a[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  const b = new Float32Array(w * h);
  const n = 2 * r + 1;
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < h; y++) { // waagerecht
      let s = 0;
      for (let k = -r; k <= r; k++) s += a[y * w + Math.min(w - 1, Math.max(0, k))];
      for (let x = 0; x < w; x++) {
        b[y * w + x] = s / n;
        s += a[y * w + Math.min(w - 1, x + r + 1)] - a[y * w + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x++) { // senkrecht
      let s = 0;
      for (let k = -r; k <= r; k++) s += b[Math.min(h - 1, Math.max(0, k)) * w + x];
      for (let y = 0; y < h; y++) {
        a[y * w + x] = s / n;
        s += b[Math.min(h - 1, y + r + 1) * w + x] - b[Math.max(0, y - r) * w + x];
      }
    }
  }
  for (let i = 0; i < w * h; i++) d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = a[i];
}

/** Bildausschnitt (in Bildpixeln) auf höchstens edge Pixel Kantenlänge verkleinert, ggf. weichgezeichnet, an jsQR geben */
function tryRegion(img: HTMLImageElement, r: Region): string | null {
  const f = Math.min(1, r.edge / Math.max(r.w, r.h));
  const w = Math.max(1, Math.round(r.w * f)), h = Math.max(1, Math.round(r.h * f));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  c.width = c.height = 0; // Speicher sofort freigeben (iOS begrenzt den Canvas-Speicher)
  if (r.blur) blurGray(data, w, h, r.blur);
  return jsQR(data, w, h, { inversionAttempts: 'attemptBoth' })?.data || null;
}

type Detector = new (o: object) => { detect(s: CanvasImageSource): Promise<{ rawValue: string }[]> };

/**
 * QR-Code im Bild suchen. Handyfotos vom Bildschirm zeigen den Code oft klein und etwas unscharf –
 * deshalb nacheinander: eingebaute Erkennung des Browsers (falls vorhanden), ganzes Bild in mehreren
 * Größen, dann Ausschnitte aus der Mitte in voller Auflösung (wirkt wie Heranzoomen).
 */
async function findCode(img: HTMLImageElement): Promise<string | null> {
  const BD = (window as unknown as { BarcodeDetector?: Detector }).BarcodeDetector;
  if (BD) {
    try {
      const hit = (await new BD({ formats: ['qr_code'] }).detect(img))[0]?.rawValue;
      if (hit) return hit;
    } catch { /* nicht unterstützt */ }
  }
  const W = img.naturalWidth, H = img.naturalHeight, M = Math.max(W, H);
  const whole = (edge: number, blur: number): Region => ({ x: 0, y: 0, w: W, h: H, edge, blur });
  // erst schnell und scharf, dann weichgezeichnet (Moiré vom Bildschirm), dann größer und Ausschnitte
  const regions: Region[] = [whole(1000, 0), whole(1200, 1), whole(1200, 2), whole(1600, 2), whole(800, 1), whole(1600, 0)];
  if (M > 2000) regions.push(whole(2400, 2), whole(2400, 0));
  for (const part of [0.6, 0.4, 0.25]) {
    const w = W * part, h = H * part;
    for (const blur of [0, 2]) regions.push({ x: (W - w) / 2, y: (H - h) / 2, w, h, edge: 1600, blur });
  }
  for (const r of regions) {
    const hit = tryRegion(img, r);
    if (hit) return hit;
    await new Promise((res) => setTimeout(res)); // Oberfläche zwischendurch reagieren lassen
  }
  return null;
}

/** Sync-Code aus einem Foto lesen */
export async function readSyncCodeFromPhoto(file: Blob): Promise<{ url: string; key: string }> {
  const found = await withImage(file, findCode);
  if (!found) throw new Error('Im Foto wurde kein Code gefunden. Bitte näher herangehen, sodass der Code einen großen Teil des Fotos füllt, und Spiegelungen vermeiden.');
  const code = parseSyncCode(found);
  if (!code) throw new Error(found.startsWith(OTHER.prefix) ? OTHER.msg : WRONG);
  return code;
}
