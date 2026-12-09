// Wandelt "Ausrüstung 1" der Excel-Packliste in eine Inventar-CSV für die Packliste-App
const X = require('xlsx');
const fs = require('fs');
const wb = X.readFile(process.argv[2]);
const rows = X.utils.sheet_to_json(wb.Sheets['Ausrüstung 1'], { header: 1, defval: '' });

const CAT = { Rucksack: 'Tragen', Schlafen: 'Schlafen', Küche: 'Küche', Körperpflege: 'Hygiene', Bekleidung: 'Kleidung',
  Sonstiges: 'Sonstiges', Technik: 'Elektronik', Foto: 'Foto', Verbrauch: 'Sonstiges' };
// zusätzliche/abweichende Kategorien nach Namen
const EXTRA = [
  [/^Zelt/i, ['Unterkunft', 'Schlafen']],
  [/Packsack|Packbeutel|Regenhülle|Kleidungsnetz|Kleindungsnetz/i, ['Tragen']],
  [/Trinksystem|Nalgene|Wasserbeutel/i, ['Wasser']],
  [/Erste Hilfe|Nasenspray|ASS|Halstabletten|Desinfektion|Bepanten|Herpes|Rettungsdecke/i, ['Erste Hilfe']],
  [/Erste Hilfe|Nasenspray|ASS|Halstabletten|Bepanten|Herpes/i, ['-Hygiene']],
  [/Schuhe|Sneakers|Sandalen|Flipflops|Socken|Schnürsenkel/i, ['Schuhe']],
  [/Stirnlampe|Taschenlampe/i, ['Beleuchtung']],
  [/Solaruhr|iPhone/i, ['Navigation']],
  [/Reisepass|Führerschein|Tauchschein|Brieftasche/i, ['Dokumente', '-Sonstiges']],
  [/Gaskartusche/i, ['Küche', '-Sonstiges']],
  [/Toilettenpapier/i, ['Hygiene', '-Sonstiges']],
  [/Messer|Minitool/i, ['Werkzeug']],
];
const CONSUMABLE = /Sonnencreme|Zahnpasta|Rasierseife|Desinfektionsspray|Sagrotan|Gaskartusche|Toilettenpapier/i;
const SKIP = /^(Wasser|Verpflegung pro Tag)$/i; // übernimmt der Essen-/Wasserrechner

let section = '';
const out = [];
for (const r of rows.slice(1)) {
  const [a, nameRaw, w, note] = r;
  const name = String(nameRaw).trim().replace(/\s{2,}/g, ' ');
  if (!name && a && !/^\|*$/.test(a)) { section = String(a).trim(); continue; }
  if (!name || SKIP.test(name)) continue;
  let cats = [CAT[section] ?? section];
  for (const [re, add] of EXTRA) if (re.test(name)) for (const c of add) {
    if (c.startsWith('-')) cats = cats.filter((x) => x !== c.slice(1)); else if (!cats.includes(c)) cats.push(c);
  }
  const notes = [String(note).trim(), w === '' ? 'Gewicht fehlt' : ''].filter(Boolean).join(' · ');
  out.push({ name, cats, weight: w === '' ? 0 : Number(w), notes, kind: CONSUMABLE.test(name) ? 'Verbrauch' : 'Ausrüstung' });
}
const esc = (s) => (/[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s);
const csv = ['Name;Kategorien;Gewicht (g);Notiz;Art',
  ...out.map((o) => [o.name, o.cats.join(', '), String(o.weight), o.notes, o.kind].map(esc).join(';'))].join('\r\n');
fs.writeFileSync(process.argv[3], '﻿' + csv, 'utf8');
const cc = {}; out.forEach((o) => o.cats.forEach((c) => (cc[c] = (cc[c] ?? 0) + 1)));
console.log(out.length, 'Gegenstände'); console.log(cc);
console.log('Verbrauch:', out.filter((o) => o.kind === 'Verbrauch').map((o) => o.name).join(', '));
console.log('ohne Gewicht:', out.filter((o) => !o.weight).map((o) => o.name).join(', '));
