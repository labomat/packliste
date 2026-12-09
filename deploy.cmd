@echo off
rem Neue Version bauen und auf das NAS kopieren.
rem   deploy.cmd         -> dritte Stelle +1 (z. B. 0.3.1 -> 0.3.2), fuer Fehlerbehebungen und Kosmetik
rem   deploy.cmd minor   -> zweite Stelle +1 (z. B. 0.3.2 -> 0.4.0), wenn neue Funktionen dazukommen
rem Danach wird der Stand in Git committet und mit der Version getaggt.
setlocal
cd /d "%~dp0"
set "PATH=C:\Program Files\nodejs;%PATH%"
set "TARGET=\\labostation\web\packliste"
set "BUMP=%~1"
if "%BUMP%"=="" set "BUMP=patch"
if /i not "%BUMP%"=="patch" if /i not "%BUMP%"=="minor" (
  echo Unbekannter Parameter "%BUMP%". Erlaubt: patch ^(Standard^) oder minor.
  exit /b 1
)

call npm.cmd version %BUMP% --no-git-tag-version >nul || exit /b 1
for /f "usebackq delims=" %%v in (`node -p "require('./package.json').version"`) do set "VER=%%v"
echo === Packliste v%VER% wird gebaut ===

call npm.cmd run build
if errorlevel 1 (
  echo Build fehlgeschlagen - Versionsnummer wird zurueckgesetzt.
  git checkout -- package.json package-lock.json
  exit /b 1
)

echo === Kopiere nach %TARGET% (sync-data und sync-config.php bleiben erhalten) ===
robocopy dist "%TARGET%" /E /XF Thumbs.db /NP /NJH /NJS /NDL /R:1 /W:1 >nul
if errorlevel 8 (
  echo Kopieren fehlgeschlagen.
  exit /b 1
)
rem alte Build-Dateien entfernen - nur im assets-Ordner, der komplett aus dem Build stammt
robocopy dist\assets "%TARGET%\assets" /MIR /XF Thumbs.db /NP /NJH /NJS /NDL /R:1 /W:1 >nul
if errorlevel 8 (
  echo Aufraeumen von assets fehlgeschlagen.
  exit /b 1
)

git add -A
git commit -q -m "Release v%VER%"
git tag "v%VER%"
echo === v%VER% ist auf dem NAS ===

rem Nur von main aus pushen (archiv-historie enthaelt die alte, private Historie) und nur den neuen Tag - nie --tags
for /f "usebackq delims=" %%b in (`git branch --show-current`) do set "BRANCH=%%b"
if /i not "%BRANCH%"=="main" (
  echo Branch "%BRANCH%" ist nicht main - kein Push zu GitHub.
  exit /b 0
)
echo === Pushe v%VER% zu GitHub ===
git push -q origin main "refs/tags/v%VER%"
if errorlevel 1 (
  echo Push zu GitHub fehlgeschlagen - spaeter von Hand: git push origin main v%VER%
  exit /b 0
)
echo === v%VER% ist auf GitHub ===
