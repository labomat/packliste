<?php
/**
 * Packliste – Synchronisation (läuft in jeder PHP-Umgebung ≥ 7.4, ohne Datenbank).
 *
 * Jeder Sync-Schlüssel hat seinen eigenen Datenbestand: sync-data/<sha256(schlüssel)>.json.
 * Ohne Schlüssel lässt sich der Dateiname nicht erraten. Optional legt eine Datei
 * sync-config.php neben diesem Skript fest, wer synchronisieren darf:
 *   <?php return [
 *     'allow_new' => false,              // false: nur Schlüssel, die schon Daten auf dem Server haben
 *     'keys' => ['ein-weiterer-schluessel'], // zusätzlich immer erlaubt
 *   ];
 * Ohne diese Datei ist jeder Schlüssel erlaubt.
 *
 * Protokoll (POST, JSON, Header X-Sync-Key):
 *   { "since": <seq>, "changes": [ { "table", "key", "t", "v" (Datensatz als JSON-Text, null = gelöscht) } ] }
 * Antwort:
 *   { "seq": <aktuelle seq>, "changes": [ alle Änderungen mit seq > since ] }
 * Pro Datensatz gewinnt die jüngste Änderung (t = Zeitstempel des Geräts).
 *
 * Fotos (einzelne JPEG-Dateien in sync-data/<sha256(schlüssel)>-photos/):
 *   GET  ?photo=<id>&size=full|thumb  → Bild
 *   POST ?photo=<id>&size=full|thumb  → Bild als Rohdaten hochladen
 * Fotos ändern sich nie (neues Foto = neue ID). Nicht mehr verwendete werden beim Abgleich aufgeräumt.
 */

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
// erlaubt Sync auch aus der lokalen Entwicklungsumgebung (Schutz über den Schlüssel)
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Headers: Content-Type, X-Sync-Key');
header('Access-Control-Allow-Methods: POST, GET, OPTIONS');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') { http_response_code(204); exit; }

function fail(int $code, string $msg): void {
  http_response_code($code);
  echo json_encode(['error' => $msg]);
  exit;
}

$key = $_SERVER['HTTP_X_SYNC_KEY'] ?? '';
if (strlen($key) < 16) fail(401, 'Sync-Schlüssel fehlt oder ist zu kurz (mind. 16 Zeichen).');

$dir = __DIR__ . '/sync-data';
$file = $dir . '/' . hash('sha256', $key) . '.json';

$configFile = __DIR__ . '/sync-config.php';
if (is_file($configFile)) {
  $config = include $configFile;
  if (!is_array($config)) $config = [];
  $allowed = ($config['allow_new'] ?? true)
    || is_file($file)
    || in_array($key, $config['keys'] ?? [], true);
  if (!$allowed) fail(403, 'Dieser Sync-Schlüssel ist auf dem Server nicht freigegeben.');
}

if (!is_dir($dir) && !@mkdir($dir, 0770)) fail(500, 'Ordner sync-data kann nicht angelegt werden – Schreibrechte für den Webserver prüfen.');
if (!is_file($dir . '/index.html')) @file_put_contents($dir . '/index.html', '');
$photoDir = $dir . '/' . hash('sha256', $key) . '-photos';

// ---------- Fotos ----------
if (isset($_GET['photo'])) {
  $id = (string)$_GET['photo'];
  $size = ($_GET['size'] ?? '') === 'thumb' ? 'thumb' : 'full';
  if (!preg_match('/^[A-Za-z0-9-]{8,64}$/', $id)) fail(400, 'Ungültige Foto-ID.');
  $path = "$photoDir/$id-$size.jpg";
  if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    if (!is_file($path)) fail(404, 'Foto nicht gefunden.');
    header('Content-Type: image/jpeg');
    header('Cache-Control: private, max-age=31536000, immutable');
    header('Content-Length: ' . filesize($path));
    readfile($path);
    exit;
  }
  if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $data = file_get_contents('php://input');
    if ($data === false || $data === '') fail(400, 'Keine Bilddaten empfangen (Upload-Grenze des Servers?).');
    if (strlen($data) > 4 * 1024 * 1024) fail(413, 'Foto ist zu groß.');
    if (bin2hex(substr($data, 0, 3)) !== 'ffd8ff') fail(415, 'Nur JPEG-Fotos werden angenommen.');
    if (!is_dir($photoDir) && !@mkdir($photoDir, 0770)) fail(500, 'Foto-Ordner kann nicht angelegt werden – Schreibrechte für sync-data prüfen.');
    if (@file_put_contents("$path.tmp", $data) === false || !@rename("$path.tmp", $path)) fail(500, 'Foto kann nicht gespeichert werden.');
    echo json_encode(['ok' => true]);
    exit;
  }
  fail(405, 'Methode nicht erlaubt.');
}

$fp = @fopen($file, 'c+');
if (!$fp) fail(500, 'Datendatei kann nicht geöffnet werden – Schreibrechte für sync-data prüfen.');
flock($fp, LOCK_EX);
$raw = stream_get_contents($fp);
$store = $raw ? json_decode($raw, true) : null;
if (!is_array($store)) $store = ['seq' => 0, 'rows' => []];

$tables = ['categories', 'items', 'trips', 'containers', 'tripItems', 'packStates', 'settings'];

if ($_SERVER['REQUEST_METHOD'] === 'GET') {
  // Status: wie viele Datensätze liegen auf dem Server?
  $count = 0;
  foreach ($store['rows'] as $r) if ($r['v'] !== null) $count++;
  flock($fp, LOCK_UN); fclose($fp);
  echo json_encode(['seq' => $store['seq'], 'records' => $count]);
  exit;
}

$in = json_decode(file_get_contents('php://input'), true);
if (!is_array($in)) { flock($fp, LOCK_UN); fclose($fp); fail(400, 'Ungültige Anfrage.'); }
$since = (int)($in['since'] ?? 0);

$dirty = false;
foreach (($in['changes'] ?? []) as $c) {
  if (!is_array($c) || !in_array($c['table'] ?? '', $tables, true) || !isset($c['key'], $c['t'])) continue;
  $id = $c['table'] . '|' . json_encode($c['key'], JSON_UNESCAPED_UNICODE);
  $t = (float)$c['t'];
  $old = $store['rows'][$id] ?? null;
  if ($old && $old['t'] > $t) continue; // Server hat schon eine jüngere Version
  $store['seq']++;
  // v = Datensatz als JSON-Text (unverändert gespeichert) oder null für gelöscht
  $v = isset($c['v']) && is_string($c['v']) ? $c['v'] : null;
  $store['rows'][$id] = ['table' => $c['table'], 'key' => $c['key'], 't' => $t, 'seq' => $store['seq'], 'v' => $v];
  $dirty = true;
  if ($c['table'] === 'items') $itemsChanged = true;
}

// Fotos aufräumen, auf die kein Gegenstand mehr verweist (erst nach einer Stunde – das
// Foto wird vor dem Gegenstand hochgeladen)
if (!empty($itemsChanged) && is_dir($photoDir)) {
  $refs = [];
  foreach ($store['rows'] as $r) {
    if ($r['table'] !== 'items' || $r['v'] === null) continue;
    $v = json_decode($r['v'], true);
    if (is_array($v) && !empty($v['photo'])) $refs[(string)$v['photo']] = true;
  }
  foreach (glob("$photoDir/*.jpg") ?: [] as $f) {
    if (!preg_match('/^(.+)-(full|thumb)\.jpg$/', basename($f), $m)) continue;
    if (!isset($refs[$m[1]]) && filemtime($f) < time() - 3600) @unlink($f);
  }
}

if ($dirty) {
  ftruncate($fp, 0);
  rewind($fp);
  fwrite($fp, json_encode($store, JSON_UNESCAPED_UNICODE));
  fflush($fp);
}
flock($fp, LOCK_UN);
fclose($fp);

$out = [];
foreach ($store['rows'] as $r) {
  if ($r['seq'] > $since) $out[] = ['table' => $r['table'], 'key' => $r['key'], 't' => $r['t'], 'v' => $r['v']];
}
echo json_encode(['seq' => $store['seq'], 'changes' => $out], JSON_UNESCAPED_UNICODE);
