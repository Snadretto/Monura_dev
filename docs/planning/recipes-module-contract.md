# Recipes-Auslagerung: verbindlicher Fach- und Integrationsvertrag

Current runtime: [#93 integrated initialization, lifecycle and technical acceptance](recipes-module-acceptance.md) supersedes the staged rollout/initializer restrictions below. Existing data still requires explicit offline handover; the dated implementation and verification record remains historical.

Stand: 08.11.2026 · [Epic #86](https://github.com/Snadretto/Monura_dev/issues/86) ·
[RM-01 / #87](https://github.com/Snadretto/Monura_dev/issues/87).

Der Benutzer hat den [Auslagerungsplan](recipes-module-extraction-plan.md) mit
Rezeptbuch **und Wochenplanung** in Recipes freigegeben. Dieser Vertrag legt den
Zielzustand für #88–#94 fest. [#88 registriert Recipes](recipes-module-registration.md)
hinter einer Rollout-Sperre; vier Module bleiben nutzbar. Der PostgreSQL-Nachweis
dieses Vertrags ist ein isoliertes Protokollmodell. Die Rezeptdaten und Funktionen
werden durch [#89s expliziten Offline-Handover](recipes-module-handover.md) überführt;
der normale Zwischen-Runtime bleibt bis zur Vorbereitung bei Planning v6 und danach
gesperrt, bis die Folgepakete den integrierten Betrieb bereitstellen.
[#90s API-Checkpoint](recipes-module-api.md) implementiert die Recipes-Domäne und
die direkten alten Aliase hinter der unveränderten Produktionssperre. UI und
vollständige Mehrmodul-Koordination bleiben #91–#93.

[#91s UI-Checkpoint](recipes-module-ui.md) stellt Recipe book / Week plan unter
Recipes bereit; Planning zeigt Einkaufslisten. Produktionssperre und expliziter
Handover bleiben erhalten; optionale Integrationen folgen mit #92.

[#92s Integrations-Checkpoint](recipes-module-integrations.md) implementiert den
produktiven Koordinator, gebundene Eigentumsbelege, Lagerzuordnung und atomare
Einkaufsbestätigung unter getrennter Autorisierung. Die Produktionssperre sowie
der explizite Startup-/Handover-Freigabepunkt bleiben bis #93 erhalten.

## 1. Eigentümer und Modulauswahl

| Eigentümer | Daten und Funktionen |
| --- | --- |
| Recipes (`recipes`, UI **Recipes**) | Wiederverwendbare Zutaten, Rezepte/Zeilen, Portionen, Quellen/Attribution, Archiv, Vorlagenherkunft, URL-Import und Mahlzeiten mit unveränderlichen Rezeptständen |
| Planning (`planning`) | Einkaufslisten/Positionen, Einkaufsläufe, Einkaufsvorschauen, gekaufte Generationen und finale Bestätigungsbelege |
| Pantry (`pantry`) | Standardartikel, stabile Referenzen, Lagerpositionen, Mengen, Zonen, MHD und Lagerbewegungen |
| Core | Identitäten, Mitgliedschaften, Haushalte, Modulzuweisungen, Administration, Sitzungs-/Manifestrevisionen und Koordinationsgrenze ohne Domänen-DB-Zugriff |

Recipes-only bietet **Recipe book** und **Week plan**, einschliesslich aller 50
Vorlagen und URL-Import. Es lädt keine Planning- oder Pantry-Daten. Planning-only
bedient Einkaufslisten und eigene gespeicherte Einkaufshistorie. Herkunftstexte in
bereits bestätigten Einkäufen sind Planning-eigene historische Kopien, keine
Berechtigung zum Abruf des aktuellen Rezepts.

Recipes + Pantry erlaubt ausdrücklich bestätigte Zutaten-Lagerzuordnungen und
berechtigte Bestandsansichten. Recipes + Planning erlaubt die Verbindung zu einem
Einkaufslauf. Lagergestützte Vorschau/Bestätigung benötigt **alle drei** Module.
Ohne Pantry wird kein Bestand von null unterstellt und kein neuer automatischer
Einkaufsmodus eingeführt. Direkte Pantry-Planning-Nachkaufhinweise bleiben erhalten.

Reine Mengen-/Kalenderrechnung bleibt in `lib/` ohne Backend-/DB-Abhängigkeit.
Exakte Dezimal-/Bruchrechnung, vollständige Aggregation vor Rundung, explizite
Pantry-Identitäten, manuelle Mengenprüfungen und unveränderte Mahlzeitensnapshots
behalten die Regeln des [bisherigen Fachvertrags](recipe-meal-planning-contract.md).

## 2. Verbindliche Tabellenzuordnung

| Bisher Planning-owned | Künftiger Eigentümer / Ziel |
| --- | --- |
| `planning_ingredients` | Recipes / `recipes_ingredients` |
| `planning_recipes` | Recipes / `recipes_recipes` |
| `planning_recipe_ingredients` | Recipes / `recipes_recipe_ingredients` |
| `planning_meals` | Recipes / `recipes_meals` |
| `planning_meal_ingredients` | Recipes / `recipes_meal_ingredients` |
| `planning_starter_recipe_imports` | Recipes / `recipes_starter_recipe_imports` |
| `planning_starter_ingredient_links` | Recipes / `recipes_starter_ingredient_links` |
| `shopping_lists`, `shopping_list_items` | Planning; Namen bleiben erhalten |
| `planning_procurement_runs`, `planning_procurement_previews` | Planning; Namen bleiben erhalten |

Die explizite `recipes_`-Namensgruppe verhindert Kollisionen mit unverändert
wiederabgespielten alten Planning-Migrationen. Bestehende UUIDs/Spaltenwerte,
Revisionen, Zeitstempel, Reihenfolgen, Archive, Snapshots und Importidentitäten
werden erhalten. Haushaltsreferenzen und erzwungene restriktive RLS gelten auf
allen neuen Tabellen. Interne FK bleiben zusammengesetzt und haushaltsgebunden.

Der FK von Einkaufspositionen zu bisherigen Zutaten wird in einer neuen Migration
abgelöst. Planning behält dessen UUID als externe Herkunft, zugehörige Namen,
Einheiten und Provenienz als eigene Kopie. Der Lauf-FK bleibt Planning-intern.
Es entstehen keine modulübergreifenden FK oder Laufzeit-SQL-Joins.

## 3. Kanonische Routen und Kompatibilität

| Künftige kanonische Route | Bisheriger Alias | Eigentümer / zusätzlich benötigte Module |
| --- | --- | --- |
| `/api/recipes` und `/api/recipes/[id]` | `/api/planning/recipes` und `…/[id]` | Recipes |
| `/api/recipes/ingredients` und `…/[id]` | `/api/planning/ingredients` und `…/[id]` | Recipes |
| `/api/recipes/starter-recipes` | `/api/planning/starter-recipes` | Recipes |
| `/api/recipes/import` und `…/confirm` | `/api/planning/recipe-import` und `…/confirm` | Recipes |
| `/api/recipes/meals` und alle vorhandenen Unteraktionen | `/api/planning/meals` und gleiche Unteraktionen | Recipes |
| `/api/recipes/ingredients/[id]/pantry-link` | `/api/planning/ingredients/[id]/pantry-link` | Recipes-Integration + Pantry |
| `/api/recipes/pantry-stock` | `/api/planning/pantry-stock` | Recipes-Integration + Pantry |
| `/api/planning/procurement-runs` und vorhandene Unteraktionen | unverändert | Planning; Mahlzeitenbezug über Recipes-Integration |
| `/api/planning/procurement-runs/[id]/preview` und `…/confirm` | unverändert | Planning-Integration + Recipes + Pantry |

Methoden, DTO-Felder und Fehler-/Cacheverhalten bleiben kompatibel. Der alte
URL-Präfix gewährt keine Planning-Ersatzberechtigung: Rezept-Aliase prüfen Recipes,
auch bei deaktiviertem Planning. Routeninventar und Loader-Grenzen erhalten eine
explizite Eigentümerzuordnung. Statische Routen wie `ingredients`/`import` werden
beim neuen Sammelendpunkt nicht als Rezept-ID behandelt.

Ungültige/fehlende Freigaben müssen vor Backend-Laden scheitern. Instanzadministration
begründet keine Mitgliedschaft. Alle Schritte verwenden den eingefrorenen Haushalt,
Identität und Sitzungskontext. Erfolgreiche und fehlerhafte Antworten bleiben privat.

## 4. Koordination über getrennte Eigentümertransaktionen

Die heutige gemeinsame Planning-Schreibsperre reicht nach der Aufteilung nicht aus:
Recipes-Schreibvorgänge und Planning-Bestätigungen müssen denselben
haushaltsgebundenen Koordinationsschlüssel respektieren.

### Verbindliche Reihenfolge

1. Authentifizieren, Origin/CSRF und eingefrorenen Kontext prüfen; kurze vorläufige
   Haushalts-/Modulzulassung durchführen und deren Transaktion abschliessen.
2. Vor **dauerhaft gehaltenen** Core-Autorisierungszeilensperren den gemeinsamen
   Recipes-Planning-Mutex für genau diesen Haushalt erwerben. Wartezeit begrenzen
   (Ziel: höchstens fünf Sekunden); Abbruch darf keinen wartenden Zugriff später
   unbemerkt schreiben lassen.
3. Erst danach die jeweilige Eigentümertransaktion öffnen/zulassen. Sie prüft
   Mitgliedschaft, Revision und benötigte aktuelle Modulfreigaben erneut, bindet
   Rolle/RLS an genau einen Eigentümer und hält seine Autorisierung bis Commit.
4. Für die Mehrschrittintegration hält eine zusätzliche, kurzlebige Koordinations-
   transaktion ausschliesslich den Mutex. Sie hält **keine Core-Zeilensperren**
   zwischen den Eigentümerschritten und erhält keinen Domänen-DB-Kontext.
5. Eigentümerschritte laufen nacheinander mit separaten Transaktionen. Ein interner,
   nicht serialisierbarer Lease bindet freigegebene Schritte an Haushalt, Identität,
   Revision, Lebensdauer und Zweck. Der Schritt überspringt nur den bereits vom
   Koordinator gehaltenen gemeinsamen Mutex; Modul-/Zeilenprüfungen bleiben aktiv.
6. Alle Recipes-Mutationen sowie Planning-Listen-/Positions-/Laufmutationen nutzen
   dieselbe Reihenfolge. Interne Aufrufer erhalten standardmässig Schreibkoordination.
   Ausdrücklich lesende Schritte wie URL-Vorschau benötigen keinen Schreibmutex;
   Mutationseinstiege dürfen einen solchen Kontext nicht als Schreibfreigabe nutzen.

**Nicht zulässig:** Ein anderer Schreiber hält Core-`FOR SHARE`, während er auf
den Mutex wartet. Bei gleichzeitigem administrativem Entzug könnte ein weiterer
Eigentümerschritt hinter dessen exklusiver Sperranforderung warten: ein Zyklus.
Die Mutex-Bindung muss deshalb an die Transaktionsgrenze vorgezogen werden; blosses
Ergänzen einer weiteren Sperre in `lockPlanningMutation()` wäre unzureichend.

Der Lease wird ausschliesslich innerhalb der überprüften Core-Grenze erstellt.
Eine WeakMap/entsprechende private Bindung akzeptiert keine aus Browser-JSON
rekonstruierten Marken. Er kann weder fremde Haushalte noch neue Modulprivilegien
freischalten. Die bestehenden Verbote verschachtelter/privilegierter Domänenzugriffe
bleiben bestehen; nur der Core-Koordinator verwaltet seine eigene Sperrverbindung.

### Bestätigungsablauf und Belege

Unter der Koordination werden frische autorisierte Recipes-Mahlzeiten-/Zutatenstände,
Planning-Lauf/Listendaten und separat berechtigte Pantry-Bestände gelesen. Interne
Quellbelege binden ihre Inhalte und Versionen an den ursprünglichen Kontext und
Verwendungszweck. Browser-JSON ersetzt keinen Quellbeleg. Vollständige Eingabe- und
Bestandsfingerprints bleiben erforderlich.

Die letzte Planning-Transaktion prüft alle benötigten aktuellen Modulfreigaben,
Vorlagenidentität/-ablauf, Entscheidungen und unveränderten Eingaben. Listenpositionen,
Laufrevision und unveränderlicher Bestätigungsbeleg committen gemeinsam. Identische
normalisierte Wiederholung liefert den vorhandenen Beleg; abweichende Entscheidungen
unter derselben Vorschau-ID ergeben einen Konflikt. Manuelle Positionen und gekaufte
Generationen behalten die [bestehenden Regeln](../planning-procurement.md).

Recipes-Eingaben können während der Koordination nicht unbemerkt wechseln.
Pantry bleibt ein zeitgebundener, frischer Bestandssnapshot und keine Reservierung.
Ein bereits wirksamer Entzug führt vor einem neuen Schreibcommit zur Ablehnung.
Ein Entzug, der hinter einer schon autorisierten finalen Transaktion wartet, wird
danach wirksam; diese Sperrreihenfolge gilt auch für die spätere HTTP-Abnahme.

Abbruch vor dem finalen Commit rollt diesen zurück. Nach einem tatsächlich erfolgten
Commit macht ein verlorener HTTP-Response den Commit nicht rückgängig; der gespeicherte
Beleg ermöglicht die sichere Wiederholung. Provider-Abrufe finden nicht unter dem
Einkaufs-Koordinationsmutex statt. Verbindung und Lease werden bei Fehlern freigegeben;
ein abgelaufener Lease ist kein Wiederaufnahme-Token.

## 5. Upgrade, Migration und unabhängiger Lebenszyklus

Core erlaubt `recipes` durch eine neue Migration. Neue Recipes-Migrationen besitzen
das Zielschema; eine neue Planning-Endmigration entfernt die historische Kopplung.
Payloads und Ledger-Historie aller bestehenden Migrationen bleiben unverändert.

Der Operator-Plan bindet Quell-/Zielversionen und Bestandsfingerprints, aktive sowie
deaktivierte Daten, betroffene Haushalte und vorgeschlagene Modulzuweisungen an
einen überprüfbaren Plan-Hash. Vor Apply werden diese Vorbedingungen erneut geprüft.
Anwendungsschreiber bleiben bis zum vollständigen Handover angehalten; ein Journal
macht Unterbrechung/Wiederaufnahme prüfbar. Fehlende oder widersprüchliche Eigentums-
zustände blockieren normale Requests statt einen alten/neuen Doppelbetrieb zu erlauben.

Die sieben Tabellen werden spaltentreu in die kanonische Recipes-Gruppe übernommen.
Kollisionen werden nicht über Namen oder stilles Überschreiben gelöst. Der
transaktionale Übergabeschritt verifiziert Inhalt/Anzahl, ersetzt alte Beziehungen
und legt die alte Schreibhaltung still. Bei Fehlern bleiben Quelldaten verfügbar.
Ein vorher erstelltes vollständiges Backup umfasst Anwendung, Keycloak, Uploads und
Konfiguration; Restore und passender alter Programmstand werden gemeinsam geprüft.

Eine Neuinstallation bzw. Planning-Purge/Neuinstallation muss alte Planning-v1–v6-
Zwischenstrukturen weiterhin korrekt durchlaufen und in der neuen Endmigration
bereinigen. Vorhandene `recipes_*`-Tabellen werden dabei nicht verändert. Recipes-only
initialisiert kein Planning-Schema. Die neuen Endverifier prüfen den Zielvertrag
einschliesslich aller weiterhin relevanten alten Sicherheitsregeln am richtigen
Eigentümer; entfernte Tabellen werden nicht durch blindes Aufrufen alter Verifier
wieder vorausgesetzt. Dies wird in #89 auf PostgreSQL umgesetzt und nachgewiesen.

Modulzuweisungen werden ausdrücklich geplant, auditiert und mit ungültig gemachten
Sitzungsrevisionen übernommen. Bestehende Mitgliedschaften bleiben unverändert;
deaktivierte/unzugewiesene Daten erzeugen keine Freigabe. Fehlende globale Modul-
Konfiguration behält ihren historischen Fallback ohne stilles Recipes-Enablement.

Disable erhält Daten und stoppt neue Integrationen. Planning kann eigene historische
Positionen weiterhin bedienen und einen eigenen Lauf bewusst auflösen. Recipes-Purge
setzt aufgelöste aktive Kopplungen voraus; Planning-Historie bleibt erhalten.
Planning-Purge betrifft seine Listen/Läufe/Belege und erhält Rezepte/Mahlzeiten.
Beide unabhängigen Purge/Reinstall-Richtungen benötigen echte Gegenproben.

## 6. Nachweis und verbleibende Implementierung

`tests/postgres-recipes-coordination-prototype.test.ts` baut eine eigene temporäre
Schema-/Rollenwelt auf einer expliziten Wegwerfdatenbank auf. Das Modell prüft:

- getrennte eingeschränkte Rollen-/RLS-Kontexte und fremde Haushalte;
- atomare Liste/Beleg-Rücknahme bei Fehler und identische Wiederholung;
- vorab geänderte Quellen statt veralteter Vorschau;
- serialisierte parallele Quelländerung;
- tatsächlichen PostgreSQL-Mutex-Wartezustand ohne gehaltene Core-Zeilensperre;
- administrativen Entzug während dieses Wartens ohne Deadlock;
- Abbruch zwischen Schritten und vor einem Schreibcommit;
- gefälschte, fremde oder abgelaufene Leases/Quellbelege;
- begrenzte Sperrwartezeit und unabhängigen Zugriff eines anderen Haushalts.

Das Modell ersetzt **nicht** die spätere Produktionsimplementierung von Core-
Koordination, `HouseholdContext`, HTTP/OIDC/Sitzungsprüfung, vollständiger
Beschaffungsfingerprints, Request-Abbruch während laufender SQL-Requests oder die
Migrationsüberführung. Diese Integrationsnachweise sind Abnahmekriterien in #88–#93.
Der Testcode wird nicht in die Anwendung importiert.

Verifikation für RM-01 am 08.11.2026 mit Node 24.22.2:

- `npm run check`: TypeScript und alle 803 regulären Tests in 69 Dateien bestanden.
- Gezielter Lauf des Protokollmodells: neun PostgreSQL-Fälle auf einer eigenen
  temporären PostgreSQL-16-Instanz bestanden; Schema, Rolle und Container entfernt.
- Relative Dokumentationspfade und `git diff --check` geprüft.
- Kein Runtime-/Bundling-Umbau, keine Anwendungsmigration, keine neue Modulfreigabe
  und kein Deployment in diesem Arbeitspaket. Die Produktionsbuild-/Browser-/
  Gesamtmigrationsnachweise für das neue Modul folgen mit dessen Implementierung.

## 7. Umsetzungsfolge

| Issue | Gegenstand |
| --- | --- |
| [#87](https://github.com/Snadretto/Monura_dev/issues/87) | Dieser Fach-/Integrationsvertrag und das isolierte Protokollmodell |
| [#88](https://github.com/Snadretto/Monura_dev/issues/88) | Modulgrundlage, Core/Admin/Installer und gesperrter Zwischen-Rollout |
| [#89](https://github.com/Snadretto/Monura_dev/issues/89) | Bestandserhaltende Eigentumsüberführung und unabhängiger Lebenszyklus |
| [#90](https://github.com/Snadretto/Monura_dev/issues/90) | Recipes-Domäne, APIs und Kompatibilitäts-Aliase |
| [#91](https://github.com/Snadretto/Monura_dev/issues/91) | Eigenständige Oberfläche mit Buch und Wochenplanung |
| [#92](https://github.com/Snadretto/Monura_dev/issues/92) | Produktionsintegrationen und vollständige Konkurrenzfälle |
| [#93](https://github.com/Snadretto/Monura_dev/issues/93) | Gesamtmatrix, PostgreSQL/Restore, Browser-/HTTP-/Installer-Abnahme |
| [#94](https://github.com/Snadretto/Monura_dev/issues/94) | Dokumentation, Folge-Issues und separate menschliche Freigabe |

Alle Arbeiten liegen auf `feat/recipes-module-extraction`. Ein Deployment ist ein
eigener Auftrag nach einem konsistenten, geprüften Implementierungsstand.
