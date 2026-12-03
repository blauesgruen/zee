# Prüfstand V9.2 · 03.12.26

Lokale Prüfung abgeschlossen. Build: `cd12d991619b`. Dieser Bericht dokumentiert die Prüfung vor der Veröffentlichung. Keine produktiven Daten durch die Prüfung verändert.

| Prüfung | Stand |
| --- | --- |
| Berechnung Tag/Woche/Monat, Überstunden, fehlendes Soll/0, negative Salden | Bestanden |
| 432 unabhängige Monatsvergleiche einschließlich Schaltjahr, Jahres-/Wochengrenzen und Zukunftseinträgen | Bestanden |
| Globale Einstellung mit bestehendem Backend speichern/laden; ältere Einträge erhalten | Bestanden, isolierte Testumgebung |
| Browserablauf Einrichtung, zwei Geräte, Konflikte, Chefansicht und Export | Bestanden, isolierte Testumgebung |
| Globale Einstellung in Oberfläche über mehrere Jahre, Vorschau und Zukunftsanzeigen | Bestanden |
| SQL-Speicherung, Revisionen und Berechtigungen | Bestanden, isolierte PGlite-Datenbank |
| Mobile Ansicht und Hell-/Dunkelmodus | Bestanden im bestehenden Browserablauf |
| Kalender und Jahresstandard nach Umbau | Bestanden: alle vier Kalenderfelder, alte Browserwerte, Jahreswechsel und Monatsnavigation |
| Ersteinrichtung ohne „Unvollständig“ oder undefinierten Vorher-Saldo | Bestanden |
| Vollständiger authentifizierter Ablauf im Produktivsystem | Nicht ausgeführt; keine produktiven Testdaten angelegt |

Ausführung: `npm.cmd test`; Browserprüfungen in `tests/browser-integration.playwright.js`, `tests/date-range.playwright.js` und `tests/global-settings.playwright.js`.

Korrigierte Anzeigen: Änderungsvorschau nennt denselben Gesamtzeitraum wie die Gesamtkachel; zukünftige Bestandswerte zählen nicht in die Einheiten-/Minutensumme und werden in der Tagesanzeige nicht als geleistet dargestellt. Bei der Ersteinrichtung wird nur das berechnete Ergebnis mit „Einrichtung abschließen“ angezeigt.

Zusätzlich korrigiert: Beim Ergänzen fehlender Einheitenbezeichnungen bleiben bereits gespeicherte Minutenwerte eines Tageseintrags erhalten.

Die neue Einstellung wird als eine globale Regel im bestehenden Speicherformat gespeichert. Frühere Monatsregeln werden erst nach ausdrücklicher Bestätigung in der Oberfläche ersetzt. Tag/Woche/Monat für die Sollberechnung bleiben verfügbar; „Nur Überstunden“ benötigt keine Sollwerte. Dafür ist keine Schema- oder Backendänderung erforderlich; die bestehende Speicherfunktion wurde isoliert mit dem neuen Format geprüft.

Grenzen: Die Browserprüfungen liefen in Chromium mit Desktop- und mobiler Ansicht. Für diesen Umbau wurde kein physisches iPhone/Safari und kein authentifizierter Produktivablauf getestet. Die vorherige Kalenderkorrektur hatte zusätzlich einen WebKit-Test; dieser wurde für V9.2 nicht erneut ausgeführt.
