# Packliste

Ausrüstungslisten für Touren und Reisen als Progressive Web App (Smartphone, Tablet, Desktop, offline nutzbar).

## Funktionen

- **Inventar** mit Gewicht (Eingabe in g, kg, oz, lb), Volumen, Preis, Link und Notizen. Jeder Gegenstand kann **mehreren Kategorien** angehören. Filtern geht nach „mindestens eine“ oder „alle“ Kategorien, sortieren nach Name, Gewicht, Kategorie oder Änderung.
- **Trips** und **Großreisen mit Etappen**. Etappen erben die Liste der Reise und speichern nur Abweichungen (hinzufügen, anpassen, ausblenden, zurücksetzen).
- **Container:** mehrere Rucksäcke oder Taschen pro Trip, dazu „Am Körper“.
- **Vorlagen:** einen Trip aus einer Vorlage erstellen, einen Trip als Vorlage speichern, Vorlagen in bestehende Trips einfügen und kombinieren.
- **Gewicht:** aufgeteilt in Basis, am Körper, Verbrauch, Essen und Wasser. Außerdem pro Container (mit Volumen), pro Kategorie, die zehn schwersten Teile und das Verhältnis zum Körpergewicht.
- **Packmodus:** große Checkliste pro Container mit Fortschritt.
- **Rechner für Essen und Wasser:** Kalorien, Kaloriendichte, Reserve, Ausgangsgewicht und durchschnittlich getragenes Gewicht. Beim Wasser: Bedarf pro Stunde, Strecke ohne Quelle, Bedingungen.
- **Daten:** Sicherung und Wiederherstellung als JSON, Import aus LighterPack-CSV, Beispieldaten.

## Entwicklung

```bash
npm install
npm run dev      # http://localhost:5173, im LAN auch über die IP erreichbar
npm run build    # statische Dateien in dist/
```

## Deployment

`npm run build` erzeugt im Ordner `dist/` rein statische Dateien. Die Pfade sind relativ, deshalb funktioniert die App auch in einem Unterordner.

- **Webspace:** Den Inhalt von `dist/` per FTP oder SFTP hochladen, zum Beispiel nach `/packliste/`.
- **NAS:** In den Ordner des Webservers kopieren (bei Synology etwa Web Station).

**Wichtig:** Installieren lässt sich die App nur über **HTTPS** oder `localhost`. Für das Arbeiten offline braucht sie einen Service Worker, und auch der läuft nur unter diesen beiden Adressen. Über eine reine `http://192.168…`-Adresse im LAN funktioniert die App zwar, aber ohne Offline-Modus. Auf dem NAS deshalb ein Zertifikat einrichten (bei Synology mit Let's Encrypt).

Die Daten liegen pro Gerät und Browser lokal in IndexedDB und werden über `sync.php` auf dem NAS zwischen Geräten abgeglichen. Ein neues Gerät verbindest du, indem du in den Einstellungen den QR-Code eines verbundenen Geräts abfotografierst („Code anzeigen“ → „Code abfotografieren“).

### Synchronisation absichern

`sync.php` speichert die Daten pro Sync-Schlüssel in `sync-data/` neben dem Skript (der Ordner wird automatisch angelegt). Ohne weitere Konfiguration darf jeder Schlüssel einen neuen Datenbestand anlegen. Damit nur deine eigenen Geräte synchronisieren, lege neben `sync.php` eine Datei `sync-config.php` an, sobald deine Geräte verbunden sind:

```php
<?php return [
  'allow_new' => false, // nur Schlüssel, die schon Daten auf dem Server haben
];
```

`sync-config.php` und `sync-data/` gehören nicht ins Repository und sind in `.gitignore` eingetragen. `deploy.cmd` kopiert den Build auf das eigene NAS und lässt beide unangetastet; den Zielpfad darin an die eigene Umgebung anpassen.

## Architektur

- React, TypeScript und Vite, dazu `vite-plugin-pwa`
- Dexie.js (IndexedDB) mit `useLiveQuery` für reaktive Ansichten
- Hash-Routing (`#/trip/<id>/pack`), damit der Server keine Konfiguration braucht

| Datei | Inhalt |
|---|---|
| `src/db.ts` | Datenmodell und Datenbankschema |
| `src/logic.ts` | Reine Logik: Vererbung, Gewichte, Rechner, Formatierung |
| `src/actions.ts` | Schreibzugriffe: Vorlagen, Etappen-Überschreibungen, Import/Export |
| `src/useTripData.ts` | Lädt alle Daten, die eine Trip-Ansicht braucht |
| `src/pages/*` | Die Ansichten |

## Roadmap

- Druck- und PDF-Ansicht, Link zum Teilen, CSV-Export
- Rückblick nach dem Trip („benutzt / nicht benutzt“), Statistik pro Gegenstand
- Nachschubpunkte auf der Großreise, geteilte Ausrüstung in Gruppen
- Wartung und Ablaufdaten, Lagerort, Einkaufsliste

## Lizenz

MIT, siehe [LICENSE](LICENSE).
