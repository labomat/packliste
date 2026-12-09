import { updateTrip } from '../actions';
import type { FoodPlan, WaterPlan } from '../db';
import { NumInput } from '../components/ui';
import { DEFAULT_FOOD, DEFAULT_WATER, fmtNum, fmtWeight, foodCalc, tripDays, waterCalc } from '../logic';
import type { TripData } from '../useTripData';

export function CalcView({ data }: { data: TripData }) {
  const { trip, containers } = data;
  const days = tripDays(trip);
  const food: FoodPlan = { ...DEFAULT_FOOD, ...(days ? { days } : {}), ...trip.food };
  const water: WaterPlan = { ...DEFAULT_WATER, ...trip.water };
  const setFood = (p: Partial<FoodPlan>) => updateTrip(trip.id, { food: { ...food, ...p } });
  const setWater = (p: Partial<WaterPlan>) => updateTrip(trip.id, { water: { ...water, ...p } });
  const f = foodCalc(food);
  const wc = waterCalc(water);
  const packs = containers.filter((c) => c.kind !== 'worn');

  return (
    <section className="calc">
      {(data.inheritedPlans.food || data.inheritedPlans.water) && (
        <p className="muted small span-all">
          Werte mit „von der Reise übernommen“ stammen aus der übergeordneten Reise. Sobald du hier etwas änderst, gilt eine eigene Planung für diese Etappe.
        </p>
      )}
      <div className="card">
        <header className="card-head">
          <h3>Essen {data.inheritedPlans.food && <span className="badge">von der Reise übernommen</span>}</h3>
          <label className="toggle"><input type="checkbox" checked={food.enabled} onChange={(e) => setFood({ enabled: e.target.checked })} /> ins Gewicht einrechnen</label>
        </header>
        <div className="form compact">
          <label className="field"><span>Tage bis Nachschub</span><NumInput value={food.days} min={0} onChange={(v) => setFood({ days: v ?? 0 })} suffix="Tage" /></label>
          <label className="field"><span>Personen</span><NumInput value={food.persons} min={1} onChange={(v) => setFood({ persons: v ?? 1 })} /></label>
          <label className="field"><span>Kalorien pro Tag & Person</span><NumInput value={food.kcalPerDay} min={0} onChange={(v) => setFood({ kcalPerDay: v ?? 0 })} suffix="kcal" /></label>
          <label className="field"><span>Kaloriendichte</span><NumInput value={food.kcalPerGram} min={0.1} onChange={(v) => setFood({ kcalPerGram: v ?? 4.5 })} suffix="kcal/g" /></label>
          <label className="field"><span>Reserve</span><NumInput value={food.reservePct} min={0} onChange={(v) => setFood({ reservePct: v ?? 0 })} suffix="%" /></label>
          <label className="field"><span>Getragen in</span>
            <select value={food.containerId ?? ''} onChange={(e) => setFood({ containerId: e.target.value || undefined })}>
              <option value="">– nicht zugeordnet –</option>
              {packs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        </div>
        <div className="results">
          <Result label="Startgewicht" value={fmtWeight(f.startG)} strong />
          <Result label="pro Tag" value={fmtWeight(f.perDayG)} />
          <Result label="Ø getragen" value={fmtWeight(f.avgG)} />
          <Result label="Kalorien gesamt" value={fmtNum(f.kcalTotal, 0) + ' kcal'} />
        </div>
        <details className="help">
          <summary>Richtwerte</summary>
          <ul>
            <li>Bedarf beim Wandern meist 2.500–4.500 kcal/Tag, je nach Körpergewicht, Tempo und Höhenmetern.</li>
            <li>Bei Frost etwa 200–400 kcal/Tag zusätzlich.</li>
            <li>Kaloriendichte: gemischter Proviant ≈ 4–4,5 kcal/g, gut optimiert ≈ 5 kcal/g, Nüsse/Öl bis 6–9 kcal/g, Fertiggerichte oft 4–4,5 kcal/g.</li>
            <li>Bei einer Etappenreise trägst du jeweils das Essen bis zum nächsten Nachschub – rechne pro Etappe.</li>
          </ul>
        </details>
      </div>

      <div className="card">
        <header className="card-head">
          <h3>Wasser {data.inheritedPlans.water && <span className="badge">von der Reise übernommen</span>}</h3>
          <label className="toggle"><input type="checkbox" checked={water.enabled} onChange={(e) => setWater({ enabled: e.target.checked })} /> ins Gewicht einrechnen</label>
        </header>
        <div className="form compact">
          <label className="field"><span>Verbrauch</span><NumInput value={water.litersPerHour} min={0} onChange={(v) => setWater({ litersPerHour: v ?? 0 })} suffix="l/h" /></label>
          <label className="field"><span>Längste Strecke ohne Quelle</span><NumInput value={water.hours} min={0} onChange={(v) => setWater({ hours: v ?? 0 })} suffix="h" /></label>
          <label className="field"><span>Bedingungen</span>
            <select value={water.heatFactor} onChange={(e) => setWater({ heatFactor: Number(e.target.value) })}>
              <option value={0.8}>kühl (× 0,8)</option>
              <option value={1}>gemäßigt (× 1)</option>
              <option value={1.3}>warm / viel bergauf (× 1,3)</option>
              <option value={1.6}>heiß / Wüste (× 1,6)</option>
            </select>
          </label>
          <label className="field"><span>Kochen / Lager</span><NumInput value={water.cookingL} min={0} onChange={(v) => setWater({ cookingL: v ?? 0 })} suffix="l" /></label>
          <label className="field"><span>Reserve</span><NumInput value={water.reserveL} min={0} onChange={(v) => setWater({ reserveL: v ?? 0 })} suffix="l" /></label>
          <label className="field"><span>Getragen in</span>
            <select value={water.containerId ?? ''} onChange={(e) => setWater({ containerId: e.target.value || undefined })}>
              <option value="">– nicht zugeordnet –</option>
              {packs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        </div>
        <div className="results">
          <Result label="Maximal zu tragen" value={`${fmtNum(wc.totalL)} l`} strong />
          <Result label="Gewicht" value={fmtWeight(wc.grams)} />
          <Result label="davon Trinken" value={`${fmtNum(wc.drinkL)} l`} />
        </div>
        <details className="help">
          <summary>Richtwerte</summary>
          <ul>
            <li>Gemäßigt meist 0,4–0,6 l pro Stunde Gehzeit, bei Hitze und Anstiegen deutlich mehr.</li>
            <li>Für Abendessen + Frühstück am Trockenlager etwa 1–2 l einplanen.</li>
            <li>Die Rechnung gilt für die längste Etappe ohne verlässliche Quelle – das ist dein Maximalgewicht.</li>
          </ul>
        </details>
      </div>
    </section>
  );
}

function Result({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={'stat' + (strong ? ' strong' : '')}>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
    </div>
  );
}
