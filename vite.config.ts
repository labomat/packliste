import { defineConfig, type Plugin } from 'vite';

/**
 * Nur Entwicklung: bildet sync.php im Arbeitsspeicher nach (gleiches Protokoll),
 * damit sich der Abgleich ohne PHP testen lässt. Im Build wird die echte sync.php verwendet.
 */
function devSyncServer(): Plugin {
  type Row = { table: string; key: unknown; t: number; seq: number; v: string | null };
  const stores = new Map<string, { seq: number; rows: Map<string, Row> }>();
  const photos = new Map<string, Uint8Array>();
  return {
    name: 'dev-sync-server',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/sync.php', (rawReq, res) => {
        // ohne @types/node: nur die benötigten Teile der Anfrage typisieren
        const req = rawReq as unknown as {
          headers: Record<string, string | undefined>; method?: string; url?: string; on(ev: string, f: (c?: unknown) => void): void;
        };
        const send = (code: number, body: unknown) => {
          res.statusCode = code;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(body));
        };
        const key = String(req.headers['x-sync-key'] ?? '');
        if (key.length < 16) return send(401, { error: 'Sync-Schlüssel fehlt oder ist zu kurz (mind. 16 Zeichen).' });
        let store = stores.get(key);
        if (!store) stores.set(key, (store = { seq: 0, rows: new Map() }));
        const st = store;
        const q = new URLSearchParams((req.url ?? '').split('?')[1] ?? '');
        const photo = q.get('photo');
        if (photo) {
          const pk = key + '|' + photo + '|' + (q.get('size') === 'thumb' ? 'thumb' : 'full');
          if (req.method === 'GET') {
            const data = photos.get(pk);
            if (!data) return send(404, { error: 'Foto nicht gefunden.' });
            res.statusCode = 200;
            res.setHeader('Content-Type', 'image/jpeg');
            return res.end(data);
          }
          const chunks: Uint8Array[] = [];
          req.on('data', (c) => chunks.push(c as Uint8Array));
          req.on('end', () => {
            const all = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
            let o = 0;
            for (const c of chunks) { all.set(c, o); o += c.length; }
            if (all[0] !== 0xff || all[1] !== 0xd8) return send(415, { error: 'Nur JPEG-Fotos werden angenommen.' });
            photos.set(pk, all);
            send(200, { ok: true });
          });
          return;
        }
        if (req.method === 'GET') return send(200, { seq: st.seq, records: [...st.rows.values()].filter((r) => r.v !== null).length });
        let body = '';
        req.on('data', (c: unknown) => (body += String(c)));
        req.on('end', () => {
          const input = JSON.parse(body || '{}') as { since?: number; changes?: Omit<Row, 'seq'>[] };
          for (const c of input.changes ?? []) {
            const id = c.table + '|' + JSON.stringify(c.key);
            const old = st.rows.get(id);
            if (old && old.t > c.t) continue;
            st.rows.set(id, { ...c, v: typeof c.v === 'string' ? c.v : null, seq: ++st.seq });
          }
          const since = input.since ?? 0;
          send(200, { seq: st.seq, changes: [...st.rows.values()].filter((r) => r.seq > since).map(({ seq: _s, ...r }) => r) });
        });
      });
    },
  };
}
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import pkg from './package.json';

// base './' → die gebaute App läuft in jedem Unterordner (NAS, Webspace)
export default defineConfig({
  base: './',
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  // Projekt liegt auf einem Netzlaufwerk (NAS) → Dateiänderungen per Polling erkennen
  server: { watch: { usePolling: true, interval: 300 } },
  plugins: [
    devSyncServer(),
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Packliste',
        short_name: 'Packliste',
        description: 'Ausrüstungslisten, Gewichte und Packen für Touren und Reisen',
        lang: 'de',
        start_url: './',
        scope: './',
        display: 'standalone',
        background_color: '#f6f7f5',
        theme_color: '#2f6f5e',
        icons: [
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' },
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
        ],
      },
      workbox: { globPatterns: ['**/*.{js,css,html,svg,png,woff2}'] },
    }),
  ],
});
