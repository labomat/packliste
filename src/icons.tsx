/**
 * Icons aus Google Material Symbols (Outlined), als SVG eingebunden –
 * nur die hier gelisteten Icons landen im Build, funktionieren also auch offline.
 */
// Liste muss ein einziges String-Literal sein (Vite-Vorgabe)
const raw = import.meta.glob(
  '../node_modules/@material-symbols/svg-400/outlined/{explore,backpack,personal_bag,shelves,settings,accessibility_new,add,more_horiz,close,delete,arrow_upward,arrow_downward,check,subdirectory_arrow_right,chevron_right,keyboard_arrow_down,remove,drag_indicator,height,edit,hiking,camping,cabin,cottage,bed,king_bed,bedtime,airline_seat_flat,weekend,chair,checkroom,apparel,styler,dry_cleaning,local_laundry_service,footprint,steps,nordic_walking,snowshoeing,skillet,cooking,soup_kitchen,outdoor_grill,kitchen,flatware,restaurant,local_cafe,coffee,propane_tank,local_fire_department,water_drop,water_full,water_bottle,local_drink,lunch_dining,bakery_dining,breakfast_dining,ramen_dining,rice_bowl,set_meal,nutrition,egg,grocery,icecream,emoji_food_beverage,liquor,sports_bar,soap,sanitizer,shower,wash,clean_hands,dentistry,medical_services,healing,emergency,medication,health_and_safety,devices,mobile,battery_charging_full,battery_full,power,cable,headphones,electrical_services,solar_power,flashlight_on,lightbulb,highlight,light_mode,map,navigation,near_me,signpost,route,travel_explore,compass_calibration,mountain_flag,photo_camera,camera,videocam,description,badge,id_card,credit_card,wallet,receipt_long,menu_book,build,handyman,construction,carpenter,category,inventory_2,luggage,work,shopping_bag,star,sell,eyeglasses,visibility,sunny,umbrella,beach_access,ac_unit,severe_cold,mode_heat,thermostat,cloud,air,waves,landscape,forest,park,eco,pool,kayaking,rowing,sailing,surfing,scuba_diving,phishing,directions_bike,directions_walk,directions_car,train,flight,downhill_skiing,snowboarding,sledding,ice_skating,pets,toys,music_note,fire_extinguisher,cloud_off,cloud_done,sync,sort_by_alpha,history,weight,content_copy,add_a_photo,cached,checklist,move_item,flag,bolt,question_mark,alarm,qr_code_2,qr_code_scanner}.svg',
  { query: '?raw', import: 'default', eager: true },
) as Record<string, string>;

/** Eigene Icons für Motive, die Material Symbols nicht hat – Strichstärke an „Outlined 400“ angeglichen */
const own = (d: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
const CUSTOM: Record<string, string> = {
  // Hose: Bund, zwei Beine, Schritt
  trousers: own('M6.5 3h11v3l1.3 15h-4.9L12 11l-1.9 10H5.2L6.5 6zM6.5 6h11M12 6v3'),
  // Jacke: V-Kragen, lange Ärmel, Reißverschluss
  // durchgestrichenes Gewicht (Material „weight“ plus Schrägstrich) – „Gewicht nicht berücksichtigen“
  weight_off: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -960 960 960"><path fill="currentColor" d="M217-180h526l-63-440H280l-63 440Zm263-500q25.5 0 42.75-17.25T540-740q0-25.5-17.25-42.75T480-800q-25.5 0-42.75 17.25T420-740q0 25.5 17.25 42.75T480-680Zm104 0h96q23.11 0 40.05 14.5Q737-651 740-628l62 440q4 27-13.62 47.5Q770.75-120 743-120H217q-27.75 0-45.37-20.5Q154-161 158-188l62-440q3-23 19.95-37.5Q256.89-680 280-680h96q-8-14-12-28.57-4-14.56-4-31.43 0-50 35-85t85-35q50 0 85 35t35 85q0 17-4 31.5T584-680ZM217-180h526-526Z"/><path d="M130-850 830-90" fill="none" stroke="currentColor" stroke-width="70" stroke-linecap="round"/></svg>',
  jacket: own('M9 3 4.7 4.9a1.5 1.5 0 0 0-.9 1.3L2.6 18h2.8l1.5-7.5V21h10.2V10.5l1.5 7.5h2.8L20.2 6.2a1.5 1.5 0 0 0-.9-1.3L15 3l-3 3.2zM12 6.2V21'),
};

export const ICONS: Record<string, string> = {
  ...Object.fromEntries(
    Object.entries(raw).map(([path, svg]) => [
      path.slice(path.lastIndexOf('/') + 1, -4),
      svg.replace(/ width="\d+" height="\d+"/, ''),
    ]),
  ),
  ...CUSTOM,
};

/** Reihenfolge wie in der Liste oben (thematisch gruppiert) */
const ORDER = 'explore,backpack,personal_bag,shelves,settings,accessibility_new,add,more_horiz,close,delete,arrow_upward,arrow_downward,check,subdirectory_arrow_right,chevron_right,keyboard_arrow_down,remove,drag_indicator,edit,hiking,camping,cabin,cottage,bed,king_bed,bedtime,airline_seat_flat,weekend,chair,checkroom,apparel,jacket,trousers,styler,dry_cleaning,local_laundry_service,footprint,steps,nordic_walking,snowshoeing,skillet,cooking,soup_kitchen,outdoor_grill,kitchen,flatware,restaurant,local_cafe,coffee,propane_tank,local_fire_department,water_drop,water_full,water_bottle,local_drink,lunch_dining,bakery_dining,breakfast_dining,ramen_dining,rice_bowl,set_meal,nutrition,egg,grocery,icecream,emoji_food_beverage,liquor,sports_bar,soap,sanitizer,shower,wash,clean_hands,dentistry,medical_services,healing,emergency,medication,health_and_safety,devices,mobile,battery_charging_full,battery_full,power,cable,headphones,electrical_services,solar_power,flashlight_on,lightbulb,highlight,light_mode,map,navigation,near_me,signpost,route,travel_explore,compass_calibration,mountain_flag,photo_camera,camera,videocam,description,badge,id_card,credit_card,wallet,receipt_long,menu_book,build,handyman,construction,carpenter,category,inventory_2,luggage,work,shopping_bag,star,sell,eyeglasses,visibility,sunny,umbrella,beach_access,ac_unit,severe_cold,mode_heat,thermostat,cloud,air,waves,landscape,forest,park,eco,pool,kayaking,rowing,sailing,surfing,scuba_diving,phishing,directions_bike,directions_walk,directions_car,train,flight,downhill_skiing,snowboarding,sledding,ice_skating,pets,toys,music_note,fire_extinguisher,cloud_off,cloud_done,sync,sort_by_alpha,history,weight,content_copy,add_a_photo,cached,checklist,move_item,flag,bolt,question_mark'.split(',');

/** Auswahl für Kategorien (Reihenfolge = Anzeige im Auswahlraster) */
export const CATEGORY_ICONS = ORDER.filter((n) => ICONS[n]).filter(
  (n) => !['settings', 'add', 'more_horiz', 'close', 'delete', 'arrow_upward', 'arrow_downward', 'check', 'subdirectory_arrow_right',
    'chevron_right', 'keyboard_arrow_down', 'remove', 'drag_indicator', 'edit', 'explore', 'accessibility_new', 'cloud_off', 'cloud_done', 'sync', 'sort_by_alpha', 'history', 'content_copy', 'add_a_photo', 'cached', 'checklist', 'move_item', 'question_mark'].includes(n),
);

/** Vorschläge für bekannte Kategorienamen */
export const DEFAULT_CATEGORY_ICONS: Record<string, string> = {
  tragen: 'personal_bag', schlafen: 'bed', unterkunft: 'camping', kleidung: 'checkroom', schuhe: 'footprint',
  hose: 'trousers', hosen: 'trousers', jacke: 'jacket', jacken: 'jacket',
  küche: 'skillet', kochen: 'skillet', wasser: 'water_drop', hygiene: 'soap', 'erste hilfe': 'medical_services',
  elektronik: 'battery_charging_full', beleuchtung: 'flashlight_on', licht: 'flashlight_on', navigation: 'map',
  foto: 'photo_camera', dokumente: 'id_card', werkzeug: 'build', essen: 'lunch_dining', verpflegung: 'lunch_dining',
  sonstiges: 'category',
};

export function Icon({ name, className, title, style }: { name?: string; className?: string; title?: string; style?: React.CSSProperties }) {
  const svg = name ? ICONS[name] : undefined;
  if (!svg) return null;
  return (
    <span
      className={'icon' + (className ? ' ' + className : '')}
      style={style}
      title={title}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

/** Vorgegebene Bemerkungen an Listeneinträgen mit eigenem Icon und eigener Farbe; alles andere bekommt die Flagge */
export const NOTE_PRESETS = [
  { text: 'vorher laden', icon: 'bolt', key: 'charge' },
  { text: 'reparieren', icon: 'build', key: 'repair' },
  { text: 'optional', icon: 'question_mark', key: 'optional' },
  { text: 'Lastminute', icon: 'alarm', key: 'lastminute' },
] as const;
/** Vergleich ohne Groß-/Kleinschreibung, Leer- und Bindestriche („Last Minute“ = „Lastminute“) */
const norm = (text?: string) => (text ?? '').trim().toLowerCase().replace(/[\s-]+/g, '');
const preset = (text?: string) => {
  const t = norm(text);
  // „optional“ darf weiter ausgeführt werden („optional, nur bei Regen“) und bleibt dann trotzdem optional
  if (/^optional(?![a-zäöüß])/i.test((text ?? '').trim())) return NOTE_PRESETS.find((p) => p.key === 'optional');
  return NOTE_PRESETS.find((p) => norm(p.text) === t);
};
/** Eintrag mit der Bemerkung „Lastminute“ – erscheint beim Packen zusätzlich oben */
export const isLastMinute = (e: { notes?: string }) => preset(e.notes)?.key === 'lastminute';
export function noteIcon(text?: string): string {
  return preset(text)?.icon ?? 'flag';
}
/** CSS-Klasse für die Farbe der Bemerkung */
export function noteClass(text?: string): string {
  return 'note-' + (preset(text)?.key ?? 'other');
}
