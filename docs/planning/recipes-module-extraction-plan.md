# Eigenständiges Recipes-Modul: Auslagerungsplan

Current runtime: [#93 integrated initialization, lifecycle and technical acceptance](recipes-module-acceptance.md) supersedes the staged rollout/initializer restrictions below. Existing data still requires explicit offline handover; the dated implementation and verification record remains historical.

Planstand: 08.11.2026. **Vom Benutzer genehmigt und als Epic #86 beauftragt.**
Basis: `origin/main` auf `e721b8d` nach dem Merge von PR #85.
Die lokale Instanz lief zu Planungsbeginn auf dem funktional gleichen Stand `d187427`.

Umsetzungsstand 09.11.2026: #87–#93 sind technisch abgeschlossen. #87 definiert
Vertrag und Koordination; #88 registriert Recipes/Core v2; #89 liefert den expliziten
Offline-Handover; #90 die eigenen Services/APIs; #91 Recipe book / Week plan;
#92 getrennt autorisierte Lager-/Einkaufsintegration; #93 integriert Startup,
unabhängigen Lebenszyklus, verifizierten Resume und echte Wiederherstellungsprüfungen.
Die frühere Produktionssperre ist damit historisch. Bestehende Daten benötigen
weiterhin den ausdrücklichen Handover; unvollständige Vorbereitung bleibt gesperrt.

#94 dokumentiert den [Review-/Merge-Handover und die menschliche Abnahme](recipes-module-review.md)
sowie die [aktuelle Upgrade-/Rollback-Anleitung](recipes-module-operator.md).
Abschlussstand 10.11.2026: PR #95 ist gemergt (`061c5bb`); die separat beauftragte
lokale Docker-Aktualisierung lief auf dem inhaltsgleichen Stand `f5b73e9` erfolgreich.
Der Benutzer hat seine Funktionstests bestätigt und die Schliessung von #94 und
Epic #86 ausdrücklich beauftragt. Die als unpraktikabel gemeldete Gestaltung der
Einkaufslisten folgt als separater Benutzer-Issue/Auftrag ausserhalb dieses Scopes.
Abschnitt 3 beschreibt weiterhin den historischen Ausgangszustand vor der Auslagerung.

## 1. Zielbild und genehmigter Umfang

`recipes` wird ein reguläres fünftes Fachmodul mit dem englischen UI-Namen
**Recipes**, eigener Home-Kachel, Navigation, Haushaltszuweisung, Backend,
API-Autorisierung, Datenhoheit und vollständigem Installations-/Deaktivierungszyklus.

**Genehmigter Umfang:** Zum neuen Modul gehören Rezeptbuch **und Wochenplanung**.
Der Benutzer hat den Plan bestätigt und GitHub-Issues sowie Implementierungsbeginn
beauftragt. Die technische Präzisierung steht im
[verbindlichen RM-01-Vertrag](recipes-module-contract.md).

| Eigentümer | Fachlicher Umfang |
| --- | --- |
| Recipes | Rezeptbuch, Zutatenkatalog, Mengen/Portionen, Quellen und Attribution, Archiv, 50 Schweizer Vorlagen, URL-Import, Wochen-/Mahlzeitenplanung und gespeicherte Rezeptstände |
| Planning | Einkaufslisten und Positionen, Einkaufsläufe, gespeicherte Einkaufsvorschauen, bestätigte Listenübernahme, Einkaufs-/Bestätigungshistorie |
| Pantry | Lagerartikel, Mengen, Zonen, MHD und physische Lagerbewegungen |
| Core | Anmeldung, Haushaltsauswahl, Administration, Modulmanifest und allgemeine Zugriffsgrenzen |

Die vorhandene exakte Mengenrechnung bleibt als reine, gemeinsam verwendbare
Bibliothek erhalten. Recipes kann Zutatenbedarf seiner Mahlzeiten anzeigen; der
bestätigte Einkauf berücksichtigt zusätzlich die Planning- und Pantry-Daten.

In Recipes erscheinen **Recipe book** und **Week plan**. Die Auswahl einer
Einkaufsliste bzw. die Einkaufsprüfung wird dort als freigegebene Integration
angeboten. Planning bleibt direkt für Einkaufslisten aufrufbar.

## 2. Verhalten bei unterschiedlicher Modulauswahl

| Wirksame Module im Haushalt | Verfügbares Verhalten |
| --- | --- |
| Recipes | Rezepte anlegen/importieren/bearbeiten/archivieren, Vorlagen übernehmen, Portionen und Wochenmahlzeiten verwalten; keine Pantry-/Planning-Anfragen |
| Planning | Einkaufslisten verwalten, vorhandene Einkaufspositionen und eigene Bestätigungshistorie lesen; keine Live-Rezeptabfragen |
| Recipes + Pantry | Zusätzlich ausdrückliche Zutaten-Lagerzuordnung und berechtigter Bestands-/MHD-Einblick; keine versteckten Einkaufslistenschreibzugriffe |
| Recipes + Planning | Rezeptbedarf ausdrücklich an einen Einkaufslauf/eine Liste übergeben; ein fehlender Pantry-Zugriff wird niemals als Lagerbestand null behandelt |
| Recipes + Planning + Pantry | Gesamtablauf mit frischem Lagerabgleich, Einkaufsprüfung und bestätigter Listensynchronisierung |
| Pantry + Planning | Bestehende direkte Lager-/Nachkaufhinweise für Einkaufslisten bleiben nutzbar |

Für die erste Auslagerung bleibt die vorhandene lagergestützte Einkaufsvorschau an
alle drei beteiligten Module gebunden. Die Zweierkombination Recipes + Planning
bietet die bewusste Verbindung zu Einkaufsläufen; ein zusätzlicher automatischer
„Einkauf ohne Lagerabgleich“ wäre ein gesonderter Funktionsentscheid.

Deaktivieren erhält Daten. Gespeicherte Mahlzeiten behalten ihren Rezeptstand;
Rezeptänderungen aktualisieren ihn weiterhin nur nach ausdrücklicher Auswahl.
Historische Herkunftstexte in Planning gehören zu dessen gespeicherten Einkäufen;
das berechtigt nicht zum Lesen aktueller Recipes-Daten.

## 3. Befund im bestehenden Code

- Der Modulvertrag kennt derzeit vier IDs. `scripts/module-config.mjs`, dessen
  Typdeklaration, Modul-Host, Backend-Loader, Installer und Admin-Auswahl brauchen
  einen zusätzlichen Eintrag.
- Core v1 begrenzt `monura_household_modules.module_id` per Datenbank-Check auf
  diese vier IDs. RLS prüft zusätzlich den tatsächlichen Modulkontext. Eine neue
  Kachel allein würde daher weder Datenzugriff noch Eigenständigkeit herstellen.
- Planning besitzt elf Tabellen und Migrationen v1–v6. Rezeptbuch, Zutaten,
  Mahlzeiten, Einkaufsläufe und erzeugte Einkaufspositionen sind miteinander
  verbunden. Die gesamte Schreibstrecke verwendet dieselbe Haushaltssperre.
- `shopping_list_items` referenziert aktuell Einkaufslauf und Zutat; Mahlzeiten
  referenzieren Rezepte/Zutaten. Die Bestätigung schreibt Listenpositionen,
  Laufrevision und Bestätigungsbeleg gemeinsam atomar.
- Der bisherige Initialisierer prüft den zuletzt angewendeten Schemavertrag,
  bevor er neue Migrationen ausführt. Purge entfernt Tabellen und das jeweilige
  Modul-Ledger; Neuinstallation spielt die Modulhistorie erneut ab.

Die Auslagerung muss deshalb auch Migration, Sperrreihenfolge, historische
Verifikation und unabhängige Neuinstallation berücksichtigen.

## 4. Datenbesitz und sichere Überführung

### Zu Recipes überführen

Die Inhalte folgender bisheriger Planning-Tabellen wechseln vollständig zu Recipes:

- `planning_ingredients`
- `planning_recipes`
- `planning_recipe_ingredients`
- `planning_meals`
- `planning_meal_ingredients`
- `planning_starter_recipe_imports`
- `planning_starter_ingredient_links`

Ziel sind die sieben im [RM-01-Vertrag](recipes-module-contract.md#2-verbindliche-tabellenzuordnung)
festgelegten `recipes_*`-Tabellen. Planning behält `shopping_lists`,
`shopping_list_items`, `planning_procurement_runs` und
`planning_procurement_previews` inklusive Bestätigungsbelegen.

### Migrationsregeln

1. Vollständiges, geprüftes Backup von Anwendung, Keycloak, Uploads und privater
   Konfiguration; schreibende Dienste für die Überführung pausieren.
2. Ergänzende Core-Migration erlaubt die neue Modul-ID. Ergänzende Recipes-
   Migrationen erstellen das eigene Schema mit erzwungener RLS. Eine neue
   Planning-Migration bildet den Eigentumswechsel ab.
3. Ein expliziter Wartungsplan zeigt Quell-/Zielbestand, betroffene Haushalte,
   Modulfreigaben, Konflikte und Versionsstände. Der dazugehörige Apply-Schritt
   koordiniert die Übergabe und protokolliert den Fortschritt.
4. UUIDs, Reihenfolge, Mengen, Einheiten, Revisionen, Zeitstempel, Quellen,
   Archivierungen, Mahlzeitensnapshots, Vorlagenherkunft und bestätigte Pantry-
   Referenzen vollständig erhalten. Keine erneute Namenszuordnung oder Neuanlage
   bereits übernommener Vorlagen.
5. Quell-/Zielzeilen anhand einer festen Tabellen-/Spaltenzuordnung vergleichen.
   Kollisionen oder unklare Eigentumszustände brechen ab. Datenübernahme und
   Stilllegung der alten Datenhaltung erfolgen atomar; kein parallel beschreibbarer
   alter und neuer Rezeptbestand.
6. Neue Modulgrenzen entfernen modulübergreifende Fremdschlüssel. Planning speichert
   externe Zutaten-/Rezeptherkunft als geprüfte Referenz bzw. historischen Snapshot;
   Verknüpfungen innerhalb eines Moduls behalten Haushalts-Fremdschlüssel.
7. Bestehende Migrationsnamen, SQL-Payloads, Checksums und Ledger-Einträge bleiben
   unverändert. Der neue letzte Verifier prüft den beabsichtigten Zielvertrag und
   übernimmt alle weiterhin relevanten Sicherheitsprüfungen auf die jeweiligen
   Eigentümer; er darf nicht blind entfernte historische Tabellen verlangen.
8. Neustart erst nach vollständiger Eigentums-/Schema-/Rollenprüfung. Unterbrochene
   Übergaben benötigen einen überprüfbaren Wiederaufnahmeweg. Ein Programm-Rollback
   nach der Datenüberführung verwendet einen passenden vollständigen Restore oder
   einen ausdrücklich geprüften Rückweg; alter Code wird nicht gegen das neue
   Schema gestartet.

**Besonderer Prüfpunkt:** Die unveränderten Planning-Migrationen v1–v6 erzeugen noch
das alte Rezept-/Mahlzeitenschema. Eine frische Planning-only-Installation und
Planning-Purge/Neuinstallation bei erhaltenem Recipes müssen trotzdem funktionieren.
Die neue Endmigration muss leere historische Zwischenstrukturen sicher bereinigen,
ohne kanonische Recipes-Tabellen anzufassen. Die koordinierte Überführung bestehender
Daten und dieser Neuinstallationsweg werden vor dem eigentlichen Umbau auf einer
Wegwerfdatenbank nachgewiesen. Ein Ledger-Reset ist keine Lösung.

## 5. Berechtigungen und Upgrade bestehender Haushalte

- Recipes ist global und pro Haushalt unabhängig von Planning auswählbar.
- Bestehende Mitgliedschaften bleiben unverändert. Instanzadministratoren erhalten
  keinen impliziten Zugriff auf Rezeptdaten.
- Der Upgrade-Plan schlägt vor, Recipes dort mit gleichem Aktivierungszustand
  zuzuweisen, wo bisher Planning die Rezeptfunktionen freigegeben hatte. Globale
  Deaktivierung und deaktivierte Haushalte dürfen dadurch nicht umgangen werden.
- Haushalte mit Daten, aber ohne entsprechende bisherige Freigabe, erhalten keine
  neuen Rechte allein aufgrund des Datenbestands. Solche Fälle erscheinen im Plan.
- Änderungen der Modulzuweisung werden auditiert und alte Sitzungs-/Manifestrevisionen
  ungültig. Die Freigabe erfolgt ausdrücklich im Upgrade-Verfahren.
- Die historische Fallback-Konfiguration für Installationen ohne
  `MONURA_ENABLED_MODULES` wird nicht still erweitert. Der Upgrade-Schritt und der
  Installer führen Recipes explizit auf.
- Deaktivieren, Wiederaktivieren und Modul-Purge besitzen eigene, getestete
  Eigentumsinventare. Planning-Purge darf Recipes erhalten und umgekehrt. Offene
  Integrationsläufe erfordern vor einem destruktiven Recipes-Purge eine bewusste
  Auflösung; historische gekaufte Positionen und Belege werden nicht mitgelöscht.

## 6. Schnittstellen und bestätigte Einkaufsübergabe

### Eigene Recipes-API

Neue kanonische Endpunkte unter `/api/recipes`, unter anderem Zutaten, Vorlagen,
URL-Import, Rezepte und Mahlzeiten. Implementierung und UI liegen unter
`lib/server/modules/recipes/` und `components/modules/recipes/`.

Vorhandene Rezept-/Zutaten-/Mahlzeiten-URLs unter `/api/planning/...` bleiben
Kompatibilitäts-Aliase mit gleichem DTO-Verhalten. Sie prüfen den **neuen fachlichen
Eigentümer Recipes**, auch wenn Planning deaktiviert ist. Die Routeninventare
müssen diesen Eigentümer ausdrücklich ausweisen; das URL-Präfix allein entscheidet
nicht mehr. Alte DTO-Typnamen können als Übergangs-Aliase erhalten bleiben.

### Benannte Integrationen

- `recipes-pantry`: ausdrückliche Lagerzuordnung und autorisierte Bestandsdaten.
- `recipes-planning`: autorisierte Mahlzeiten-/Zutatenstände für Einkaufsläufe.
- Die lagergestützte Einkaufsprüfung benötigt alle drei Freigaben.
- Das bestehende `pantry-planning` für direkte Nachkaufhinweise bleibt bestehen.

Jeder Eigentümer verwendet seine eigene Haushaltstransaktion. Kein Fremdtabellen-
Join und kein modulübergreifend wiederverwendeter DB-Kontext. Serverinterne Belege
binden Übergaben an Haushalt, Identität, Sitzung, Eingaberevision und Verwendungszweck;
übertragenes Browser-JSON begründet keine solche Berechtigung.

Planning behält die finale Listenmutation, Laufrevision und den Bestätigungsbeleg
in **einer** Transaktion. Wiederholungen bleiben idempotent; manuelle Positionen und
bereits gekaufte Generationen behalten ihre heutige Bedeutung.

**Technischer Freigabepunkt vor der Persistenzänderung:** Ein kleines
PostgreSQL-Integrationsmodell muss zeigen, wie eine koordinierende Haushaltssperre
über getrennte Eigentümertransaktionen mit sämtlichen beteiligten Schreibpfaden
zusammenarbeitet. Eine parallele Mahlzeiten-/Zutatenänderung darf keine veraltete
Liste bestätigen; Deaktivierung oder Haushaltswechsel muss vor dem Schreiben greifen.
Keine Sequenz aus mehreren ungesicherten Schreiboperationen und keine Lockerung
der RLS-Grenze. Die vorhandene zeitgebundene Pantry-Lesegarantie wird separat
beibehalten und nicht als Lagerreservierung dargestellt.

## 7. Beauftragte Arbeitspakete in Epic #86

GitHub: [Epic #86](https://github.com/Snadretto/Monura_dev/issues/86), native
Unter-Issues #87–#94 mit hinterlegten blockierenden Abhängigkeiten. Umsetzung auf
`feat/recipes-module-extraction`. RM-01 entspricht #87, RM-02 #88, fortlaufend bis
RM-08 #94. Vertrags- und Protokollnachweise stehen im [RM-01-Vertrag](recipes-module-contract.md).

| Paket | Liefergegenstand | Abhängigkeit |
| --- | --- | --- |
| RM-01 Fach-/Integrationsvertrag | Umfang, Eigentümer, UI, Modulmatrix, API-Aliase, Sperr-/Bestätigungsprotokoll, Upgrade-/Purge-Regeln; Nachweis der kritischen Konkurrenzfälle | Fachliche Entscheidung aus Abschnitt 1 |
| RM-02 Modulgrundlage | Katalog/Typen/Capabilities, Core-Erweiterung, Admin-Auswahl, Installer, Ladegrenzen und separat geschützter Recipes-Backend-Einstieg | RM-01 |
| RM-03 Migrationsprototyp und Überführung | Neuinstallation, bestandserhaltende Überführung, deaktivierte Daten, historische Verifier, Unterbrechung/Wiederaufnahme, unabhängige Purge/Neuinstallation | RM-01, RM-02 |
| RM-04 Recipes-Domäne und APIs | Rezept-/Zutaten-/Mahlzeitenservices, Schweizer Katalog und URL-Import umziehen; neue Routen und kompatible alte Zugänge | RM-03 |
| RM-05 Eigenständige Oberfläche | Recipes-Kachel, Recipe book/Week plan, Ladezustände, Entwürfe, Fokus/Escape, Abbruch bei Modul-/Haushaltswechsel; Planning als Einkaufslisten-Arbeitsbereich | RM-04 |
| RM-06 Optionale Integrationen | Pantry-Zuordnung und vollständige Einkaufsprüfung über getrennte autorisierte Eigentümer; atomare/idempotente Planning-Bestätigung | RM-04, RM-05, freigegebenes RM-01-Protokoll |
| RM-07 Betriebs- und Regressionstests | Alle Modulkombinationen, RLS, Konkurrenz, Kompatibilität, Disable/Re-enable/Purge/Reinstall, echtes Backup/Restore, Desktop/Mobil | RM-03 bis RM-06 |
| RM-08 Dokumentation und Abnahme | AGENTS, README, Feature-Checkpoint, API/Datenmodell/Validierung, Installer/Operator-Anleitung, Aktualisierung betroffener Folge-Issues und dokumentierte Benutzerabnahme | RM-07 |

Die Pakete können nacheinander auf einem neuen Epic-Branch von aktuellem `main`
umgesetzt werden. Zusammengehörige Eigentums- und Zugriffsänderungen werden gemeinsam
ausgerollt; Zwischenstände mit widersprüchlichen Berechtigungen bleiben unveröffentlicht.
Ein lokales oder produktives Deployment folgt nach Implementierung und gesondertem Auftrag.

## 8. Abnahmekriterien

- Recipes lässt sich allein installieren/zuweisen; Rezeptbuch, Vorlagen, URL-Import
  und Wochenplanung funktionieren ohne Planning oder Pantry und ohne deren Requests.
- Planning allein bedient Einkaufslisten einschließlich vorhandener gekaufter
  Positionen und historischer Belege. Die direkte Pantry-Integration bleibt nutzbar.
- Der komplette Drei-Modul-Ablauf liefert dieselben exakten Mengen und Rundungen
  wie bisher. Manuelle Positionen, Portionen, Käufe und Bestätigungswiederholungen
  bleiben erhalten.
- Migrierte Rezepte, Archive, Quellen, Mahlzeitensnapshots, Vorlagenherkunft,
  Pantry-Identitäten und Einkaufshistorie stimmen mit dem vorherigen Bestand überein.
- Kein Lesen/Schreiben fremder Haushalte, kein Admin-Datenbypass, keine verdeckten
  Modulaufrufe. Alte API-Aliase umgehen keine Freigabe.
- Parallele Änderungen, veraltete Vorschauen, Abbrüche, Wiederholungen und
  Modul-/Mitgliedschaftsentzug hinterlassen keine teilweise Einkaufsbestätigung.
- Disable/Re-enable sowie unabhängige Purge/Neuinstallation sind in jeder
  relevanten Reihenfolge nachgewiesen; ein Purge löscht nur den ausdrücklich
  gewählten Eigentümerbestand.
- `npm run check`, erforderliche PostgreSQL-/RLS-/Migrationsfälle, vollständige
  Browser-/HTTP-Tests, Installer-Prüfung, Build und Audits bestehen. Dokumentierte
  Bestandsmigration und echter Restore werden auf Wegwerf-Instanzen geprüft.
- Die menschliche Abnahme deckt Standalone-Recipes und den vollständigen
  Einkaufsablauf ab. Automatisierte Tests ersetzen diese Freigabe nicht.

## 9. Folge-Issues und Projektdokumentation

Epic #86 mit #87–#94 ist angelegt. Abgeschlossene #68/#79 bleiben geschlossen.
#80 (Quellensuche) ist Recipes zugeordnet; Anbieterentscheidung und Implementierung bleiben offen.
#82 bleibt die fachliche Inhaltsprüfung des migrierten Schweizer Katalogs.
Die in #94 aktualisierten Folge-Issues unterscheiden bei #81: Einkäufe einlagern betrifft
Planning + Pantry; gekochte Mahlzeiten verbrauchen betrifft Recipes + Pantry.
Der übergeordnete #69-Vertrag ist entsprechend aktualisiert; #80/#81 bleiben offen.

Die technische Umsetzung aktualisiert insbesondere den zentralen Modulkatalog samt
Typdeklaration, Core-Verifikation/Administration, DB-/Tabellen-/Routeninventare,
Modul-Host und Backend-Loader, Integrationsverträge, Installer-Listen und Legacy-
Defaults, Operator- und Wiederherstellungsabläufe sowie AGENTS, README und die
betroffenen API-, Datenmodell-, UI- und Validierungsreferenzen.

## Referenzen

- [Fachvertrag Rezeptplanung](recipe-meal-planning-contract.md)
- [Backend- und Eigentumsgrenzen](../module-backend-boundaries.md)
- [Frontend- und Ladegrenzen](../module-frontend-boundaries.md)
- [Bestätigung und Einkaufshistorie](../planning-procurement.md)
- [Pantry-Zuordnung](../planning-pantry-stock.md)
- [URL-Import](../planning-recipe-url-import.md)
- [Haushaltsgrenze](../household-access-boundary.md)
- [Operator- und Upgrade-Ablauf](../household-operations.md)
