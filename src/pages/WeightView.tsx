import { Bar, Empty } from '../components/ui';
import { countedWeight, entryParts, fmtNum, fmtWeight, wornContainerId } from '../logic';
import type { TripData } from '../useTripData';

export function WeightView({ data }: { data: TripData }) {
  const { weights: w, containers, catMap, cats, resolved, itemsById, bodyWeight } = data;
  if (!resolved.entries.length && !w.food && !w.water) return <Empty>Noch keine Gegenstände in der Liste.</Empty>;

  const parts = [
    { label: 'Basisgewicht', value: w.base, color: 'var(--c-base)', hint: 'Ausrüstung im Gepäck' },
    { label: 'Am Körper', value: w.worn, color: 'var(--c-worn)', hint: 'getragene Kleidung & Ausrüstung' },
    { label: 'Verbrauch', value: w.consumable, color: 'var(--c-cons)', hint: 'Gas, Sonnencreme, …' },
    { label: 'Essen', value: w.food, color: 'var(--c-food)', hint: 'aus dem Essensrechner' },
    { label: 'Wasser', value: w.water, color: 'var(--c-water)', hint: 'aus dem Wasserrechner' },
  ].filter((p) => p.value > 0);

  const contRows = [
    ...containers.filter((c) => !c.fromItem || w.byContainerTotal.get(c.id)).map((c) => ({ key: c.id, name: c.name, kind: c.kind, cap: c.capacityL, value: w.byContainerTotal.get(c.id) ?? 0,
      parent: w.nest.parentOf.get(c.id), depth: w.nest.ancestors(c.id).length })),
    ...(w.byContainer.get('') ? [{ key: '', name: 'Nicht zugeordnet', kind: 'other' as const, cap: undefined, value: w.byContainer.get('')!, parent: undefined, depth: 0 }] : []),
  ];
  const contMax = Math.max(...contRows.map((r) => r.value), 1);

  const catRows = [...cats.map((c) => ({ key: c.id, value: w.byCategory.get(c.id) ?? 0 })), { key: '', value: w.byCategory.get('') ?? 0 }]
    .filter((r) => r.value > 0)
    .sort((a, b) => b.value - a.value);
  const catMax = Math.max(...catRows.map((r) => r.value), 1);

  const heaviest = [...resolved.entries]
    .map((e) => ({ e, it: itemsById.get(e.itemId)!, g: data.entryCounts(e) ? countedWeight(itemsById.get(e.itemId)) * e.qty : 0 }))
    .filter((x) => x.it && x.g > 0)
    .sort((a, b) => b.g - a.g)
    .slice(0, 10);

  const volume = (cid: string) =>
    resolved.entries.flatMap((e) => entryParts(e, wornContainerId(containers)).filter((p) => p.containerId === cid).map((p) => ({ e, qty: p.qty })))
      .reduce((s, { e, qty }) => s + (itemsById.get(e.itemId)?.volume ?? 0) * qty, 0);

  const ratio = bodyWeight ? w.carried / (bodyWeight * 1000) : undefined;

  return (
    <section className="weight-view">
      <div className="card">
        <h3>Aufteilung</h3>
        <div className="stack-bar" role="img" aria-label="Gewichtsaufteilung">
          {parts.map((p) => <div key={p.label} style={{ flex: p.value, background: p.color }} title={`${p.label}: ${fmtWeight(p.value)}`} />)}
        </div>
        <ul className="legend">
          {parts.map((p) => (
            <li key={p.label}>
              <span className="dot" style={{ background: p.color }} />
              <span>{p.label} <span className="muted small">{p.hint}</span></span>
              <span className="spacer" />
              <strong>{fmtWeight(p.value)}</strong>
              <span className="muted small pct">{fmtNum((p.value / w.total) * 100, 0)} %</span>
            </li>
          ))}
          <li className="sum"><span>Gesamt</span><span className="spacer" /><strong>{fmtWeight(w.total)}</strong><span className="pct" /></li>
          <li><span>Zu tragen (ohne am Körper)</span><span className="spacer" /><strong>{fmtWeight(w.carried)}</strong><span className="pct" /></li>
        </ul>
        {ratio !== undefined && (
          <p className={ratio > 0.25 ? 'warn-text' : 'muted'}>
            {fmtNum(ratio * 100, 0)} % deines Körpergewichts ({fmtNum(bodyWeight!, 0)} kg).
            {ratio > 0.25 ? ' Mehr als die Faustregel von 25 % – lohnt sich ein Blick auf die schwersten Teile.' : ''}
          </p>
        )}
        {!bodyWeight && <p className="muted small">Tipp: Körpergewicht in den <a href="#/settings">Einstellungen</a> eintragen, um das Verhältnis zu sehen.</p>}
      </div>

      <div className="card">
        <h3>Nach Rucksack / Container</h3>
        <ul className="bars">
          {contRows.map((r) => {
            const vol = r.key ? volume(r.key) : 0;
            return (
              <li key={r.key}>
                <span className="bar-label" style={r.depth ? { paddingLeft: Math.min(r.depth, 3) * 12 } : undefined}>{r.depth > 0 && <span className="muted">↳ </span>}{r.name}{r.kind === 'worn' && <span className="muted small"> (am Körper)</span>}
                  {r.parent && <span className="muted small"> in {containers.find((c) => c.id === r.parent)?.name}</span>}</span>
                <Bar value={r.value} max={contMax} color={r.kind === 'worn' ? 'var(--c-worn)' : 'var(--accent)'} />
                <span className="bar-value">{fmtWeight(r.value)}</span>
                {r.cap ? <span className="muted small bar-extra">{vol ? `${fmtNum(vol)} / ` : ''}{r.cap} l</span> : <span className="bar-extra" />}
              </li>
            );
          })}
        </ul>
      </div>

      <div className="card">
        <h3>Nach Kategorie</h3>
        <p className="muted small">Gegenstände mit mehreren Kategorien zählen in jeder davon – die Summe kann über dem Gesamtgewicht liegen. Ohne Essen/Wasser aus dem Rechner.</p>
        <ul className="bars">
          {catRows.map((r) => {
            const c = catMap.get(r.key);
            return (
              <li key={r.key}>
                <span className="bar-label">{c?.name ?? 'Ohne Kategorie'}</span>
                <Bar value={r.value} max={catMax} color={c?.color ?? '#888'} />
                <span className="bar-value">{fmtWeight(r.value)}</span>
                <span className="bar-extra" />
              </li>
            );
          })}
        </ul>
      </div>

      <div className="card">
        <h3>Die 10 schwersten Posten</h3>
        <ol className="heavy">
          {heaviest.map(({ e, it, g }) => (
            <li key={e.itemId}>
              <span>{e.qty > 1 ? `${e.qty}× ` : ''}{it.name}</span>
              <span className="spacer" />
              <span className="muted small">{fmtNum((g / w.total) * 100, 0)} %</span>
              <strong>{fmtWeight(g)}</strong>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
