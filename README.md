# Zeiterfassung V9

Webseite: https://blauesgruen.github.io/zee/

Erfasst Arbeitszeit oder bereits fertige Überstunden. Nach dem Anmelden wird
die bisherige Eingabeart einmal bestätigt. Arbeitszeit kann gegen Tages-,
Wochen- oder Monatssoll gerechnet werden. Es gilt immer das volle konfigurierte
Soll; fehlende Einträge zählen als 0. Wochen laufen Montag bis Sonntag und
zählen zum Monat ihres Montags. Einstellungen haben einen Gültigkeitsmonat
und eine Revision gegen gleichzeitiges Überschreiben.

## Lokal

`zeiterfassung.html` direkt öffnen: getrennte Offline-Beispieldaten.

    npm ci
    npm run preview

Vollständiger isolierter Ablauf:
http://127.0.0.1:8765/zeiterfassung.html?previewSync=1

Lokale Testcodes: `simulation-user` / `simulation-chef`.
Lokale Personen: `Beispiel A`, `Beispiel B`, `Beispiel Leer`.
Diese Codes gelten ausschließlich im lokalen Testserver; sie sind keine
produktiven Zugangsdaten. Windows PowerShell kann `npm.cmd` statt `npm` verwenden.

## Prüfen und bauen

    npm test
    npm run build

Die SQL-Prüfung verwendet ausschließlich PGlite mit synthetischen Testdaten.
Der Build schreibt öffentliche Dateien nach `dist/` und kopiert den einzigen
Berechnungskern `worktime.js` identisch in die Edge Function. Die öffentliche
Berechnungsdatei hat einen Inhalts-Hash; HTML und Service Worker werden im
gleichen Paket erzeugt. Backups und private Daten-Fixtures gehören nicht ins Repo.

## Supabase

Migration: `supabase/migrations/20261202135421_add_worktime_settings.sql`.
Neue Funktion: `supabase/functions/zee-sync/index.js` mit gemeinsamem
Berechnungskern unter `supabase/functions/_shared/worktime.js`.
Die bestehende Anmeldung nutzt serverseitig geprüfte Zugangscodes;
`verify_jwt=false` bleibt deshalb ausdrücklich konfiguriert.
Server-Schlüssel und produktive Codes gehören ausschließlich in die
Supabase-Umgebungsvariablen. Tabellen `people` und `time_entries` bleiben erhalten.

Einstellungen werden getrennt gespeichert. `saveWorktime` prüft die erwartete
Revision; Konflikte liefern HTTP 409. Chefansicht und Export verwenden dieselbe
Soll-/Saldorechnung. Zukünftige Arbeitseinträge werden auch serverseitig abgelehnt.

## Veröffentlichung

Das GitHub-Pages-Root enthält die gebauten öffentlichen Dateien. Die übrigen
Dateien sind Quellcode und Testwerkzeuge. Vor Backend-Änderungen die
Anwendungsdaten sichern und die Wiederherstellung isoliert prüfen. Dann
Migration, abwärtskompatible Funktion und Frontend-Paket gemeinsam ausrollen.
Bei Rückkehr zum vorherigen Frontend einen neuen Service-Worker-Cache-Namen
verwenden; die zusätzliche Einstellungstabelle zunächst erhalten.
