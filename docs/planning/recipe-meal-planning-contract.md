# Fachvertrag: Rezeptbuch, Mahlzeiten und Einkaufsläufe

Stand: 2026-10-14. Verbindlicher Implementierungsvertrag für
[RP-01 / #70](https://github.com/Snadretto/Monura_dev/issues/70) im
[Epic #68](https://github.com/Snadretto/Monura_dev/issues/68).
Die folgenden Regeln präzisieren den akzeptierten MVP-Plan. Sie beschreiben den
Zielzustand für #71–#78. Die Mengenbasis (#71) und
[Rezept-/Zutaten-APIs samt Planning v3 (#72)](../planning-recipes.md) sind implementiert;
Die [Rezept-UI (#73)](../planning-recipe-editor.md) und
[Wochenplanung mit Mahlzeitensnapshots und Laufgrundlage (#74)](../planning-meals.md)
sind ebenfalls implementiert. [Beständige Pantry-Zuordnung und autorisierte
Bestandssnapshots (#75)](../planning-pantry-stock.md) sind angeschlossen.
Die [reine Gesamtbedarfs- und Bestandszuteilung (#76)](../planning-demand.md) ist implementiert;
[gespeicherte Einkaufsvorschauen und bestätigte Listensynchronisierung (#77)](../planning-procurement.md)
sind ebenfalls implementiert. Die [50 Schweizer Starterrezepte (#82)](../planning-swiss-starter-recipes.md)
ergänzen die bewusste Katalogübernahme. Der Benutzer hat am 25.10.2026 die von ihm
geprüften Funktionen für einen Pull Request freigegeben. Integrierte Nachweise,
Bestandsupgrade und verbleibende Geräte-/Produktionsprüfungen stehen im
[Abnahmeprotokoll #78](../planning-acceptance.md). Änderungen an diesen Entscheidungen
müssen vor davon abhängigen Implementierungen hier dokumentiert werden.

## 1. Ownership und Unabhängigkeit

Folgeausbau #79: Der [URL-Import](../planning-recipe-url-import.md) liest öffentliche
Recipe-JSON-LD-Daten in einen prüfbaren Entwurf. Auswahl, Zutatenidentitäten und
unklare Mengen/Portionen werden ausdrücklich bestätigt. Quelle und Attribution
verwenden bestehende Rezeptfelder; Vorschauen verändern keine Domänendaten.

Planning besitzt Zutatenidentitäten, Rezepte, Rezeptzeilen, Mahlzeiten mit Snapshots,
Einkaufsläufe, Vorschauen und die Herkunft generierter Einkaufspositionen. Pantry
besitzt Standardartikel, deren beständige Referenzkennungen, Zonen und Lagerpositionen.
Es gibt kein neues installierbares Modul und keine modulübergreifenden SQL-Joins,
Fremdschlüssel oder Löschkaskaden. Gemeinsame Mengenlogik liegt in reinem Code unter
`lib/`, ohne Service-, DB-, React- oder Netzabhängigkeit.

Planning-only bietet Rezeptbuch, Wochenplanung und bestehende manuelle Einkaufslisten.
Es startet keine Pantry-Anfragen. Bestandsabgleich und bestätigte automatische
Listenübernahme benötigen beide wirksamen Modulfreigaben. Pantry-Ausfälle bleiben
auf diesen Bereich begrenzt; Entwürfe, Rezeptbuch und Wochenplan bleiben bedienbar.
Ein fehlgeschlagener Bestandsabruf bedeutet niemals einen Bestand von null.

Alle neuen Tabellen haben `household_id UUID NOT NULL`, eine Core-Haushaltsreferenz,
erzwungene RLS mit der bestehenden restriktiven Modul-/Haushaltspolicy und einen
Haushaltsindex. Lebende Beziehungen innerhalb eines Moduls verwenden zusammengesetzte
Referenzen mit `household_id`. Instanzadministration verleiht keine Domänenrechte.
Neue IDs in Planning sind serverseitig erzeugte UUIDs; Revisionen sind positive,
monoton steigende Ganzzahlen. Zeitstempel ersetzen keine Revisionen.

## 2. Zutatenidentität und Pantry-Zuordnung

Eine Planning-Zutat hat eine unveränderliche ID, einen Namen und eine bevorzugte
berechenbare Einheit. Namen sind innerhalb eines Haushalts nach Trimmen ohne
Beachtung der Gross-/Kleinschreibung eindeutig. Das verhindert versehentliche
Duplikate beim Anlegen, begründet aber keine Zuordnung zu Pantry. Tomaten und
Dosentomaten sind eigenständige Zutaten. Rezeptzeilen wählen ausdrücklich eine ID;
gleiche Zeichenketten werden nicht automatisch zusammengeführt.

Eine Zutat darf genau einen Pantry-Standardartikel referenzieren. Die optionale
Referenz besteht aus dessen numerischer `id` und einer neuen unveränderlichen UUID
`reference_id`; im Pantry-DTO kommt additiv `referenceId` hinzu. Die Pantry-Migration
erzeugt für jeden bisherigen Artikel eine eigene Kennung. Neue Artikel erhalten eine
neue Kennung, auch nach Löschen, Purge oder Wiederverwendung einer numerischen ID.
Umbenennen und kompatible Einheitenwechsel ändern diese Kennung nicht. Ein Backup
und dessen Wiederherstellung erhalten sie zusammen mit den Artikeldaten.

Planning speichert diese beiden Werte ohne Pantry-FK. Beim Setzen und bei jedem
Abgleich muss der autorisierte Pantry-Aufruf im selben Haushalt genau dieses Paar
finden und eine kompatible Einheit bestätigen. Ein zufällig neu belegter Name oder
eine wiederverwendete Nummer repariert eine Referenz niemals automatisch. Pro
Haushalt darf eine Pantry-Referenz höchstens einer Planning-Zutat zugeordnet sein;
ein partieller Unique-Index über `(household_id, pantry_reference_id)` verhindert
doppelte Bestandsanrechnung durch zwei Zutaten. Mehrere Rezepte verwenden dieselbe
Planning-Zutat. Freie Lagerpositionen werden ohne Standardartikel nicht zugeordnet.

Die Zuordnung gilt aktuell für die Zutat, nicht eingefroren pro Rezept. Ihre Änderung
erhöht die Zutatenrevision und macht offene Vorschauen ungültig. Rezept- und
Mahlzeitensnapshots bewahren Namen, Mengen und Einheiten; sie bewahren keine alte
Bestandszusage. Eine bevorzugte Einheit darf innerhalb ihrer Dimension geändert
werden. Ein Dimensionswechsel ist für bereits verwendete Zutaten gesperrt; dafür
ist eine neue Zutatenidentität nötig.

## 3. Mengen, Genauigkeit und Grenzen

| Dimension | Zulässige Einheiten | Exakte Rechenbasis |
| --- | --- | --- |
| Masse | `g`, `kg` | `g`; 1 kg = 1000 g |
| Volumen | `ml`, `l` | `ml`; 1 l = 1000 ml |
| Anzahl | `pcs` | `pcs` |

Berechenbare Einheitencodes werden getrimmt und kleingeschrieben. Keine Umrechnung
zwischen Dimensionen, kein Ableiten von Dichte oder Packungsinhalt und kein Parsen
von Einkaufs-Freitext. `pack`, `bag`, `can`, `bottle`, `jar`, `box`, `carton` und
beliebige bisherige Pantry-Einheiten bleiben erhalten, sind aber keine berechenbaren
Rezepteinheiten. Unbekannte Einheiten führen zu einem sichtbaren Prüfzustand.

Neue Mengenfelder verwenden Dezimalstrings mit Punkt, höchstens drei Nachkommastellen
und ohne Exponenten, Tausendertrennzeichen, Vorzeichen oder Leerinhalt. Führende und
nachgestellte Nullen werden kanonisiert. Die Runtime darf intern einen streng
geprüften Zahlenwert adapterseitig in einen Dezimalstring überführen; die neuen APIs
nehmen für Mengen ausschliesslich Strings an. Bestehende Pantry-Zahlen-DTOs bleiben
unverändert. `null` ist unbekannt, niemals null Bestand oder eine gültige Portionenzahl.

| Wert | Grenze |
| --- | --- |
| Berechenbare Rezeptmenge je Zeile in deren Eingabeeinheit | 0.001 bis 1,000,000 einschliesslich |
| Basis- und Zielportionen | 0.001 bis 1000 einschliesslich, höchstens drei Dezimalstellen |
| Berechenbarer Bestand | Nicht negativ, endlich, höchstens 1,000,000,000,000 Basiseinheiten |
| Aggregierter Bedarf je Zutat und Lauf | Höchstens 1,000,000,000,000 Basiseinheiten |
| Rezeptzeilen | 1 bis 200, einschliesslich Hinweiszeilen |
| Mahlzeiten in einem Lauf | Höchstens 1000 |
| Laufzeitraum | 1 bis 366 Kalendertage einschliesslich |

Ein Rezept enthält wenigstens eine Zeile, darf aber ausschliesslich Hinweise enthalten.
Eine Hinweiszeile hat `quantity = null`, `unit = null` und einen nicht leeren Hinweis,
etwa `to taste`. Jede andere Zeile braucht positive Menge, kompatible Einheit und
Zutaten-ID. Weder null noch ein Hinweis wird als Bedarf null behandelt.

Dezimale Eingaben werden als skalierte Ganzzahlen gelesen. Skalierung,
Einheitenumrechnung, Summierung und Bestandszuteilung rechnen mit exakten rationalen
Zahlen aus `bigint`-Zähler und positivem `bigint`-Nenner. Insbesondere wird bei
`Rezeptmenge × Zielportionen / Basisportionen` nicht pro Zeile oder Mahlzeit gerundet.
Vor Summenfreigabe wird die exakte Grenze geprüft. Überschreitungen sind
Validierungsfehler; es gibt weder Clamping noch abgeschnittene Bedarfe.

Die Vorschau liefert je Mengenwert die exakte gekürzte Darstellung
`{ numerator: "…", denominator: "…" }` in Basiseinheiten und einen auf drei Stellen
kaufmännisch gerundeten Anzeigestring. Ein positiver Wert unter 0.001 erscheint als
`<0.001`, niemals als null. Erst nach Aggregation und Bestandsabzug wird die
generierte Einkaufsmenge auf die nächste 0.001 Basiseinheit **aufgerundet**. Bei
`pcs` wird stattdessen auf die nächste ganze Stückzahl aufgerundet. Die Vorschau
zeigt exakte Fehlmenge, Einkaufsmenge und Rundungsaufschlag getrennt. Persistierte
generierte Einkaufsquantitäten verwenden `NUMERIC(16,3)` und die kanonische
Basiseinheit; Brüche im Prüfnachweis bleiben Strings, da JSON kein `bigint` kennt.

### Sichere Pantry-Einheitenwechsel (#71)

Die bisherige Pantry-Präzision von drei Dezimalstellen bleibt erhalten. Beim Wechsel
zwischen kompatiblen Einheiten werden Menge **und Mindestmenge** umgerechnet. Ein
Standardartikelwechsel konvertiert sämtliche verknüpften Lagerpositionen in derselben
Pantry-Transaktion; Name, Kategorie, Einheit und Zahlen werden zusammen übernommen.
Artikel-, Katalog- und Mengenmutationen brauchen eine einheitliche Sperrreihenfolge,
damit paralleles Anlegen, Zuordnen oder Anpassen keine alte Einheit einführt.

Kann auch nur eine Zielmenge nicht verlustfrei mit drei Dezimalstellen oder innerhalb
der Grenze gespeichert werden, scheitert die gesamte Änderung. Beispiel:
`0.001 g → kg` wäre `0.000001 kg` und wird zurückgewiesen. Es wird kein Rest verworfen.
`1 kg / Minimum 0.25 kg → g` ergibt dagegen `1000 g / Minimum 250 g`.

Unveränderte Legacy-Einheiten bleiben bearbeitbar. Änderungen zwischen inkompatiblen
oder unbekannten Einheiten, auch `pack → g`, werden ohne bestätigte Ersatzmengen
abgewiesen. Der MVP bietet dafür noch keinen Massenumstellungs-Endpunkt. Das gilt
auch beim Zuordnen eines bisherigen freien Artikels zu einem Standardartikel.
Explizit gemeinsam übergebene Zielmenge und Zielmindestmenge eines einzelnen Artikels
können als bewusste Neueingabe in der neuen Einheit validiert werden; sie dürfen nicht
als automatisch konvertierte Werte bezeichnet werden. #71 konkretisiert dies über
das additive boolean Requestfeld `confirm_unit_change` zusammen mit beiden Mengen.
Ohne Bestätigung sind explizite Zielwerte nur zulässig, wenn sie exakt der Umrechnung
des gespeicherten Standes entsprechen; ein Einheitenwechsel ohne Mengenfelder wird
automatisch umgerechnet. Siehe [Implementierungsnachweis](../pantry-quantity-conversion.md).
Historische Daten ausserhalb
der Rechengrenzen bleiben gespeichert und lesbar, werden im Abgleich aber als
`invalid_stock_quantity` ausgewiesen. Es gibt keine rückwirkende Datenbereinigung.

## 4. Rezepte und lokale Mahlzeiten

Ein Rezept enthält Titel, positive Basisportionen, geordnete Zutatenzeilen,
Zubereitung, optionalen Quellenlink, Archivierungsflag und Revision. Quellenlinks
sind höchstens 2048 Zeichen lange HTTP(S)-URLs ohne Benutzerinformationen. Sie
werden als Link gespeichert; der MVP ruft sie nicht ab. Titel/Zutatennamen haben
1–120, Zubereitung höchstens 20,000, Zeilenhinweise höchstens 1000 Zeichen.
Unbekannte Payload-Felder werden zurückgewiesen; Updates erfordern `expected_revision`.

Die Wochenansicht beginnt Montag und endet Sonntag. `scheduled_on`, `start_on` und
`end_on` sind streng validierte lokale Gregorianische Daten `YYYY-MM-DD` zwischen
1900-01-01 und 9999-12-31. Tagesarithmetik erfolgt auf Kalenderdaten; kein Umweg über
UTC-Mitternacht und keine 24-Stunden-Addition über Sommerzeitgrenzen. Mehrere
Mahlzeiten pro Tag sind zulässig; Reihenfolge ist Datum, Erstellungszeit und ID.

Einplanen kopiert die aktuelle Rezeptrevision mit Titel, Zubereitung, Basisportionen
und sämtlichen Zutatenzeilen in einen unveränderlichen Rezept-Snapshot der Mahlzeit.
Zielportionen und Datum sind separat änderbar. `refresh-recipe` ersetzt den Snapshot
nur nach ausdrücklicher Bestätigung und erfolgreicher Revisionsprüfung. Rezeptänderung
oder Archivierung verändert bestehende Mahlzeiten nicht. Archivierte Rezepte bleiben
lesbar, können wiederhergestellt werden und sind nicht neu einplanbar. Im MVP wird
archiviert statt hart gelöscht. Zutatenlöschung ist bei lebenden Rezept- oder
Mahlzeitenreferenzen gesperrt. Das Entfernen einer Mahlzeit löscht nur deren eigene
Snapshotzeilen; bestätigte historische Einkaufsnachweise behalten ihre Kopie.

## 5. Ein aktiver Einkaufslauf und Bestandszuteilung

Pro Haushalt existiert höchstens ein Lauf mit `status = active`; ein partieller
Unique-Index erzwingt dies auch bei parallelem Anlegen. Ein Lauf hat einen inklusiven
Zeitraum, genau eine Ziel-Einkaufsliste und eine Revision. Er umfasst alle Mahlzeiten
in diesem Zeitraum. Wochenwechsel in der UI ändern weder Lauf noch Bestandsbudget.
Eine weitere Woche wird ausdrücklich demselben Zeitraum hinzugefügt. Ein zweiter
unabhängiger aktiver Lauf ist nicht möglich.

Mahlzeitenänderungen innerhalb des bisherigen oder neuen Laufzeitraums,
Snapshotaktualisierung, Zuordnungsänderung, Laufänderung und Änderungen an dessen
generierten Positionen erhöhen die Laufrevision unter derselben Laufsperre.
Rezeptänderungen ohne Snapshotaktualisierung verändern den Bedarf nicht.
Externe Pantry-Änderungen werden spätestens beim erneuten Abruf über den
Bestandsfingerabdruck erkannt. Die UI kennzeichnet eine Vorschau nach lokalen
Änderungen sofort als veraltet; ein alter Bestätigungsbutton bleibt nicht aktiv.

Für jede Zutatenidentität werden kompatible Rezeptmengen in Basiseinheiten summiert.
Pantry liefert die einzelnen Lagerpositionen des bestätigten Standardartikels über
alle Zonen. Mengen werden nicht wegen Mindestbestand erhöht oder zurückgehalten;
Nachfüllhinweise bleiben der getrennte bestehende Pantry-Ablauf.

Bestand wird deterministisch den Mahlzeiten in Datumsreihenfolge zugeteilt. Unter
geeigneten Lagerpositionen werden solche mit dem frühesten MHD zuerst verwendet,
danach solche ohne MHD, bei Gleichstand nach Position-ID. Jede Position hat ein
einziges verbleibendes Mengenbudget für den gesamten Lauf. Ein MHD vor dem jeweiligen
Kochdatum ist `expiry_review`: Dieser Anteil ist ohne ausdrückliche Bestätigung
für genau diese Position und die betroffenen Kochdaten nicht anrechenbar. Das MHD
am Kochdatum ist zulässig; fehlendes MHD ist grundsätzlich anrechenbar. Die Anzeige
macht keine Aussage zur tatsächlichen Geniessbarkeit.

Bestätigungen von MHD-Fällen sind an den vollständigen Positionsfingerabdruck
(Standardreferenz, ID, Menge, Einheit, MHD) und die Kochdaten gebunden. Jede Änderung
dieser Daten erfordert eine neue Prüfung. Ohne Bestätigung wird der betreffende
Bestand ausgeschlossen und der dadurch grössere Einkauf ausdrücklich angezeigt.
Eine Mahlzeit oder Vorschau verändert niemals physische Pantry-Mengen.

`Fehlmenge = max(0, Gesamtbedarf − tatsächlich zugeteilter Bestand)`.
Die Vorschau unterscheidet gelesenen, geeigneten und tatsächlich angerechneten Bestand.
Nicht verwendeter Überschuss bleibt sichtbar; mehrere Zonen und Wochen erzeugen
keine zusätzliche Bestandszusage.

## 6. Prüfzustände und Einkaufspositionen

| Zustand | Verhalten |
| --- | --- |
| `unmapped` | Keine bestätigte Zuordnung; voller berechenbarer Bedarf bleibt Fehlmenge. |
| `missing_reference` | Referenz fehlt oder Kennung weicht ab; keine automatische Reparatur oder Anrechnung. |
| `incompatible_unit` | Pantry-Einheit ist nicht umrechenbar; diese Menge zählt nicht als verfügbar. |
| `unquantified` | Hinweiszeile ohne Menge; sichtbarer manueller Prüfpunkt mit Mahlzeitenherkunft. |
| `invalid_stock_quantity` | Historische Menge ausserhalb des Rechenvertrags; keine Anrechnung. |
| `expiry_review` | Ohne passende Bestätigung ausgeschlossener Bestand; Ausschluss und Mehrbedarf sichtbar. |
| `checked_purchase_review` | Bereits abgehakte Mengen brauchen eine ausdrückliche Klärung, siehe unten. |
| `stock_unavailable` | Kein autorisierter Snapshot erhältlich; keine automatische Listenbestätigung. |

Für jeden nicht blockierenden Prüfpunkt ist eine an die konkrete Vorschau gebundene
Kenntnisnahme erforderlich. Unzugeordneter berechenbarer Bedarf kann damit bewusst
in voller Höhe eingekauft werden. Hinweise erzeugen keine fiktive Menge; sie bleiben
als manuell zu erledigende Hinweise im Ergebnis und Prüfnachweis stehen. Ein
Sammel-OK ersetzt keine ausdrücklich angebotene MHD- oder Kaufentscheidung.

Manuelle Einkaufspositionen behalten Freitext-`amount`, Einheit, Metadaten und
Abhakverhalten. Ihre Namen werden weder zum Zusammenführen noch zum Abziehen von
Bedarf benutzt. Automatische Positionen haben zusätzlich `source = recipe_run`,
Lauf-ID, Zutaten-ID, strukturierte Einkaufsmenge, Basiseinheit und Mahlzeitenherkunft.
Manuelle Positionen erhalten `source = manual` und keine Mengen-/Laufreferenz.

Je `(household_id, run_id, ingredient_id)` gibt es höchstens eine offene generierte
Position; abgeschlossene Kaufgenerationen bleiben daneben erhalten. Bei erneuter
Bestätigung werden nur offene generierte Mengen und Herkunft aktualisiert bzw. bei
Fehlmenge null entfernt. Manuelle Positionen und benutzerbearbeitete Namen, Details
und Notizen bleiben unverändert. Neue generierte Positionen übernehmen zunächst den
Zutatennamen. Strukturierte Menge und Einheit können bei aktiven generierten
Positionen nur über eine bestätigte Neuberechnung geändert werden. Direkte Mengen-,
Einheiten- oder Löschversuche an solchen Positionen liefern 409 mit einem Hinweis
auf den Einkaufslauf. Manuelle CRUD-URLs und deren Verhalten bleiben unverändert.

### Abgehakte Mengen und Neuberechnung

Abhaken ist ausschliesslich eine Kaufmarkierung. Es bucht keinen Vorrat. Beim Abhaken
wird die aktuelle strukturierte Menge als Kaufgeneration eingefroren. Diese Menge,
ihre Herkunft und Notizen werden durch Neuberechnung nicht überschrieben oder
gelöscht. Ein unveränderter erfolgreicher Bestätigungsrequest bleibt wiederholbar,
auch wenn die Liste danach bearbeitet wurde; sein gespeicherter Beleg wird erneut
geliefert, ohne alte Listenstände zurückzuschreiben.

Eine **neue** Vorschau mit abgehakten generierten Mengen erfordert je Kaufgeneration:

| Bewusste Entscheidung | Berechnung und Wirkung |
| --- | --- |
| `recorded_in_pantry` | Nutzer bestätigt die separat in Pantry gepflegte Buchung; frisch gelesener Bestand wird normal angerechnet. Die Kaufmenge wird nicht zusätzlich abgezogen. |
| `purchased_not_stocked` | Nutzer bestätigt noch nicht eingelagerte Menge; sie wird getrennt als bereits gekaufter Anteil `P` ausgewiesen. Offener Einkauf ist `max(0, Fehlmenge − P)`, niemals ein erhöhter Pantry-Bestand. |

Die zweite Entscheidung bestätigt die tatsächlich weiter verfügbare Kaufmenge
(zwischen null und der eingefrorenen Menge); eine mögliche Mehrmenge
`max(0, P − Fehlmenge)` muss sichtbar bestätigt werden. Entscheidungen gelten nur
für die geprüfte Kombination aus Bedarf, Bestand und Kaufgenerationen. Ändert sich
diese Kombination, ist erneut zu klären. So führt eine spätere manuelle Einlagerung
nicht unbemerkt zu doppeltem Abzug. Der Nachweis hält die Entscheidung fest, ohne
eine nicht vorhandene atomare Lagerbuchung zu behaupten.

Abhaken/Zurücksetzen sperrt den Lauf vor der Position und erhöht die Laufrevision.
Zurücksetzen verwirft die zugehörige Kaufentscheidung. Würden dadurch mehrere offene
Positionen derselben Zutat entstehen, wird 409 geliefert; die UI verlangt zuerst die
bewusste Klärung der vorhandenen offenen Position. Es gibt kein stilles Zusammenführen.
Als vollständiger Ausweg ist der ausdrückliche Laufabbruch mit Entfernung der offenen
generierten Positionen verfügbar. Danach kann die Kaufmarkierung zurückgesetzt und
ein neuer Lauf erstellt werden; die bisherigen Bestätigungsbelege bleiben erhalten.

## 7. Snapshotgrenze, Bestätigung und Konkurrenz

Eine Integration wird ausserhalb der Modulservices orchestriert. Jeder Schritt
verwendet einen eigenen, vollständig beendeten `withHouseholdApiTransaction`-Aufruf.
Alle Schritte vergleichen Haushalt, Identität und Revision mit der ersten
serverseitig authentifizierten Aufnahme. Der ursprüngliche `X-Monura-Context` bleibt
unverändert; Haushaltswechsel oder entzogene Rechte beenden den Ablauf. Kein
`HouseholdContext` wird gespeichert, serialisiert, zwischen Modulen ausgetauscht oder
nach Ende seiner Transaktion weiterverwendet. Backends werden erst im jeweiligen
autorisierten Callback geladen; Integration öffnet keine globale Modul-Datenbank.

Vorschau:

1. Planning liest Laufrevision, Mahlzeitensnapshots, Zuordnungen und Kaufgenerationen.
2. Pantry liest in einer eigenen Transaktion die benötigten Standardartikel und
   Lagerpositionen. Ein konsistenter Snapshot stammt aus einer zusammenhängenden
   Abfrage; mehrere SQL-Anweisungen benötigen ausdrücklich Snapshot-Konsistenz.
3. Planning sperrt den Lauf, prüft unveränderte Eingaben und speichert die exakt
   berechnete Vorschau mit Fingerabdrücken und serverseitiger Erstellungszeit.

Eine Vorschau erhält eine zufällige UUID, Laufrevision, Vertragsversion 1, Ablaufzeit
(15 Minuten), Kontextrevision und serverseitige Herkunft. Der Bedarfsfingerabdruck
umfasst sortierte vollständige Mahlzeitensnapshots, Portionen, Zeitraum, Zuordnungen,
Zielliste und Kaufgenerationen. Der Bestandsfingerabdruck umfasst die vollständigen
relevanten Referenzpaare und Lagerpositionen mit Mengen, Einheiten und MHD; fehlende
Referenzen gehören ebenfalls dazu. SHA-256 wird über eine kanonische serialisierte
Darstellung gebildet. Zeitstempel des Abrufs gehören nicht in den Vergleich, damit
identische Daten identische Fingerabdrücke ergeben. Browserdaten sind kein Snapshot.

Bestätigen wiederholt Planning-Aufnahme und Pantry-Abruf. In der abschliessenden
Planning-Transaktion wird der Lauf mit `FOR UPDATE` gesperrt, werden beide
Fingerabdrücke, Revision, Ablaufzeit und Prüfentscheidungen gegen die gespeicherte
Vorschau geprüft und wird erneut gerechnet. Abweichungen ergeben 409 ohne
Listenmutation; die UI lädt eine neue Vorschau, die bewusst bestätigt werden muss.
Es erfolgt kein automatischer Retry mit still geänderten Mengen.

Die Listenänderung, neue Laufrevision und der unveränderliche Bestätigungsbeleg
committen gemeinsam. Identische Wiederholungen derselben `preview_id` und desselben
Entscheidungspayloads liefern den gespeicherten Beleg; andere Payloads unter derselben
ID liefern 409. Dieser autorisierte Beleg-Replay wird vor Ablaufzeit- und
Laufrevisionsprüfung erkannt; er darf auch nach Ablauf oder Laufabschluss keinen
zweiten Schreiberfolg auslösen. Parallele Bestätigungen serialisieren auf der Laufsperre und treffen
zusätzlich die Unique-Indizes. Auch Mengenmutationen an generierten Positionen,
betroffenen Mahlzeiten und Zuordnungen verwenden dieselbe Sperre vor ihren
Zeilensperren. SQL-Fehler hinterlassen weder halbe Listen noch halbe Belege.

Pantry kann nach dessen Lese-Commit bereits wieder geändert werden. Die Bestätigung
ist deshalb ausdrücklich **keine modulübergreifende atomare Reservierung**. Der Beleg
zeigt Zeitpunkt und Fingerabdruck des verwendeten Bestands. Jede weitere Berechnung
liest neu; echte Lager-/Verbrauchsbuchungen gehören zu #81. Ein fehlgeschlagener
Pantry-Schritt erzeugt keinen Planning-Schreiberfolg. Ein Client-Abbruch nach Commit
wird durch Wiederholen derselben Bestätigung aufgefangen.

## 8. Persistenzvertrag für die folgenden Issues

| Tabelle / Änderung | Inhalt und lebende Referenzen |
| --- | --- |
| Pantry: `pantry_standard_items.reference_id` | Nicht leere unveränderliche UUID, Unique-Index; keine Planning-Referenz. |
| Planning: `planning_ingredients` | ID, Name, bevorzugte Einheit, Revision, optionales Pantry-ID/UUID-Paar; beide Referenzwerte zusammen gesetzt oder null. |
| `planning_recipes` | ID, Titel, Basisportionen, Zubereitung, Quellenlink, Archivierung, Revision, Zeitstempel. |
| `planning_starter_recipe_imports` (#82, v6) | Stabile Vorlagen-ID und übernommene Version je Haushalt, zusammengesetzte Referenz auf die editierbare Rezeptkopie; Archivierung oder Umbenennung entfernt die Herkunft nicht. |
| `planning_starter_ingredient_links` (#82, v6) | Stabile Katalog-Zutatenidentität je Haushalt mit zusammengesetzter Referenz auf die bewusst erstellte oder zugeordnete Haushaltszutat; keine Pantry-Zuordnung. |
| `planning_recipe_ingredients` | ID, Rezept, Zutat, gespeicherter Zutatenname und Dimension, Sortierung, optionale Menge/Einheit, Hinweis; Rezeptlöschung kaskadiert nur eigene Zeilen, Zutatenlöschung/Dimensionswechsel sind RESTRICT. |
| `planning_meals` | ID, Rezeptreferenz (RESTRICT), Datum, Zielportionen, Rezeptrevision, Snapshot von Titel/Basisportionen/Zubereitung/Quelle, eigene Revision. |
| `planning_meal_ingredients` | Geordnete unveränderliche Snapshotzeilen mit Zutatenreferenz (RESTRICT), Name, Menge/Einheit, Hinweis; Mahlzeitenlöschung kaskadiert. |
| `planning_procurement_runs` | ID, Zeitraum, optionale Ziellistenreferenz, Status `active/closed/cancelled`, Revision, Zeitstempel; aktive Läufe brauchen eine Liste. |
| `planning_procurement_previews` | ID, Laufreferenz, Eingaben-/Bestandskopie, Fingerabdrücke, Kontextrevision, Ablaufzeit, Prüfpunkte; nach Bestätigung zusätzlich Entscheidungspayload und unveränderlicher Ergebnisbeleg. |
| Additiv auf `shopping_list_items` | `source`, `run_id`, `ingredient_id`, `structured_quantity`; bestehende `amount`/`unit` bleiben Anzeige und Kompatibilitätsfelder. Referenzen auf Lauf/Zutat RESTRICT. |

Neue Mengen-/Portionsspalten sind `NUMERIC` mit drei Dezimalstellen und expliziten
Check-Grenzen. Datenbank-Checks sichern Mengenpaar, Referenzpaar, Herkunftspaar und
Statusbedingungen zusätzlich zur API-Validierung. Ein Unique-Index über
`(household_id, recipe_id, sort_order)` bzw. Mahlzeit/Sortierung erhält die Reihenfolge.
Alle lebenden Tabellenreferenzen in dieser Tabelle sind haushaltszusammengesetzt.
Historische IDs in JSON-Nachweisen sind dokumentierte Herkunftswerte, keine lebenden
FKs; deshalb überleben Belege das spätere Entfernen einer Mahlzeit.

Migrationen werden pro Owner angehängt. Historische Namen, SQL, Payloads und Checksummen
bleiben unverändert. Vor Aktivierung einer neuen Tabelle müssen Schema-Verifikation,
`*_OWNED_TABLES` in Purge-Reihenfolge, eingeschränkte Rollengrants/Sequenzen,
Backup-/Restore-/Upgrade-Inventar und alle RLS-/Ownership-Checks aktualisiert sein.
Bestehende Einkaufspositionen werden ausschliesslich als `manual` ergänzt; ihr
Freitext, Abhakzustand und ihre IDs bleiben erhalten. Keine bisherige Menge wird aus
Freitext abgeleitet. Schema-/Grant-Drift muss weiterhin vor Domänenzugriff scheitern.

Die Planning-Purge-Reihenfolge lautet: `planning_starter_recipe_imports`, `planning_starter_ingredient_links`,
`shopping_list_items`, `planning_procurement_previews`, `planning_procurement_runs`,
`planning_meal_ingredients`, `planning_meals`, `planning_recipe_ingredients`,
`planning_recipes`, `planning_ingredients`, `shopping_lists`. Dadurch werden Kinder
vor Eltern entfernt; es gibt keinen Verweis auf Pantry als Voraussetzung.

## 9. API-Vertrag

Neue DTOs verwenden camelCase, Requestfelder snake_case entsprechend den bestehenden
Domänenrouten. IDs, Mengenstrings, Revisionen und unbekannte Felder werden streng
validiert; fremde IDs verhalten sich wie fehlende IDs. Servergewählte Haushalts-ID,
Bestandsmengen, Fingerabdrücke und generierte Herkunft sind keine editierbaren Inputs.
Alle Antworten und Fehler bleiben `private, no-store` mit `Vary: Cookie`.

| Planning-Route | Methoden und Vertrag |
| --- | --- |
| `/api/planning/ingredients` | GET `{ ingredients }`; POST `{ name, unit }` → 201 `{ ingredient }`. |
| `/api/planning/ingredients/[id]` | GET `{ ingredient }`; PATCH `{ expected_revision, name?, unit? }` → `{ ingredient }`; DELETE `{ expected_revision }` nur ohne lebende Referenzen → `{ deleted: true }`. |
| `/api/planning/recipes` | GET `?search=&archived=false` → `{ recipes }`; POST Rezeptpayload → 201 `{ recipe }`. |
| `/api/planning/recipes/[id]` | GET `{ recipe }`; PATCH `{ expected_revision, … }` ersetzt übergebene Zutatenzeilen vollständig und atomar; `archived` archiviert/restauriert. |
| `/api/planning/meals` | GET `?from=YYYY-MM-DD&to=YYYY-MM-DD` → `{ meals }`; POST `{ recipe_id, scheduled_on, target_servings }` → 201 `{ meal }`. |
| `/api/planning/meals/[id]` | PATCH `{ expected_revision, scheduled_on?, target_servings? }`; DELETE mit `{ expected_revision }` → `{ deleted: true }`. |
| `/api/planning/meals/[id]/refresh-recipe` | POST `{ expected_revision, expected_recipe_revision }` → `{ meal }` mit bewusst erneuertem Snapshot. |
| `/api/planning/procurement-runs` | GET `{ runs, activeRunId }`; POST `{ start_on, end_on, shopping_list_id }` → 201 `{ run }`, zweiter aktiver Lauf 409. |
| `/api/planning/procurement-runs/[id]` | PATCH `{ expected_revision, start_on?, end_on?, shopping_list_id? }`; Ziellistenwechsel nur ohne generierte Positionen. |
| `/api/planning/procurement-runs/[id]/close` | POST `{ expected_revision, inventory_reconciled: true }` → `{ run }`; offene generierte Positionen müssen zuvor geklärt sein. |
| `/api/planning/procurement-runs/[id]/cancel` | POST `{ expected_revision, remove_open_generated: true }` → `{ run }`; entfernt bewusst nur offene generierte Positionen, bewahrt Kaufgenerationen und manuelle Positionen. |

Rezeptpayload: `{ title, base_servings, instructions, source_url, ingredients }`;
`source_url` ist null oder URL. Zeilen sind geordnet als
`{ ingredient_id, quantity, unit, note }`, mit null-Mengenpaar bei Hinweisen.
GET-Suche ist ein case-insensitiver Teilstring im Titel und in Zutatennamen, kein
externer Abruf. Standardmässig werden archivierte Rezepte ausgeblendet.

Die folgenden Integrationsrouten sind Planning-owned und orchestrieren getrennte
Planning-/Pantry-Aufrufe. Beide Freigaben müssen wirksam sein; ihre Pfade geben
Planning keinen direkten Pantry-Servicezugriff mit einem Planning-Kontext:

| Integrationsroute | Methoden und Vertrag |
| --- | --- |
| `/api/planning/ingredients/[id]/pantry-link` | PUT `{ expected_revision, standard_item_id, reference_id }` prüft und setzt das Paar; DELETE `{ expected_revision }` entfernt es. |
| `/api/planning/procurement-runs/[id]/preview` | POST `{ expected_revision, expiry_decisions?, purchase_decisions? }` → `{ preview }`; Entscheidungen sind serverseitig erneut gegen reale Positionen zu prüfen. |
| `/api/planning/procurement-runs/[id]/confirm` | POST `{ preview_id, expected_revision, acknowledgements, expiry_decisions, purchase_decisions }` → `{ confirmation }`; keine vom Client berechneten Bedarfs-/Bestandswerte. |

Ausnahme: DELETE `pantry-link` entfernt ausschliesslich eine Planning-eigene Referenz
und benötigt nur Planning. Es sendet keine Pantry-Anfrage und ist auch bei gelöschtem
oder deaktiviertem Pantry möglich. PUT bleibt eine autorisierte Integration.

`expiry_decisions` ist ein Array von
`{ item_id, scheduled_on, expected_item_fingerprint, include }`; `include` ist boolean.
Die vorherige Vorschau liefert Positionsfingerabdrücke als Konflikttokens. Der Server
vergleicht jeden Token mit der frisch gelesenen Position und validiert Kochdatum,
Zuordnung und Haushalt, statt damit einen vom Browser behaupteten Bestand anzunehmen.
Pro Position/Kochdatum ist höchstens eine Entscheidung erlaubt. Fehlende Entscheidung
bedeutet Ausschluss; `include: false` bestätigt den sichtbaren Ausschluss ausdrücklich.

`purchase_decisions` ist ein Array von
`{ shopping_item_id, decision, quantity?, accept_surplus? }`.
`decision = recorded_in_pantry` erlaubt kein `quantity`; bei
`decision = purchased_not_stocked` ist `quantity` ein nicht negativer Dezimalstring
in der Basiseinheit der eingefrorenen Position, höchstens deren Kaufmenge.
`accept_surplus: true` ist erforderlich, wenn dieser Kaufanteil den aktuellen
Fehlbedarf übersteigt. Jede betroffene Kaufgeneration braucht genau eine Entscheidung;
fremde, doppelte oder nicht abgehakte Positions-IDs werden zurückgewiesen.

`acknowledgements` ist das Array der in der Vorschau ausgegebenen Prüfpunkt-IDs.
Bestätigen verlangt die vollständige, duplikatfreie Menge der erforderlichen IDs.
Fingerabdrücke sind ausschliesslich serverseitig verifizierte Konflikttokens, keine
vom Client änderbaren Mengen- oder Referenznachweise.

Die vollständigen Entscheidungen, einschliesslich bestätigter Kaufteilmengen, sind
Teil der gespeicherten Vorschau; Bestätigen darf sie nicht still ändern. Eine
Entscheidungsänderung erzeugt eine neue Vorschau. Vorschau enthält je Zutat Name/ID,
Basiseinheit, exakten Gesamtbedarf, gelesenen/angerechneten Bestand, Fehlmenge,
separaten Kaufanteil, gerundete Einkaufsmenge, Herkunft und Prüfpunkte. Ein Beleg
enthält zusätzlich Vorschau-ID, bestätigte Laufrevision, Bestandslesezeit und IDs
der erzeugten, geänderten und entfernten Positionen.

400 bedeutet ungültige Eingabe, 401 fehlende Anmeldung, 403 fehlgeschlagene
Origin-/CSRF-Prüfung, 404 fehlende/fremde Ressource oder nicht wirksames Modul,
409 veraltete Revision/Vorschau oder Konflikt. Ein operativ nicht erhältlicher
Pantry-Snapshot liefert 503 mit generischem Fehlertext; übrige unerwartete Fehler
bleiben generische 500. Fehlende Mitgliedschaft oder Modulfreigabe wird dabei nicht
in einen Betriebsfehler umetikettiert. Bestehende Shopping-URLs, Methoden und
manuelle DTO-Felder bleiben unverändert; Herkunftsfelder kommen additiv hinzu.

## 10. Abschluss, Deaktivierung und Purge

`closed` und `cancelled` sind endgültig; eine Wiederaufnahme erzeugt einen neuen Lauf.
Abschluss verlangt eine bewusste Bestätigung, dass Zu-/Abgänge separat in Pantry
gepflegt oder bewusst ohne Bestandsabgleich gehandhabt wurden. Er schreibt selbst
keinen Lagerbestand. Ein neuer aktiver Lauf liest den dann tatsächlich vorhandenen
Bestand; die UI erklärt, dass ungepflegter physischer Verbrauch nicht erkannt wird.
Alte Laufbelege werden nie als zusätzliche Bestandsreservierung verwendet.

Eine aktive Zielliste kann erst nach Abschluss oder Abbruch gelöscht werden (409).
Bei historischen Läufen darf ihre optionale Listen-ID im selben Planning-Vorgang
geleert und die Liste über den bestehenden Löschablauf entfernt werden. Nachweise
bewahren die historische Kopie. Ein Liste-löschen-Request sperrt zuerst den
zugehörigen Lauf, damit er nicht mit einer Bestätigung konkurriert.

Haushalts- oder Moduldeaktivierung erhält Daten, blockiert Zugriff und verwirft
Clientanfragen/angezeigte Vorschauen. Wiederaktivierung verlangt aktuellen
Sessionkontext und neue Vorschauen. Ohne Pantry bleiben gespeicherte Zuordnungen
inaktiv; Planning-Rezepte und Mahlzeiten bleiben bei wirksamem Planning nutzbar.
Pantry-Purge entfernt nur Pantry-Daten. Zurückbleibende Referenzpaare werden
`missing_reference`; neue numerische IDs verbinden sich wegen neuer UUIDs nicht.
Planning-Purge entfernt alle Planning-Tabellen einschliesslich Belege und Einkaufslisten,
aber keine Pantry-Mengen oder Core-Daten. Haushaltswechsel remountet die UI, bricht
Requests ab und verwirft alte Antworten; ungespeicherte Entwürfe nutzen den vorhandenen
bestätigten Verwerfungsablauf.

## 11. Verbindliche Rechen- und Zustandsbeispiele

Diese Beispiele werden in #71, #76 und #77 ausführbare Regressionen.

| Fall | Eingaben | Erwartetes Ergebnis |
| --- | --- | --- |
| Portionierung | 300 g Reis / Basis 2, Ziel 4 | Exakt 600 g Bedarf. |
| Geteilter Vorrat | Voriger Bedarf + 250 g Reis; 0.2 kg in Zone A, 300 g in B | 850 g Bedarf, 500 g einmal angerechnet, 350 g Einkauf. |
| Zwei Wochen | Reis am 19.10.2026: 600 g, am 27.10.2026: 250 g; ein Lauf 19.10.–01.11., 500 g Vorrat | Auch beim Wechsel der Wochenansicht 350 g; keine zweite 500-g-Zuteilung. |
| Brüche summieren | Drei Mahlzeiten mit je 1 g / Basis 3, Ziel 1; kein Vorrat | Exakt 1 g, nicht dreimal gerundete 0.333 g. |
| Einkaufsrundung | 1 g / Basis 3, Ziel 1; kein Vorrat | Fehlmenge 1/3 g, Anzeige 0.333 g, Einkauf 0.334 g; Aufschlag sichtbar. |
| Halbe Stück | 1 pcs / Basis 2, Ziel 1; kein Vorrat | Bedarf und Fehlmenge 0.5 pcs, Einkauf 1 pcs, Aufschlag 0.5 pcs. |
| Überschuss | 250 g Bedarf, 500 g geeigneter Vorrat | 250 g angerechnet, 250 g Rest, kein negativer oder neuer Einkauf. |
| Fehlende Zuordnung | 250 g Reis ohne Link und Salz `to taste` | Reis 250 g Fehlmenge mit `unmapped`; Salz `unquantified`, keine fiktive Menge. |
| Packung | 250 g Bedarf, zugeordneter Pantry-Artikel `1 pack` | Keine Umrechnung; 250 g Fehlmenge und `incompatible_unit`. |
| MHD über Wochen | 600 g am 19.10., 250 g am 27.10.; 700 g Vorrat mit MHD 20.10. | 600 g regulär zugeteilt, 100 g für 27.10. prüfbedürftig; ohne Bestätigung 250 g Einkauf, mit Bestätigung 150 g. |
| Noch nicht eingelagert | 850 g Bedarf, 500 g Vorrat, abgehakte 350 g | Ohne Kaufentscheidung keine neue Bestätigung; bei `purchased_not_stocked=350` null offener Einkauf, Pantry bleibt 500 g. |
| Separat eingelagert | Voriger Kauf wurde in Pantry gebucht, Snapshot nun 850 g; `recorded_in_pantry` | 850 g Bestand decken Bedarf; kein zusätzlicher Kaufabzug von 350 g. |
| Nachfrage sinkt | 600 g Bedarf, 500 g Vorrat, noch nicht eingelagerte 350 g | Neue Klärung; 100 g Fehlmenge, null offener Einkauf, 250 g bestätigungspflichtige Mehrmenge. |
| Wiederholung/Konkurrenz | Zwei identische Bestätigungen derselben Vorschau | Ein atomarer Listeneffekt und derselbe Beleg; anderer Payload oder konkurrierende neuere Vorschau 409. |
| Manuelle Position | Zusätzlich manuell `Rice`, amount `one bag`, eigene Notiz | Unverändert erhalten, weder geparst noch mit generiertem Reis zusammengeführt. |
| Rezeptänderung | Eingeplantes Rezept wird von 300 auf 400 g geändert/archiviert | Geplanter Snapshot bleibt 300 g bis bewusster Aktualisierung; Archivierung entfernt ihn nicht. |
| Purge/Wiederanlage | Pantry-ID 7/UUID A gelöscht, neuer Artikel ID 7/UUID B | Alter Planning-Link bleibt ungeklärt, Bestand B wird nicht angerechnet. |

## 12. Review und Prüfnachweis für RP-01

Der Vertrag wurde gegen die aktuellen `HouseholdContext`-/HTTP-Grenzen, die
Pantry-/Shopping-DTOs, Modulownership und die bestehenden API-/Schema-/Validierungs-
referenzen geprüft. Insbesondere erfordert die Snapshotintegration keine Änderung
der Core-Transaktionsgrenze. Alle vier Abnahmekriterien aus #70 sind oben abgedeckt:
Rechenbeispiele in Abschnitt 11, sichtbare Prüfzustände in 3/6, Positionsregeln in 6/7
und Ownership-/Lifecycle-Regeln in 1/2/8/10.

RP-01 verändert ausschliesslich Dokumentation; Laufzeit-, Build- und PostgreSQLtests
prüfen diesen Entwurf nicht und sind hierfür nicht erforderlich. Die folgenden
Implementierungsissues müssen ihre Mengenlogik, API/UI, Migrationen, RLS, Sperren,
Rollback und Idempotenz tatsächlich ausführen und nachweisen. Automatisierte
Verifikation und spätere menschliche Abnahme sind getrennt zu dokumentieren.

Lokaler Dokumentationscheck am 2026-10-14: zwölf exakte Rechenassertionen mit rationalen
Zahlen und 19 lokale Markdown-Verweise einschliesslich der neuen Anker bestanden;
Whitespace-Prüfung ohne Befund. Der Branch `feat/68-recipe-meal-planning` basiert auf
`main` (`7b59ad3`), ohne die ungemergten Änderungen aus #47 zu übernehmen. Das bereits
vorhandene lokale Planungsdokument wurde nicht verändert. Darauf folgt #71; dessen
aktueller Stand ist im [Implementierungsnachweis](../pantry-quantity-conversion.md)
beschrieben. #68 bleibt bis zur Implementierung und separaten Abnahme aller
nachfolgenden Teilissues offen.
