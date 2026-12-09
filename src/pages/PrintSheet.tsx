import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { CONTAINER_KIND_LABEL, countedWeight, entryParts, fmtDateRange, fmtWeight, sortItems, tripDays, wornContainerId, type Entry } from '../logic';
import type { Item } from '../db';
import type { TripData } from '../useTripData';

export type PrintLayout = 'a4' | 'a5x2';

type Group = { key: string; title: string; sub?: string; entries: Entry[] };

/**
 * Druckansicht der Packliste. Wird nur beim Drucken eingeblendet; über den
 * Druckdialog des Browsers lässt sie sich als PDF speichern.
 */
export function PrintSheet({ data, groupBy, layout, onDone }: { data: TripData; groupBy: 'container' | 'category'; layout: PrintLayout; onDone: () => void }) {
  const { trip, chain, resolved, itemsById, catMap, cats, containers, containersById, weights } = data;

  useEffect(() => {
    // Dateiname des PDFs = Seitentitel
    const prev = document.title;
    document.title = trip.name;
    let done = false;
    const finish = () => { if (done) return; done = true; document.title = prev; onDone(); };
    window.addEventListener('afterprint', finish);
    // kurz warten, bis die Druckansicht gerendert ist
    const t = setTimeout(() => window.print(), 50);
    return () => { clearTimeout(t); window.removeEventListener('afterprint', finish); document.title = prev; };
  }, [trip.name, onDone]);

  const entries = resolved.entries.filter((e) => itemsById.has(e.itemId));
  const qtyOf = new Map(entries.map((e) => [e.itemId, e.qty]));
  const byItem = new Map(entries.map((e) => [e.itemId, e]));
  const ordered = sortItems(entries.map((e) => itemsById.get(e.itemId)!), 'category', catMap, (i) => qtyOf.get(i.id) ?? 1)
    .map((i) => byItem.get(i.id)!);

  let groups: Group[];
  if (groupBy === 'container') {
    // aufgeteilte Einträge (Körper/Rucksack) mit ihrer Teilmenge in beiden Containern
    const wornId = wornContainerId(containers);
    const parts = ordered.flatMap((e) => entryParts(e, wornId).map((p) => ({ ...e, qty: p.qty, containerId: p.containerId })));
    groups = containers.map((c) => ({
      key: c.id, title: c.name, sub: CONTAINER_KIND_LABEL[c.kind] + (c.capacityL ? ` · ${c.capacityL} l` : '')
        + (weights.nest.parentOf.get(c.id) && containersById.has(weights.nest.parentOf.get(c.id)!) ? ` · in ${containersById.get(weights.nest.parentOf.get(c.id)!)!.name}` : ''),
      entries: parts.filter((e) => e.containerId === c.id),
    }));
    const loose = parts.filter((e) => !e.containerId || !containersById.has(e.containerId));
    if (loose.length) groups.push({ key: '', title: 'Nicht zugeordnet', entries: loose });
  } else {
    groups = cats.map((c) => ({ key: c.id, title: c.name, entries: ordered.filter((e) => itemsById.get(e.itemId)!.categoryIds[0] === c.id) }));
    const none = ordered.filter((e) => { const c = itemsById.get(e.itemId)!.categoryIds[0]; return !c || !catMap.has(c); });
    if (none.length) groups.push({ key: '', title: 'Ohne Kategorie', entries: none });
  }
  groups = groups.filter((g) => g.entries.length);

  /** Gruppengewicht inkl. verschachtelter Container (bei Gruppierung nach Container) */
  const groupWeight = (g: Group) => g.entries.reduce((s, e) => s + weightOf(e), 0)
    + (g.key && containersById.has(g.key) ? (weights.byContainerTotal.get(g.key) ?? 0) - (weights.byContainer.get(g.key) ?? 0) : 0);
  const weightOf = (e: Entry) => (data.entryCounts(e) ? countedWeight(itemsById.get(e.itemId)) * e.qty : 0);
  const days = tripDays(trip);
  const meta = [
    fmtDateRange(trip.startDate, trip.endDate),
    days ? `${days} Tage` : '',
    chain.length > 1 ? 'Etappe von ' + chain[chain.length - 2].name : '',
  ].filter(Boolean).join(' · ');

  const summary = [
    ['Gesamt', weights.total], ['Basis', weights.base], ['Am Körper', weights.worn],
    ['Verbrauch', weights.consumable + weights.food + weights.water],
  ] as const;

  if (layout === 'a5x2') {
    return createPortal(
      <TwoUp title={trip.name} meta={meta} notes={trip.notes} summary={summary} groups={groups} itemsById={itemsById} groupWeight={groupWeight}
        weightOf={weightOf} foot={`${entries.length} Gegenstände · erstellt mit Packliste am ${new Date().toLocaleDateString('de-DE')}`} />,
      document.body,
    );
  }

  return createPortal(
    <div className="print-sheet">
      <style>{'@page { size: A4 portrait; }'}</style>
      <h1>{trip.name}</h1>
      {meta && <p className="print-meta">{meta}</p>}
      {trip.notes && <p className="print-notes">{trip.notes}</p>}
      <table className="print-summary">
        <tbody>
          <tr>{summary.map(([l, v]) => <td key={l}>{l} <strong>{fmtWeight(v)}</strong></td>)}</tr>
        </tbody>
      </table>
      {groups.length === 0 && <p>Die Liste ist leer.</p>}
      {groups.map((g) => (
        <table key={g.key} className="print-group">
          <thead>
            <tr>
              <th colSpan={3}>{g.title}{g.sub && <span className="print-sub"> · {g.sub}</span>}</th>
              <th className="num">{fmtWeight(groupWeight(g))}</th>
            </tr>
          </thead>
          <tbody>
            {g.entries.map((e) => {
              const it = itemsById.get(e.itemId)!;
              return (
                <tr key={e.itemId}>
                  <td className="box"><span /></td>
                  <td className="qty">{e.qty > 1 ? `${e.qty}×` : ''}</td>
                  <td>
                    {it.name}
                    {it.brand && <span className="print-sub"> · {it.brand}</span>}
                    {it.kind === 'consumable' && <span className="print-sub"> · Verbrauch</span>}
                    {it.othersCarry && <span className="print-sub"> · trägt jemand anderes</span>}
                  </td>
                  <td className="num">{fmtWeight(weightOf(e))}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ))}
      <p className="print-foot">{entries.length} Gegenstände · erstellt mit Packliste am {new Date().toLocaleDateString('de-DE')}</p>
    </div>,
    document.body,
  );
}

/*
 * Kompakt: A4 quer mit zwei A5-Hochformatseiten nebeneinander.
 * Die Seiten werden hier selbst aufgeteilt (feste Zeilenhöhen in mm), damit es
 * in jedem Browser gleich aussieht – CSS-Spalten verschieben in Safari/Firefox
 * ganze Gruppen auf die nächste Seite.
 */
const A5 = { content: 188, row: 4.9, head: 7.6, title: 9, meta: 5, noteLine: 4, summary: 9, foot: 6 };

type Block =
  | { t: 'head'; g: Group; cont: boolean }
  | { t: 'row'; e: Entry };

function TwoUp({ title, meta, notes, summary, groups, itemsById, weightOf, groupWeight, foot }: {
  title: string; meta: string; notes?: string; summary: readonly (readonly [string, number])[]; groups: Group[];
  itemsById: Map<string, Item>; weightOf: (e: Entry) => number; groupWeight: (g: Group) => number; foot: string;
}) {
  // Notizen: grob in Zeilen schätzen (≈ 80 Zeichen pro Zeile), höchstens 4
  const noteLines = notes ? Math.min(4, notes.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 80)), 0)) : 0;
  const header = A5.title + (meta ? A5.meta : 0) + noteLines * A5.noteLine + A5.summary;

  const pages: Block[][] = [[]];
  let left = A5.content - header;
  const newPage = () => { pages.push([]); left = A5.content; };
  for (const g of groups) {
    // Überschrift nie allein am Seitenende
    if (left < A5.head + A5.row) newPage();
    pages[pages.length - 1].push({ t: 'head', g, cont: false });
    left -= A5.head;
    for (const e of g.entries) {
      if (left < A5.row) {
        newPage();
        pages[pages.length - 1].push({ t: 'head', g, cont: true });
        left -= A5.head;
      }
      pages[pages.length - 1].push({ t: 'row', e });
      left -= A5.row;
    }
  }
  if (left < A5.foot) newPage();

  const sheets: Block[][][] = [];
  for (let i = 0; i < pages.length; i += 2) sheets.push(pages.slice(i, i + 2));
  const total = pages.length;

  return (
    <div className="print-sheet two-up">
      <style>{'@page { size: A4 landscape; margin: 0; }'}</style>
      {sheets.map((sheet, si) => (
        <div key={si} className="a4-sheet">
          {sheet.map((page, pi) => {
            const n = si * 2 + pi;
            return (
              <div key={pi} className="a5-page">
                {n === 0 && (
                  <div className="a5-header">
                    <h1>{title}</h1>
                    {meta && <p className="a5-meta">{meta}</p>}
                    {notes && <p className="a5-notes" style={{ WebkitLineClamp: noteLines, height: noteLines * A5.noteLine + 'mm' }}>{notes}</p>}
                    <div className="a5-summary">{summary.map(([l, v]) => <span key={l}>{l} <strong>{fmtWeight(v)}</strong></span>)}</div>
                  </div>
                )}
                {page.map((b, i) => b.t === 'head' ? (
                  <div key={i} className="a5-head">
                    <span className="a5-name">{b.g.title}{b.cont ? ' (Forts.)' : b.g.sub && <span className="print-sub"> · {b.g.sub}</span>}</span>
                    <span className="a5-w">{fmtWeight(groupWeight(b.g))}</span>
                  </div>
                ) : (() => {
                  const it = itemsById.get(b.e.itemId)!;
                  return (
                    <div key={i} className="a5-row">
                      <span className="box" />
                      <span className="qty">{b.e.qty > 1 ? `${b.e.qty}×` : ''}</span>
                      <span className="a5-name">{it.name}{it.brand && <span className="print-sub"> · {it.brand}</span>}{it.kind === 'consumable' && <span className="print-sub"> · Verbrauch</span>}{it.othersCarry && <span className="print-sub"> · trägt jemand anderes</span>}</span>
                      <span className="a5-w">{fmtWeight(weightOf(b.e))}</span>
                    </div>
                  );
                })())}
                {n === total - 1 && <p className="a5-foot">{foot}</p>}
                <span className="a5-num">{n + 1} / {total}</span>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
