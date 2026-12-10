import Dexie, { type EntityTable } from 'dexie';

export type ID = string;
export type ItemKind = 'gear' | 'consumable';
export type ContainerKind = 'pack' | 'worn' | 'other';

export interface Category {
  id: ID;
  name: string;
  color: string;
  order: number;
  /** Name eines Material-Symbols-Icons ('' = bewusst keins) */
  icon?: string;
}

export interface Item {
  id: ID;
  name: string;
  brand?: string;
  /** Gewicht pro Stück in Gramm */
  weight: number;
  /** Volumen in Litern */
  volume?: number;
  price?: number;
  url?: string;
  notes?: string;
  categoryIds: ID[];
  kind: ItemKind;
  /** selten genutzt: nur im Inventar sichtbar (wenn eingeblendet), nicht in Auswahlen */
  archived?: boolean;
  /** ID des Fotos in der Tabelle photos */
  photo?: ID;
  /** Flugreisen: darf nur ins Kabinen- bzw. nur ins Aufgabegepäck */
  luggage?: 'cabin' | 'checked';
  /** trägt jemand anderes – zählt bei Gewichtssummen nicht mit */
  othersCarry?: boolean;
  /** dient als Container (z. B. Rucksack) – steht in jedem Trip, in dessen Liste er ist, als Container bereit */
  asContainer?: boolean;
  /** nur mit asContainer: Eigengewicht und Inhalt des Containers zählen bei Gewichtssummen nicht mit */
  ignoreWeight?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface FoodPlan {
  enabled: boolean;
  days: number;
  persons: number;
  kcalPerDay: number;
  kcalPerGram: number;
  reservePct: number;
  containerId?: ID;
}

export interface WaterPlan {
  enabled: boolean;
  litersPerHour: number;
  hours: number;
  heatFactor: number;
  cookingL: number;
  reserveL: number;
  containerId?: ID;
}

export interface Trip {
  id: ID;
  name: string;
  /** Kurzname für knappe Anzeigen (z. B. im Inventar „in welchen Listen“) */
  shortName?: string;
  notes?: string;
  startDate?: string;
  endDate?: string;
  /** Übergeordnete Reise – Etappen erben deren Liste */
  parentId?: ID;
  /** Etappe übernimmt die Gegenstände der Reise nicht (Container und Essen/Wasser weiterhin schon) */
  noInherit?: boolean;
  /** Reise zeigt die Gegenstände ihrer Etappen NICHT mit an („umgekehrt erben“ ist standardmäßig an) */
  noRollup?: boolean;
  /** eigene Reihenfolge der Container in diesem Trip (IDs, auch 'item:…'); Etappen ohne eigene übernehmen die der Reise */
  containerOrder?: ID[];
  /** Vorlagen: manuelle Reihenfolge (ohne Wert: alphabetisch hinter den sortierten) */
  order?: number;
  isTemplate: boolean;
  /** Trips: Vorlagen, auf denen der Trip basiert (Änderungen daran können übertragen werden) */
  templateIds?: ID[];
  /** Vorlagen: Stand der Einträge bei der letzten Übertragung – Vergleichsbasis für neue Änderungen */
  tplBase?: TplSnapEntry[];
  food?: FoodPlan;
  water?: WaterPlan;
  createdAt: number;
  updatedAt: number;
}

/** Eintrag einer Vorlage im Vergleichsstand. c = Container-Schlüssel: 'item:<id>', 'worn' oder 'n:<Name>' */
export interface TplSnapEntry {
  itemId: ID;
  qty: number;
  c?: string;
  notes?: string;
  wornQty?: number;
}

export interface Container {
  id: ID;
  tripId: ID;
  name: string;
  kind: ContainerKind;
  order: number;
  capacityL?: number;
  /** Gewicht aller Gegenstände darin (auch in verschachtelten Containern) zählt bei Gewichtssummen nicht mit */
  ignoreWeight?: boolean;
  /** nur berechnet, nie gespeichert: Container, der aus einem Gegenstand mit „als Container nutzen“ entsteht */
  fromItem?: ID;
}

/** Gegenstands-Container haben eine feste ID aus der Gegenstands-ID – so gelten sie in allen Trips und Etappen */
export const ITEM_CONTAINER_PREFIX = 'item:';
export const itemContainerId = (itemId: ID) => ITEM_CONTAINER_PREFIX + itemId;
export const isItemContainerId = (id?: ID) => !!id && id.startsWith(ITEM_CONTAINER_PREFIX);

/**
 * Eintrag in der Liste eines Trips. Bei Etappen überschreibt ein eigener Eintrag
 * den geerbten; `removed` blendet einen geerbten Gegenstand für diese Etappe aus.
 */
export interface TripItem {
  id: ID;
  tripId: ID;
  itemId: ID;
  qty: number;
  containerId?: ID;
  removed?: boolean;
  /** Bemerkung (Flag) für diesen Trip, z. B. „vorher laden“ */
  notes?: string;
  /** Zeitpunkt, zu dem der Gegenstand in die Liste kam (für „Zuletzt hinzugefügt“) */
  addedAt?: number;
  /** Aufteilung bei qty > 1: so viele Stück am Körper, der Rest im Container (containerId) */
  wornQty?: number;
}

/** Packstatus getrennt von der Liste, damit Abhaken keine Überschreibung erzeugt */
export interface PackState {
  tripId: ID;
  itemId: ID;
}

/**
 * Foto eines Gegenstands – getrennt von den Daten gespeichert und übertragen.
 * Fotos ändern sich nie: ein neues Foto bekommt eine neue ID.
 */
export interface Photo {
  id: ID;
  /** verkleinert auf max. 1000 px (JPEG) – fehlt, solange es noch nicht vom Server geholt wurde */
  full?: Blob;
  /** Vorschau max. 240 px (JPEG) */
  thumb?: Blob;
  /** 1 = noch nicht auf den Server hochgeladen */
  pending?: 1;
  /** lokal angelegt am (schützt frische Fotos vor dem Aufräumen) */
  t?: number;
}

export interface Setting {
  key: string;
  value: unknown;
}

/** Noch nicht synchronisierte lokale Änderung (Wert wird beim Senden frisch gelesen) */
export interface OutboxEntry {
  /** table|JSON(key) */
  k: string;
  table: string;
  key: unknown;
  /** Zeitpunkt der Änderung (ms) – jüngste Änderung gewinnt */
  t: number;
}

class PackDB extends Dexie {
  categories!: EntityTable<Category, 'id'>;
  items!: EntityTable<Item, 'id'>;
  trips!: EntityTable<Trip, 'id'>;
  containers!: EntityTable<Container, 'id'>;
  tripItems!: EntityTable<TripItem, 'id'>;
  packStates!: Dexie.Table<PackState, [ID, ID]>;
  settings!: EntityTable<Setting, 'key'>;
  outbox!: EntityTable<OutboxEntry, 'k'>;
  photos!: EntityTable<Photo, 'id'>;

  constructor() {
    super('packliste');
    this.version(1).stores({
      categories: 'id, order',
      items: 'id, name, *categoryIds, kind',
      trips: 'id, parentId',
      containers: 'id, tripId',
      tripItems: 'id, tripId, itemId, [tripId+itemId]',
      packStates: '[tripId+itemId], tripId',
      settings: 'key',
    });
    this.version(2).stores({ outbox: 'k' });
    this.version(3).stores({ photos: 'id, pending' });
  }
}

export const db = new PackDB();

/** crypto.randomUUID gibt es nur in sicheren Kontexten (https/localhost) – NAS per http braucht den Fallback */
export function newId(): ID {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto && window.isSecureContext) {
    return crypto.randomUUID();
  }
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

export const TABLES = ['categories', 'items', 'trips', 'containers', 'tripItems', 'packStates', 'settings'] as const;
/** Tabellen, die zwischen Geräten synchronisiert werden */
export const SYNC_TABLES = ['categories', 'items', 'trips', 'containers', 'tripItems', 'packStates', 'settings'] as const;
/** Von den Einstellungen werden nur diese abgeglichen – der Rest (Migrationen, letzter Export) bleibt pro Gerät */
export const SYNCED_SETTINGS: readonly string[] = ['bodyWeight', 'photosEnabled', 'unusedCountsTemplates', 'catFilterMobile'];
