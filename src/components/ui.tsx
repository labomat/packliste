import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Category, ID } from '../db';
import { fmtWeight, parseNum, parseWeight } from '../logic';
import { CATEGORY_ICONS, Icon } from '../icons';
import { CAT_FILTER_MOBILE, CAT_FILTER_MODES, useChoiceSetting } from '../settings';

export function Modal({ title, onClose, children, footer, wide }: {
  title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean;
}) {
  useEffect(() => {
    const f = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', f);
    document.body.classList.add('modal-open');
    return () => {
      window.removeEventListener('keydown', f);
      document.body.classList.remove('modal-open');
    };
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={'modal' + (wide ? ' modal-wide' : '')} role="dialog" aria-modal="true" aria-label={title}>
        <header className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Schließen"><Icon name="close" /></button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </div>
    </div>
  );
}

export function CatChip({ cat, active, onClick, small, iconOnly }: {
  cat?: Category; active?: boolean; onClick?: (e: React.MouseEvent) => void; small?: boolean;
  /** nur Icon (bzw. Farbpunkt) ohne Namen */
  iconOnly?: boolean;
}) {
  const color = cat?.color ?? '#888';
  const cls = 'chip' + (active ? ' active' : '') + (small ? ' small' : '') + (onClick ? ' clickable' : '') + (cat?.icon ? ' has-icon' : '') + (iconOnly ? ' icon-only' : '');
  const style = { '--chip': color } as React.CSSProperties;
  const name = cat?.name ?? 'Ohne Kategorie';
  const label = <>{cat?.icon && <Icon name={cat.icon} className="chip-icon" />}{!iconOnly && name}</>;
  return onClick ? (
    <button type="button" className={cls} style={style} onClick={onClick} aria-pressed={active} title={iconOnly ? name : undefined}
      aria-label={iconOnly ? name : undefined}>{label}</button>
  ) : (
    <span className={cls} style={style}>{label}</span>
  );
}

/** Kategorien einer Zeile: eine ausgeschrieben, weitere nur als Icon – Klick schreibt die angeklickte aus */
export function RowCats({ ids, catMap }: { ids: ID[]; catMap: Map<ID, Category> }) {
  const [shown, setShown] = useState<ID | null>(null);
  if (ids.length === 0) return null;
  if (ids.length === 1) return <span className="row-cats-in"><CatChip cat={catMap.get(ids[0])} small /></span>;
  const cur = shown && ids.includes(shown) ? shown : ids[0];
  return (
    <span className="row-cats-in">
      {ids.map((c) => (
        <CatChip key={c} cat={catMap.get(c)} small iconOnly={c !== cur}
          onClick={(e) => { e.stopPropagation(); setShown(c); }} />
      ))}
    </span>
  );
}

/**
 * Kategorie-Spalte so breit wie die breiteste Zeile (setzt --cats-w am Container):
 * Gewichte bleiben bündig, ohne festen Leerraum hinter den Kategorien.
 */
export function useCatsColumn(ref: React.RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const els = root.querySelectorAll<HTMLElement>('.row-cats-in');
    const upd = () => {
      let m = 0;
      els.forEach((e) => (m = Math.max(m, e.offsetWidth)));
      root.style.setProperty('--cats-w', Math.ceil(m) + 'px');
    };
    const ro = new ResizeObserver(upd);
    els.forEach((e) => ro.observe(e));
    upd();
    return () => ro.disconnect();
  });
}

/**
 * Senkrechte Liste per Ziehen am Griff umsortieren (Maus und Touch; Griff braucht touch-action: none).
 * Zeilen tragen data-sort-id. Pfeiltasten auf dem Griff verschieben um eine Stelle.
 */
export function useDragSort(ids: string[], onReorder: (ids: string[]) => void) {
  const [order, setOrder] = useState<string[] | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const key = ids.join('|');
  // neue Reihenfolge aus der Datenbank angekommen → Vorschau verwerfen
  useEffect(() => setOrder(null), [key]);
  const shown = order && order.length === ids.length && order.every((id) => ids.includes(id)) ? order : ids;

  const start = (e: React.PointerEvent, id: string) => {
    if (e.button > 0) return;
    e.preventDefault();
    let cur = shown;
    setDragId(id);
    const move = (ev: PointerEvent) => {
      const over = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest<HTMLElement>('[data-sort-id]')?.dataset.sortId;
      if (!over || over === id || !cur.includes(over)) return;
      const from = cur.indexOf(id), to = cur.indexOf(over);
      const next = cur.filter((x) => x !== id);
      next.splice(next.indexOf(over) + (from < to ? 1 : 0), 0, id);
      cur = next;
      setOrder(next);
    };
    const end = (save: boolean) => () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      setDragId(null);
      if (save && cur.join('|') !== key) onReorder(cur);
      else setOrder(null);
    };
    const onUp = end(true), onCancel = end(false);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  };

  const keyMove = (e: React.KeyboardEvent, id: string) => {
    const d = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
    if (!d) return;
    e.preventDefault();
    const i = shown.indexOf(id), j = i + d;
    if (j < 0 || j >= shown.length) return;
    const next = [...shown];
    [next[i], next[j]] = [next[j], next[i]];
    setOrder(next);
    onReorder(next);
    // Fokus bleibt auf dem Griff der verschobenen Zeile
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-sort-id="${id}"] .drag-handle`)?.focus());
  };

  return { order: shown, dragId, start, keyMove };
}

/** true, solange die Media-Query zutrifft */
export function useMediaQuery(q: string): boolean {
  const [m, setM] = useState(() => typeof matchMedia !== 'undefined' && matchMedia(q).matches);
  useEffect(() => {
    const mq = matchMedia(q);
    const f = () => setM(mq.matches);
    f();
    mq.addEventListener('change', f);
    return () => mq.removeEventListener('change', f);
  }, [q]);
  return m;
}

export function CatFilter({ cats, value, onChange, mode, onMode, withNone, onReorder }: {
  cats: Category[]; value: ID[]; onChange: (v: ID[]) => void; mode?: 'any' | 'all'; onMode?: (m: 'any' | 'all') => void; withNone?: boolean;
  /** wenn gesetzt, lassen sich die Kategorie-Chips per Drag & Drop umsortieren */
  onReorder?: (ids: ID[]) => void;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const [order, setOrder] = useState<ID[] | null>(null); // Vorschau-Reihenfolge während des Ziehens
  const [dragId, setDragId] = useState<ID | null>(null);
  const orderRef = useRef<ID[] | null>(null);
  const active = useRef(false);
  const suppressClick = useRef(false);

  // Touch: während des Ziehens das Scrollen der Chip-Leiste unterbinden
  useEffect(() => {
    const el = rowRef.current;
    if (!el || !onReorder) return;
    const f = (e: TouchEvent) => { if (active.current) e.preventDefault(); };
    el.addEventListener('touchmove', f, { passive: false });
    return () => el.removeEventListener('touchmove', f);
  }, [onReorder]);

  const shown = order ? order.map((id) => cats.find((c) => c.id === id)!).filter(Boolean) : cats;
  // Handy: Darstellung laut Einstellung (wischen / alle umbrechen / nur Icons)
  const mobile = useMediaQuery('(max-width: 640px)');
  const look = useChoiceSetting(CAT_FILTER_MOBILE, CAT_FILTER_MODES, 'scroll');
  const iconsOnly = mobile && look === 'icons';
  const toggle = (id: ID) => {
    if (suppressClick.current) { suppressClick.current = false; return; }
    onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  };

  /** Ziehen per Pointer-Events (Maus sofort bei Bewegung, Touch nach langem Drücken) */
  const start = (e: React.PointerEvent, id: ID) => {
    if (!onReorder || e.button > 0) return;
    const x0 = e.clientX, y0 = e.clientY, mouse = e.pointerType === 'mouse';
    const initial = cats.map((c) => c.id);
    let timer: number | undefined;
    const setO = (o: ID[] | null) => { orderRef.current = o; setOrder(o); };
    const activate = () => {
      active.current = true;
      setDragId(id);
      setO(initial);
    };
    const move = (ev: PointerEvent) => {
      if (!active.current) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
        if (mouse) activate();
        else return cleanup(); // Touch-Bewegung vor dem Halten = Scrollen
      }
      const over = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest<HTMLElement>('[data-cat]')?.dataset.cat;
      const cur = orderRef.current ?? initial;
      if (!over || over === id) return;
      const from = cur.indexOf(id), to = cur.indexOf(over);
      const next = cur.filter((x) => x !== id);
      next.splice(next.indexOf(over) + (from < to ? 1 : 0), 0, id);
      setO(next);
    };
    const up = () => {
      const o = orderRef.current;
      if (active.current) {
        suppressClick.current = true;
        setTimeout(() => (suppressClick.current = false), 50);
        if (o && o.join() !== initial.join()) onReorder(o);
      }
      cleanup();
    };
    const cleanup = () => {
      clearTimeout(timer);
      active.current = false;
      setDragId(null);
      setO(null);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cleanup);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cleanup);
    if (!mouse) timer = window.setTimeout(activate, 350);
  };

  return (
    <div className={'chip-row filter m-' + look + (onReorder ? ' sortable' : '') + (order ? ' sorting' : '')} ref={rowRef}
      title={onReorder ? 'Klicken zum Filtern · ziehen zum Umsortieren' : undefined}>
      {shown.map((c) => (
        <span key={c.id} data-cat={c.id} className={'chip-wrap' + (dragId === c.id ? ' dragging' : '')}
          onPointerDown={(e) => start(e, c.id)} onContextMenu={(e) => onReorder && e.preventDefault()}>
          <CatChip cat={c} active={value.includes(c.id)} onClick={() => toggle(c.id)} iconOnly={iconsOnly} />
        </span>
      ))}
      {withNone && <CatChip active={value.includes('')} onClick={() => toggle('')} iconOnly={iconsOnly} />}
      {value.length > 1 && onMode && (
        <button type="button" className="chip clickable ghost" onClick={() => onMode(mode === 'all' ? 'any' : 'all')}>
          {mode === 'all' ? 'alle müssen passen' : 'mind. eine passt'}
        </button>
      )}
      {value.length > 0 && <button type="button" className="chip clickable ghost" onClick={() => onChange([])} aria-label="Filter zurücksetzen"><Icon name="close" />{!iconsOnly && ' Filter'}</button>}
    </div>
  );
}

/** Gewichtseingabe mit Einheiten ("1,2 kg", "12 oz") */
export function WeightInput({ value, onChange, id, autoFocus }: { value: number; onChange: (g: number) => void; id?: string; autoFocus?: boolean }) {
  const [text, setText] = useState(value ? String(value).replace('.', ',') : '');
  const parsed = parseWeight(text);
  const invalid = text.trim() !== '' && parsed === undefined;
  return (
    <div className="weight-input">
      <input
        id={id}
        inputMode="decimal"
        value={text}
        autoFocus={autoFocus}
        placeholder="0"
        aria-invalid={invalid}
        onChange={(e) => {
          setText(e.target.value);
          const g = parseWeight(e.target.value);
          if (g !== undefined) onChange(g);
          else if (e.target.value.trim() === '') onChange(0);
        }}
      />
      <span className="hint">{invalid ? 'z. B. 850, 1,2 kg, 12 oz' : text && !/^\s*[\d.,]+\s*$/.test(text) && parsed !== undefined ? `= ${fmtWeight(parsed)}` : 'g'}</span>
    </div>
  );
}

export function NumInput({ value, onChange, step, min, suffix, id, chars }: {
  value: number | undefined; onChange: (n: number | undefined) => void; step?: number; min?: number; suffix?: string; id?: string;
  /** Feld nur so breit wie diese Zeichenzahl (und nicht mehr Zeichen erlauben) */
  chars?: number;
}) {
  const [text, setText] = useState(value === undefined ? '' : String(value).replace('.', ','));
  const last = useRef(value);
  useEffect(() => {
    if (value !== last.current) {
      last.current = value;
      setText(value === undefined ? '' : String(value).replace('.', ','));
    }
  }, [value]);
  return (
    <div className={'num-input' + (chars ? ' fixed' : '')}>
      <input
        id={id}
        maxLength={chars}
        style={chars ? { width: `calc(${chars}ch + 26px)` } : undefined}
        inputMode="decimal"
        value={text}
        data-step={step}
        data-min={min}
        onChange={(e) => {
          setText(e.target.value);
          const n = parseNum(e.target.value);
          last.current = n;
          onChange(n === undefined ? undefined : min !== undefined ? Math.max(min, n) : n);
        }}
      />
      {suffix && <span className="hint">{suffix}</span>}
    </div>
  );
}

export function Stepper({ value, onChange, min = 1 }: { value: number; onChange: (n: number) => void; min?: number }) {
  return (
    <div className="stepper">
      <button type="button" onClick={() => onChange(Math.max(min, value - 1))} disabled={value <= min} aria-label="weniger"><Icon name="remove" /></button>
      <span>{value}</span>
      <button type="button" onClick={() => onChange(value + 1)} aria-label="mehr"><Icon name="add" /></button>
    </div>
  );
}

export function Menu({ label = <Icon name="more_horiz" />, children }: { label?: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const f = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) ref.current.open = false;
    };
    document.addEventListener('mousedown', f);
    return () => document.removeEventListener('mousedown', f);
  }, []);
  return (
    <details className="menu" ref={ref}>
      <summary className="icon-btn" aria-label="Aktionen">{label}</summary>
      <div className="menu-list" onClick={() => ref.current && (ref.current.open = false)}>{children}</div>
    </details>
  );
}

export function Bar({ value, max, color }: { value: number; max: number; color?: string }) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div className="bar"><div style={{ width: pct + '%', background: color }} /></div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

/** Icon-Auswahl als Raster (für Kategorien) */
export function IconGrid({ value, onChange, color }: { value?: string; onChange: (name: string) => void; color?: string }) {
  return (
    <div className="icon-grid" style={{ '--chip': color ?? 'var(--accent)' } as React.CSSProperties}>
      <button type="button" className={'icon-cell none' + (!value ? ' on' : '')} onClick={() => onChange('')} title="kein Icon">
        <Icon name="close" />
      </button>
      {CATEGORY_ICONS.map((n) => (
        <button type="button" key={n} className={'icon-cell' + (value === n ? ' on' : '')} onClick={() => onChange(n)} title={n.replace(/_/g, ' ')}>
          <Icon name={n} />
        </button>
      ))}
    </div>
  );
}

export type SortState<K extends string> = { key: K; desc: boolean };
export type SortOption<K extends string> = { key: K; icon: string; label: string; asc: string; desc: string; startDesc?: boolean };

/** Sortier-Icons der Kompaktansichten: erneuter Klick auf die aktive Sortierung kehrt sie um */
export function SortIcons<K extends string>({ value, onChange, options }: {
  value: SortState<K>; onChange: (v: SortState<K>) => void; options: readonly SortOption<K>[];
}) {
  return (
    <div className="sort-btns" role="group" aria-label="Sortierung">
      {options.map((o) => {
        const on = value.key === o.key;
        return (
          <button key={o.key} type="button" className={'where-btn sort-btn' + (on ? ' on' : '')} aria-pressed={on}
            title={on ? `${o.label}: ${value.desc ? o.desc : o.asc} – nochmal klicken zum Umkehren` : o.label}
            onClick={() => onChange(on ? { key: o.key, desc: !value.desc } : { key: o.key, desc: !!o.startDesc })}>
            <Icon name={o.icon} />
            <Icon name={on && value.desc ? 'arrow_downward' : 'arrow_upward'} className={'sort-dir' + (on ? '' : ' off')} />
          </button>
        );
      })}
    </div>
  );
}

/** Erkennt, ob die Kinder eines Flex-Containers in eine zweite Zeile umgebrochen sind (für die Tab-Leiste) */
export function useWrapped<T extends HTMLElement>(): [(el: T | null) => void, boolean] {
  const [wrapped, setWrapped] = useState(false);
  const ro = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: T | null) => {
    ro.current?.disconnect();
    ro.current = null;
    if (!el) return;
    const check = () => {
      const kids = [...el.children] as HTMLElement[];
      // umgebrochen = letztes Kind beginnt erst unterhalb des ersten (vertikal zentrierte Kinder liegen sonst etwas tiefer)
      const first = kids[0], last = kids[kids.length - 1];
      setWrapped(kids.length > 1 && last.offsetTop >= first.offsetTop + first.offsetHeight - 1);
    };
    ro.current = new ResizeObserver(check);
    ro.current.observe(el);
    for (const k of el.children) ro.current.observe(k);
    check();
  }, []);
  return [ref, wrapped];
}

/** Flugreisen: Hinweis „nur Kabine“ / „nur Aufgabe“ am Gegenstand */
export function LuggageBadge({ value }: { value?: 'cabin' | 'checked' }) {
  if (!value) return null;
  const cabin = value === 'cabin';
  return (
    <span className={'badge luggage ' + value} title={cabin ? 'Nur ins Kabinengepäck (Handgepäck)' : 'Nur ins Aufgabegepäck'}>
      <Icon name="flight" />{cabin ? 'Kabine' : 'Aufgabe'}
    </span>
  );
}

/** Gegenstand trägt jemand anderes – zählt nicht zum Gewicht */
export function OthersBadge({ show }: { show?: boolean }) {
  if (!show) return null;
  return <span className="badge others" title="Trägt jemand anderes – zählt nicht zum Gewicht">trägt jemand anderes</span>;
}

/** Suchfeld mit Lösch-Knopf rechts im Feld (Esc leert ebenfalls) */
export function SearchInput({ value, onChange, placeholder, autoFocus, className }: {
  value: string; onChange: (v: string) => void; placeholder?: string; autoFocus?: boolean; className?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <span className={'search-box' + (className ? ' ' + className : '')}>
      <input ref={ref} type="search" placeholder={placeholder} value={value} autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape' && value) { e.stopPropagation(); onChange(''); } }} />
      {value && <button type="button" className="search-clear" aria-label="Eingabe löschen" title="Eingabe löschen"
        onPointerDown={(e) => e.preventDefault()} onClick={() => { onChange(''); ref.current?.focus(); }}><Icon name="close" /></button>}
    </span>
  );
}
