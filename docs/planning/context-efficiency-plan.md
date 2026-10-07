# Plan: weniger Kontext für Änderungen an Monura

Stand: 2026-10-07. Ziel ist eine verhaltensgleiche Strukturverbesserung, keine neue
Funktion und keine vorgezogene Freischaltung der Haushaltsmodule.

Dieser Plan ist eine gezielt zu lesende Arbeitsliste. Er wird nicht zum Pflichtkontext
für jede Aufgabe. Für normale Änderungen bleibt [AGENTS.md](../../AGENTS.md) der Einstieg.

## Ziel und Grenzen

Eine Änderung soll möglichst mit dem betroffenen Vertrag, einem fachlich passenden
Implementierungsteil und den zugehörigen Tests verständlich sein. Maximale Einsparung
bedeutet weniger notwendiges Wissen, nicht möglichst viele kleine Dateien.

- Öffentliche APIs, DTOs, SQL-Ergebnisse, Validierung, Fehlermeldungen und UI-Verhalten
  bleiben unverändert. Geld-, Datums- und Wiederholungsregeln werden nicht modernisiert.
- Migrationen, historische Definitionen und Checksums bleiben unverändert.
- Modulgrenzen, Lazy Loading, Zugriffsprüfungen, RLS und Transaktionsgrenzen bleiben erhalten.
- Kein generisches CRUD-Framework, kein zentraler Sammel-Helper und keine neuen Laufzeit-
  Abhängigkeiten allein für diesen Umbau.
- Legacy-Verzeichnisse, Lockfiles und generierte Dateien werden nicht wegen ihrer Größe
  umgebaut. Bestehende Exporte sind erst nach Prüfung löschbar.
- Commit, GitHub-Issues, Push und Deployment werden jeweils gesondert beauftragt.

## Ausgangslage und Messung

Die erste Runde hat lokale Anweisungen, selektive Referenzen, Testbefehle und CI vereinheitlicht.
Sie ist als eigenständiger Commit versioniert. Die bereits vorhandene historische Planung
`docs/planning/household-tenancy-issues.md` wurde separat gesichert und bleibt inhaltlich unverändert.

| Bereich | Dateien | Zeilen vor diesem Plan |
| --- | --- | ---: |
| Budget | Service / Oberfläche / Service-Tests | 2.332 / 2.141 / 1.029 |
| Pantry | Service / Oberfläche / Client-Helper | 936 / 1.437 / 399 |
| Gemeinsame Verträge | `lib/types.ts` / `lib/server/db.ts` | 740 / 551 |
| Gemischte Tests | `monura-service` / `module-ui-network` | 455 / 855 |
| Styling | `globals.css` / `workspace.css` | 1.799 / 313 |

Vor dem Umbau und nach Abschluss dieselben Vergleichsaufgaben untersuchen, ohne sie
tatsächlich funktional umzusetzen:

1. Budget: Validierung einer Transaktion ändern.
2. Budget: Jahresauswertung oder Wiederholungstermin ändern.
3. Budget: einen Editor ändern, ohne andere Ansichten zu kennen.
4. Pantry: einen Bestandsfilter oder eine Mengenmutation ändern.
5. Planning/Vehicles: eine lokale Funktion ändern, ohne andere Module zu lesen.
6. Core: einen Datenbankvertrag verstehen; anschließend einen modulspezifischen Stil ändern.

Je Aufgabe festhalten: notwendige Dateien/Abschnitte einschließlich Anweisungen, deren
Zeichenumfang, Such-/Leseaufrufe bis zum passenden Test und gelesene fremde Zuständigkeiten.
Wiederholtes Lesen mitzählen; nicht pauschal alle Abhängigkeiten als Pflichtkontext einstufen.
Nach Möglichkeit tatsächliche Token-Nutzung vergleichbarer Läufe getrennt erfassen.
Zeichen, Bytes und Zeilen sind nur Näherungen, keine gemessene Token-Ersparnis.

Arbeitsziel: bei den bislang großen Budget-/Pantry-Aufgaben den notwendigen Textumfang
mindestens halbieren. Dies ist eine zu überprüfende Zielmarke, keine garantierte Einsparung.
Andere Aufgaben dürfen durch zusätzliche Dateien, Anweisungen oder Abstraktionen nicht
spürbar aufwendiger werden. Bei verfehltem Ziel zuerst Zuständigkeiten verbessern, nicht
blind weiter zerlegen. Die Messwerte gehören in eine separate, nur dafür gelesene Referenz.

## Abstimmung mit Haushaltsfähigkeit

Der [Feature-Checkpoint](../feature-checkpoint.md) ist maßgeblich: #58 hat noch offene
Entscheidungen; #59–#61 konvertieren Services, Routen und private Dateien, #62 den Client-Lebenszyklus.

- Typverträge, Testorganisation und reine Funktionen lassen sich vorher verhaltensgleich trennen.
- Datenbankabhängige Extraktionen werden mit dem jeweils zuständigen Tenancy-Issue abgestimmt.
  Falls dessen Schnittstelle noch offen ist, wird nur die reine Extraktion erledigt; der
  Datenzugriff bleibt bis zur Entscheidung an seiner bisherigen Stelle.
- Keine zweite Datenbank-/Haushaltsabstraktion neben der vorgesehenen Ausführungsgrenze.
- Mandantenkonvertierung und mechanische Extraktion erhalten getrennte, nachvollziehbare Commits.
- Die globalen Modul-APIs bleiben gesperrt und die Core-Home bleibt verbunden. Retained
  Services/Oberflächen sind Konvertierungsgrundlagen, nicht ungenutzter Code.
- Solange die Module gesperrt sind, kann ihre UI isoliert automatisiert geprüft werden;
  eine vollständige manuelle Abnahme erfolgt erst nach autorisierter Wiederanbindung.

## Reihenfolge und Arbeitspakete

Status bedeutet Planungsstand, nicht eine Aussage über bereits erteilte Commit-/Push-Freigaben.
Jedes Paket wird vor Beginn gegen den dann aktuellen Arbeitsbaum und Checkpoint geprüft.

| ID | Paket und Ergebnis | Voraussetzung | Grober Aufwand | Risiko |
| --- | --- | --- | --- | --- |
| E00 | Erste Dokumentations-/Workflow-Runde separat prüfen und bei Freigabe committen | bestehende Änderungen abgrenzen | 0,5 Tag | niedrig |
| E01 | Vergleichsaufgaben vermessen, Baseline und Vertragsinventar festhalten | E00 oder klar getrennte Arbeitsstände | 0,5–1 Tag | niedrig |
| E02 | Client-sichere DTOs nach Core, Pantry, Planning, Budget und Vehicles aufteilen | E01 | 0,5–1,5 Tage | niedrig–mittel |
| E03 | Unabhängige Datenbank-/Migrationsverträge aus `db.ts` herauslösen | E01 | 0,5–1 Tag | niedrig–mittel |
| E04 | Gemischte Tests trennen; minimalen Fixture-Support und sichere lokale PG-Prüfung bereitstellen | E02/E03 für neue Importpfade | 1,5–3 Tage | niedrig–mittel |
| E05 | Budget: reine Funktionen und aktuelle Standarddefinitionen extrahieren | E02–E04 | 1–2 Tage | mittel |
| E06 | Budget: fachliche Schreib-/Leseoperationen aufteilen | E05 + abgestimmte Tenancy-Schnittstelle | 1–2 Tage | mittel |
| E07 | Budget: Perioden, Wiederholungen und Auswertungen trennen | E06 | 1–2 Tage | mittel |
| E08 | Budget: Ansichten, Editoren und Daten-Lebenszyklus schrittweise trennen | E05–E07; #62 bei Kontextänderungen | 1,5–3 Tage | mittel |
| E09 | Pantry: reine Helper und fachliche Service-Teile trennen | E02–E04 + Tenancy-Abstimmung | 1–2 Tage | mittel |
| E10 | Pantry: Ansichten und Editoren trennen; Planning-Erweiterung isoliert halten | E09 | 1–2 Tage | mittel |
| E11 | CSS nach Grundlagen, Shell und Modulen ordnen, Kaskade erhalten | E08/E10 | 1–2 Tage | mittel |
| E12 | Planning, Vehicles, Core und Installer gezielt nachvermessen und nur bei Nutzen nachteilen | E08–E11 | 0,5–2 Tage | abhängig vom Befund |
| E13 | Bestätigte Duplikate, tote Exporte und Übergangsimporte bereinigen | E12 | 0,5–1 Tag | niedrig–mittel |
| E14 | Kontextvergleich, vollständige Regression und aktualisierte Einstiege | alle gewählten Pakete | 0,5–1 Tag | niedrig |

Die Schätzungen umfassen Implementierung und Prüfung und werden nach E01/E05 aktualisiert.
Der vollständige Umfang entspricht grob mehreren Arbeitswochen, nicht einem einzigen Umbau.
E02/E03 und später E09 sind fachlich unabhängig; sie müssen nicht auf Budget warten.
Gemeinsam genutzte Dateien werden trotzdem nacheinander verändert, um Konflikte zu vermeiden.

## Konkrete Zielgrenzen

### E02–E04: Verträge und Tests zuerst

- DTOs erhalten eindeutige Eigentümer, zum Beispiel `lib/types/{core,pantry,planning,budget,vehicles}.ts`.
  Typimporte bleiben client-sicher; der bisherige Einstieg kann vorübergehend kompatibel re-exportieren.
  Verbraucher werden pro Eigentümer migriert, nicht durch einen großen projektweiten Umbau.
- DB-/Migrationsinterfaces werden unabhängige Blattmodule ohne Import des Pool-/Bootstrap-Codes.
  Die bekannten typseitigen Schleifen werden entfernt; es wird kein Laufzeit-Zyklus behauptet.
  Pool, Transaktionen und Migrationsausführung werden nicht zugleich neu entworfen.
- `tests/monura-service.test.ts` wird in Pantry-, Planning- und Auth-Tests getrennt.
  Reine Auth-Tests benötigen anschließend keinen fachfremden Datenbank-Bootstrap.
- Budget-Tests werden passend zu den späteren Bereichen gegliedert. UI-Netzwerk-Fixtures
  werden wiederverwendbar, behalten aber strikte Ablehnung unerwarteter Requests.
- Echte Integrations-/Sicherheitsprüfungen bleiben bestehen. Fragile Quelltext-Strings werden
  bei betroffenen Extraktionen durch Verhalten oder gezielte Import-/AST-Prüfung ersetzt,
  ohne die geprüfte Sicherheitseigenschaft zu verlieren.
- Der lokale PostgreSQL-Testbefehl erzeugt nur einen eigenen temporären Container mit
  synthetischen Zugangsdaten und localhost-Bindung und räumt ihn auch bei Fehler/Abbruch auf.
  Er verwendet oder löscht niemals die lokale Monura-Datenbank; CI bleibt separat anschließbar.
- Testnamen und die Auswahl in `scripts/run-tests.mjs` werden zusammen aktualisiert.

### E05–E08: Budget als größter Hebel

- Reine Geld-/Datums-/Validierungsregeln, DTO-Mapping und aktuelle Kategorie-Standards
  erhalten fachlich benannte Dateien. Keine universelle `helpers.ts` mit allen Regeln.
- Fachliche Bereiche: Kategorien, Budgetpositionen, Transaktionen, Konten, Ziele,
  Gläubiger, Belege, Perioden/Wiederholungen und Auswertungen/Export.
  Die exakte Gruppierung richtet sich nach gemeinsamen Regeln und tatsächlichen Imports.
- `service.ts` bleibt zunächst ein kompatibler öffentlicher Einstieg. Interne Teile importieren
  einander nicht über diesen Einstieg. Transaktionsübergreifende Orchestrierung bleibt explizit;
  das Verschieben einer Funktion darf keine zusätzlichen Transaktionen erzeugen.
- Historische `data-migration-v4.ts` und deren Katalog bleiben eingefroren, auch wenn dort
  ähnlich aussehende aktuelle Definitionen vorhanden sind.
- UI: zuerst Ansichten/Editoren, dann klar begrenzte Daten-Hooks. Der Modul-Einstieg
  koordiniert Navigation und gemeinsame Zustände statt alle Formulare zu implementieren.
  Keine Hooks, die unbemerkt sämtliche Modulbereiche laden.
- Fokus, Tastatur, Drawer, Entwürfe, Filter und Request-Abbruch werden pro Extraktion getestet.
  Komponenten dürfen beim Tabwechsel nicht unbeabsichtigt zusätzlichen State verlieren.

### E09–E12: übrige Zuständigkeiten

- Pantry: Bestandsoperationen, Zonen, Standardartikel und Übersicht trennen; Client-Helper
  nach Formatierung, Filtern, Ablaufstatus und Übersicht gruppieren. Genutzte Demo-Daten bleiben.
- Planning bleibt eigenständig. Die optionale Pantry-Erweiterung bleibt ein ausdrücklich
  freigeschalteter Integrationspunkt, kein gemeinsamer Domain-Service.
- CSS wird zunächst unter Beibehaltung sämtlicher Selektoren und der exakten wirksamen
  Regelreihenfolge extrahiert. Bestehende Eintrittsdateien können Import-Fassaden bleiben.
  Keine gleichzeitige Umstellung auf CSS Modules, kein Redesign und keine Token-Neubenennung.
- Größere Restkandidaten sind `vehicles/activity-service.ts`, `planning-app.tsx`, `auth.ts`
  und Installer-Tests. Größe allein rechtfertigt keine Teilung. Vehicles ist bereits teilweise
  gegliedert; Auth wird nur bei bewiesener, klarer Zuständigkeit weiter getrennt.
- Duplikate nur vereinheitlichen, wenn Grenzwerte, Fehlermeldungen und Null-/Leerwertregeln
  wirklich übereinstimmen. Tote Exporte erst nach statischer und dynamischer Nutzungsprüfung
  sowie Prüfung von Kompatibilität und CLI-Einstiegen entfernen.

## Einstieg und Schutz vor erneuter Unübersichtlichkeit

Nach der tatsächlichen Extraktion erhalten Budget/Pantry bei Bedarf kurze lokale `AGENTS.md`:
Datei-Zuständigkeit, zwei bis drei Regeln und passende Testbefehle. Server- und UI-Einstiege
verweisen auf gemeinsame Vertragsreferenzen statt diese mehrfach abzuschreiben.
Die Root-Anweisung bleibt kurz; sie verlinkt diesen Gesamtplan nicht als Pflichtlektüre.

- Neue fachliche Regeln werden beim Eigentümer ergänzt, nicht im allgemeinen Kontextdokument.
- Im Regelfall gehört zu einer Funktion ein klar zuordenbarer Testbereich; gemeinsame
  Fixtures erhalten keine umfangreiche DSL oder konfigurierbare Test-Allzweckmaschine.
- Kleine zusammengehörige Funktionen bleiben zusammen. Datei-/Zeilengrenzen sind Hinweise,
  keine automatischen CI-Verbote. Generierte Codekarten oder umfassende Abhängigkeitsberichte
  werden nicht jeder Aufgabe mitgegeben.
- Architekturprüfungen sichern sinnvolle Grenzen: keine Serverimporte in Client-Verträgen,
  keine neuen Runtime-Zyklen, keine unerlaubten Modulimporte und keine umgangenen Guards.
  Sie erzwingen nicht jeden vorgeschlagenen Dateinamen.

## Abschlusskriterien pro Paket

1. Bestehende Änderungen und öffentliche Verträge vor Beginn prüfen; nur den Paketumfang ändern.
2. Passende Regressionen vor der Extraktion feststellen und bestehende Assertions erhalten.
3. Währenddessen gezielt prüfen; zum Abschluss `npm run check` ausführen.
4. Bei Runtime-/Bundling-Änderungen zusätzlich `npm run build`; bei SQL, Migrationen,
   Transaktionen, Locks, RLS oder geschützter Dateiablage die zuständigen echten PG-/Integrationstests.
   Installer-Änderungen benötigen zusätzlich `npm run check:installer`.
5. Bei UI/CSS die relevanten Workspace-/Autofill-/Netzwerkprüfungen und nach Wiederanbindung
   responsive Ansichten sowie Hell-/Dunkelmodus prüfen. Nicht mögliche manuelle Prüfungen offen ausweisen.
6. Den betroffenen Einstieg und die Testauswahl im gleichen Paket aktualisieren. Keine
   umfassende Dokumentationsneufassung als Begleitänderung.
7. Abschluss protokollieren: geändert, geprüft, nicht geprüft, Kontextmessung und nächster Schritt.
   Kleine getrennte Commits ermöglichen Rücknahme ohne Vermischen mit neuen Features.

## Wiederaufnahme

Aktuell erledigt: E00, erste Einstiegs-/Workflow-Runde separat versioniert; dieser Plan.
Aktuell nicht erledigt: E01–E14. Nächster Schritt: E01, Baseline lesend untersuchen und dokumentieren.
Die aktuelle GitHub-Synchronisierung ist keine Freigabe für weitere Umsetzung oder Deployment.

Nach jedem Paket hier nur diese kurze Statusangabe fortschreiben. Ausführliche Ergebnisse
gehören in den betreffenden Commit/PR oder eine selektive Referenz, nicht als wachsende Historie
in Root-AGENTS. Der Auftrag „Setze E05 um“ genügt zur Auswahl; vor Umsetzung sind trotzdem
aktueller Checkpoint, lokale Anweisungen und Arbeitsbaum maßgeblich.
