# Planung: Mandantenfähigkeit über Haushalte

Stand: 26.09.2026. Auf GitHub als Haupt-Issue und neun native Subissues veröffentlicht; noch nicht implementiert. Inhalte, offene Zustände und Eltern-/Kind-Verknüpfungen wurden nach Veröffentlichung geprüft.

Die Kennungen `TEN-01` bis `TEN-09` bleiben lokale Planungsreferenzen. Die veröffentlichten Issues verwenden die tatsächlichen GitHub-Nummern auch für ihre Abhängigkeiten.

## GitHub-Issues

Haupt-Issue: [#55 – Monura mandantenfähig machen](https://github.com/Snadretto/Monura_dev/issues/55).

| Planungsreferenz | GitHub-Issue |
| --- | --- |
| TEN-01 | [#56 – Core, Mitgliedschaften und Mandantengrenze](https://github.com/Snadretto/Monura_dev/issues/56) |
| TEN-02 | [#57 – Login und Sitzungskontext](https://github.com/Snadretto/Monura_dev/issues/57) |
| TEN-03 | [#58 – Admininterface, Modulauswahl und Benutzerzuweisungen](https://github.com/Snadretto/Monura_dev/issues/58) |
| TEN-04 | [#59 – Pantry und Planning](https://github.com/Snadretto/Monura_dev/issues/59) |
| TEN-05 | [#60 – Budget](https://github.com/Snadretto/Monura_dev/issues/60) |
| TEN-06 | [#61 – Vehicles, Dokumente und OCR](https://github.com/Snadretto/Monura_dev/issues/61) |
| TEN-07 | [#62 – Navigation und Haushaltswechsel](https://github.com/Snadretto/Monura_dev/issues/62) |
| TEN-08 | [#63 – Upgrade, Modul-Lifecycle und Betrieb](https://github.com/Snadretto/Monura_dev/issues/63) |
| TEN-09 | [#64 – Sicherheits- und End-to-End-Abnahme](https://github.com/Snadretto/Monura_dev/issues/64) |

## Gewünschtes Verhalten

- Ein **Haushalt** ist ein eigener Mandant innerhalb einer Monura-Installation.
- Ein Administrator kann Haushalte anlegen und ihnen Benutzer zuweisen. Ein Benutzer kann Mitglied mehrerer Haushalte sein.
- Beim Anlegen eines Haushalts wählt der Administrator individuell dessen Module aus. Auswählbar sind nur Module, die auf der Monura-Instanz installiert sind; die Installation allein weist ein Modul keinem Haushalt automatisch zu.
- Nach erfolgreicher Anmeldung wird bei genau einem zugewiesenen aktiven Haushalt direkt dieser geöffnet. Bei mehreren Haushalten muss der Benutzer auswählen, mit welchem er arbeiten möchte.
- Benutzer mit mehreren Haushalten können später über ein Dropdown in der Navigationsleiste wechseln. Der aktive Haushalt bleibt jederzeit erkennbar.
- Daten und Einstellungen der Module gehören zum jeweiligen Haushalt. Zwischen Haushalten gibt es weder gemeinsame Bestände noch gemeinsame Auswertungen oder implizite Freigaben.
- Bestehende erlaubte Modulzusammenarbeit, etwa Pantry/Planning, bleibt **innerhalb desselben Haushalts** möglich.
- Aus Benutzersicht entstehen abgeschlossene Arbeitsbereiche. Dafür sind nicht automatisch separate Docker-Stacks, Datenbanken oder Keycloak-Realms pro Haushalt erforderlich. Die Trennung ist zunächst eine Anwendungs- und Zugriffsgrenze, keine physische Trennung gegenüber dem Serverbetreiber.

## Bestätigte Modulauswahl pro Haushalt

Die individuelle Modulauswahl gehört bereits zur ersten Version und ersetzt den ursprünglichen Vorschlag, allen Haushalten dieselben Module bereitzustellen.

- **Instanz:** Ein Modul wird einmal auf der Monura-Instanz installiert und kann danach mehreren Haushalten unabhängig zugewiesen werden. Die Haushaltsanlage installiert keine Software nach.
- **Haushalt:** Gespeicherte Modulzuordnungen bestimmen, welche der installierten Module dieser Haushalt verwenden darf. Beispiel: A verwendet Pantry und Planning, B nur Budget und Vehicles.
- **Zugriff:** Navigation, Modulmanifest, direkte URLs/APIs, Exporte und Hintergrundarbeit beachten die Haushaltszuordnung. Allein die Installation auf derselben Instanz oder eine Berechtigung in einem anderen Haushalt genügt nicht.
- **Betrieb:** Eine zusätzliche installationsweite Deaktivierung bleibt eine übergeordnete Betriebssperre. Installationsbestand, Haushaltszuordnung und aktuelle Betriebsverfügbarkeit dürfen nicht verwechselt werden; global gesperrte Module werden nicht als nutzbar dargestellt oder durch Haushaltsauswahl stillschweigend global aktiviert.
- **Integrationen:** Eine Modulverknüpfung wie Pantry/Planning ist nur verfügbar, wenn alle benötigten Module im selben Haushalt zugewiesen und auf der Instanz betriebsbereit sind.
- **Neue Module:** Nach einer späteren Installation erscheint das Modul zur Auswahl, wird aber nicht automatisch allen bestehenden Haushalten zugewiesen.

## Vorschläge zur Freigabe

Diese Punkte sind Vorschläge, keine bereits bestätigten Anforderungen:

1. **Administration:** Eine installationsweite Rolle `instance_admin` verwaltet Haushalte und Mitgliedschaften. Normale Mitglieder haben innerhalb ihres Haushalts die bisherigen Modulrechte. Haushaltsadministratoren, Leserechte und weitere Rollen sind zunächst nicht erforderlich. Der Admin erhält nicht allein durch seine Rolle automatisch Zugriff auf alle fachlichen Haushaltsdaten; ein expliziter Beitritt wird protokolliert.
2. **Benutzerverwaltung:** Konten, Passwörter und MFA bleiben in Keycloak. Monura erlaubt einem berechtigten Admin, vorhandene Keycloak-Benutzer zu suchen und Haushalten zuzuweisen, auch vor deren erstem Monura-Login. Keine zweite Passwortverwaltung. Die technische Benutzerauflösung erhält nur die notwendigen Verzeichnisrechte.
3. **Spätere Modulverwaltung:** Zusätzlich zur bestätigten Auswahl beim Anlegen soll der Admin Module später pro Haushalt zuweisen oder deaktivieren können. Eine Deaktivierung entzieht den Zugriff, löscht aber keine Daten und verändert keine anderen Haushalte. Noch festzulegen ist, ob ein Haushalt bereits bei der Anlage ganz ohne Modul angelegt werden darf; ein später vorübergehend nicht nutzbarer Modulsatz muss jedenfalls einen verständlichen Leerzustand erhalten.
4. **Bestandsdaten und Zugang:** Bestehende Daten bleiben zusammen in einem ersten Haushalt. Der Administrator bestätigt, welche bisherigen Benutzer Zugriff erhalten; neue oder lediglich im Realm vorhandene Benutzer werden nicht automatisch aufgenommen. Benutzer ohne Haushalt sehen einen Hinweis und können sich abmelden, aber keine Module öffnen. Der Instanzadministrator erreicht trotzdem die Verwaltung.
5. **Wechsel und mehrere Tabs:** Der aktive Haushalt gilt pro Monura-Browsersitzung. Ein Wechsel wird in anderen Tabs erkannt; veraltete Formulare dürfen dort nicht mehr speichern. Entwürfe werden nicht in den Zielhaushalt übertragen. Beim neuen Login wird bei mehreren Haushalten immer gefragt, nicht stillschweigend die letzte Auswahl übernommen.
6. **Haushalts-Lifecycle:** Anlegen, Umbenennen und Deaktivieren/Reaktivieren sind vorgesehen. Endgültiges Löschen ganzer Haushalte, Zusammenführen, Verschieben von Daten zwischen Haushalten und selektiver Haushalts-Restore sind nicht Teil dieses ersten Ausbaus.

## Ausgangslage im Repository

- Die aktive Anwendung ist die Root-Anwendung mit Next.js, TypeScript und PostgreSQL. Bestehende Module: Pantry, Planning, Budget und Vehicles.
- `lib/server/auth.ts` hält Sitzungen aktuell im Prozessspeicher. `UserProfile` enthält Namen/E-Mail, aber noch keine stabile Identitätsreferenz für Mitgliedschaften.
- `lib/server/module-guard.ts` prüft Anmeldung und installationsweite Modulaktivierung, nicht Haushaltszugehörigkeit.
- `MONURA_ENABLED_MODULES` steuert derzeit die installationsweite Freigabe. Ein eigener Haushalts-Modulsatz fehlt; für die Auswahl ist der tatsächliche Installationsbestand vom allgemeinen Katalog und von temporären Betriebssperren abzugrenzen.
- Modultabellen, Dienste und verschiedene Eindeutigkeitsregeln sind bislang installationsweit. Budget-Einstellungen, wiederkehrende Buchungen, Exporte und Initialisierung müssen ebenfalls abgegrenzt werden.
- Fahrzeugdokumente liegen im modulbezogenen Upload-Verzeichnis; zufällige Dateinamen ersetzen keine Haushaltsberechtigung beim Download.
- Modul-Migrationen, aktivierte/deaktivierte Module, Backup/Restore und Purge haben bereits verbindliche Sicherheitsregeln, die erhalten und um den Haushaltsbezug ergänzt werden müssen.

Relevante Einstiegspunkte: `lib/server/auth.ts`, `lib/types.ts`, `lib/server/db.ts`, `lib/server/module-guard.ts`, `lib/server/modules/`, `lib/server/module-files.ts`, `components/monura-app.tsx`, `components/modules/module-host.tsx`, `lib/client/api-client.ts`, `installation/` und `docs/module-backend-boundaries.md`.

## Haupt-Issue: Monura mandantenfähig machen – getrennte Haushalte mit Mehrfachmitgliedschaften

### Ziel

Mehrere vollständig voneinander abgegrenzte Haushalte in einer Monura-Installation ermöglichen: zentrale Haushaltsverwaltung mit individueller Modulauswahl aus den installierten Modulen, Mehrfachmitgliedschaften, automatische Auswahl bei einem Haushalt, Auswahl beim Login bei mehreren Haushalten und sicherer Haushaltswechsel in der Navigation.

### Geltungsbereich

Die Isolation umfasst alle Modulobjekte, Einstellungen, Auswertungen, Suchergebnisse, Dokumente, Exporte, OCR-Entwürfe, automatisch erzeugte Buchungen und zukünftige Modul-Hintergrundaufträge. Eine gefilterte Oberfläche allein reicht nicht; der Server muss fremde Zugriffe unterbinden.

Keycloak bleibt für die Anmeldung zuständig, Monura verwaltet Haushalte und Mitgliedschaften. Die genaue Rollen-/Benutzerauflösung sowie die unter „Vorschläge zur Freigabe“ beschriebenen Produktentscheidungen werden vor Umsetzung bestätigt.

### Subissues und Abhängigkeiten

| Kennung | Geplanter Issue-Titel | Abhängigkeiten |
| --- | --- | --- |
| TEN-01 | Core: Haushalte, Mitgliedschaften und verbindliche Mandantengrenze einführen | Produktentscheidungen |
| TEN-02 | Auth: Haushaltsauswahl nach Login und sicheren Sitzungskontext implementieren | TEN-01 |
| TEN-03 | Admin: Haushalte, Modulauswahl und Benutzerzuweisungen verwalten | TEN-01, Auth-Vertrag aus TEN-02 |
| TEN-04 | Pantry und Planning vollständig nach Haushalt isolieren | TEN-01, TEN-02 |
| TEN-05 | Budget inklusive Automatik, Einstellungen und Exporten nach Haushalt isolieren | TEN-01, TEN-02 |
| TEN-06 | Vehicles inklusive Dokumenten und OCR nach Haushalt isolieren | TEN-01, TEN-02 |
| TEN-07 | Navigation: Haushalt anzeigen und sicher über Dropdown wechseln | TEN-02, TEN-04 bis TEN-06 |
| TEN-08 | Upgrade, Modul-Lifecycle und Betrieb für mehrere Haushalte absichern | Planung ab TEN-01; Abschluss nach TEN-03 bis TEN-06 |
| TEN-09 | Mandantenübergreifende Sicherheits- und End-to-End-Abnahme durchführen | TEN-01 bis TEN-08 |

Die Modulumbauten können nach Festlegung des Core-Vertrags getrennt umgesetzt werden. Ein produktiver Mehrhaushaltsbetrieb wird erst freigeschaltet, wenn **alle** vorhandenen Module, Dateizugriffe und Betriebsabläufe die Mandantengrenze einhalten. Keine teilweise isolierte Installation als fertige Mandantenfähigkeit veröffentlichen.

### Gesamt-Abnahme

- [ ] Benutzer mit 0, 1 und mehreren Haushalten durchlaufen den jeweils vorgesehenen Ablauf.
- [ ] Ein Benutzer kann in A und B Mitglied sein; ein nur A zugewiesener Benutzer erhält keinerlei Zugriff auf B, auch nicht durch erratene IDs oder direkt aufgerufene APIs.
- [ ] Mitglieder desselben Haushalts sehen dessen gemeinsame Daten; verschiedene Haushalte können gleichnamige Objekte und unabhängige Einstellungen haben.
- [ ] Der Admin legt A und B mit unterschiedlichen Modulsätzen an. Nicht installierte Module können auch per manipuliertem API-Request nicht zugewiesen werden; nicht zugewiesene Module sind im Haushalt weder sichtbar noch aufrufbar.
- [ ] Die Installation eines weiteren Moduls erweitert nur die Auswahl, nicht automatisch die Modulzuordnungen bestehender Haushalte.
- [ ] Haushaltswechsel zeigt keine alten Daten im neuen Kontext und kann keine Mutation versehentlich dem anderen Haushalt zuordnen.
- [ ] Mitgliedschaftsentzug und Deaktivierung werden auch bei bereits angemeldeten Benutzern wirksam.
- [ ] Bisherige Daten, Anhänge und Zusammenhänge bleiben nach Upgrade erhalten; kein automatischer Zugang für unberechtigte Realm-Benutzer.
- [ ] Automatisierte Sicherheitstests, reale PostgreSQL-Tests, Browserprüfung und menschliche Abnahme sind getrennt dokumentiert. Technischer Abschluss ohne Benutzerabnahme wird entsprechend gekennzeichnet.

## TEN-01: Core – Haushalte, Mitgliedschaften und verbindliche Mandantengrenze einführen

### Umfang

- Core-eigene Datenstrukturen für Haushalte, lokale Identitätsreferenzen, Mehrfachmitgliedschaften und administrative Änderungsprotokolle einführen. Ein Nutzer besitzt höchstens eine aktive Mitgliedschaft je Haushalt.
- Core-eigene Modulzuordnungen je Haushalt ergänzen, mit eindeutiger Kombination aus Haushalt und Modul-ID. Zuweisungen gegen den tatsächlichen Installationsbestand prüfen; Core/Administration sind keine auswählbaren Fachmodule.
- Gemeinsamen Verfügbarkeitsvertrag bereitstellen: nutzbare Module sind installierte, installationsweit freigegebene und dem aktiven Haushalt zugewiesene Module. Das Haushaltsmanifest und die serverseitigen Guards müssen denselben Vertrag verwenden; Integrationen werden aus diesem effektiven Satz abgeleitet.
- Identität stabil über den vertrauenswürdig ermittelten OIDC-Issuer und Subject zuordnen, nicht über veränderbaren Benutzernamen oder E-Mail. Umbenennen und erneutes Login müssen dieselbe Mitgliedschaft behalten.
- Core-Migrationen versioniert und wiederholbar ergänzen; existierende veröffentlichte Modul-Migrationen nicht nachträglich verändern.
- Verbindlichen Haushaltskontext für fachliche Service-/Datenbankzugriffe entwerfen. Fehlender oder ungültiger Kontext verweigert Zugriff; kein Fallback auf „erster Haushalt“ oder globalen Zugriff.
- Architekturentscheidung dokumentieren: Vorschlag gemeinsames PostgreSQL-Schema mit Haushaltszuordnung und mandantensicheren Schlüsseln. Eine zusätzliche Datenbankabsicherung, etwa Row-Level Security, bewerten. Bei deren Einsatz Rollen, Pooling und transaktionsgebundenen Kontext explizit absichern.
- Fremdreferenzen dürfen nur Objekte desselben Haushalts verbinden. Namen und fachliche Eindeutigkeit, soweit bisher global, künftig je Haushalt prüfen. Core-Referenzen bewusst in den bestehenden Ownership-Vertrag aufnehmen; keine direkten Querzugriffe zwischen fachlichen Modulen.
- Instanzadministrator eindeutig von Haushaltsmitgliedschaft trennen. Erstadmin-Bootstrap und Wiederherstellung ohne „erster Besucher wird Admin“ oder Selbstbeförderung definieren.
- Migrations-/Wartungszugriffe ohne einzelnen Haushalt separat privilegieren; normale Modulservices dürfen diese nicht nutzen.

### Abnahme

- [ ] Eine Identität kann in A und B Mitglied sein; doppelte Mitgliedschaften werden verhindert. Ein gleichnamiger neuer Keycloak-Account erbt keine fremde Mitgliedschaft.
- [ ] Fehlender Kontext, manipulierte Haushaltszuordnung und haushaltsfremde Verknüpfungen scheitern auch unterhalb der API-Schicht.
- [ ] Unterschiedliche Modulsätze pro Haushalt sind persistent und isoliert; nicht installierte/ unbekannte IDs werden abgewiesen. Eine gültige Mitgliedschaft allein gewährt keinen Zugriff auf unzugewiesene oder global gesperrte Module.
- [ ] Gleichzeitige A-/B-Anfragen auf wiederverwendeten Datenbankverbindungen vermischen weder Lese- noch Schreibkontext.
- [ ] Core-Tabellen werden durch Modul-Purge nicht gelöscht; Migrationen und Rollbacks bei Fehlern sind mit echtem PostgreSQL geprüft.
- [ ] Rollen-, Identitäts-, Datenbank- und Fehlervertrag sind für alle Folgeissues dokumentiert.

## TEN-02: Auth – Haushaltsauswahl nach Login und sicheren Sitzungskontext implementieren

### Umfang

- Nach erfolgreichem Keycloak-Login aktuelle aktive Mitgliedschaften ermitteln: 0 → „No household assigned“, 1 → direkt öffnen, mehrere → Auswahlseite ohne vorab geladene Moduldaten.
- Nur zugewiesene aktive Haushalte auflisten. Bereits beim Öffnen einer gespeicherten Modul-URL darf keine Auswahl umgangen werden.
- Auswahl-/Wechseloperation als geschützte Zustandsänderung umsetzen; Mitgliedschaft, Haushaltsstatus und Schutz gegen fremdausgelöste Anfragen serverseitig prüfen. URL, Header oder Body allein sind keine Berechtigung.
- Sitzung/Request erhalten einen überprüften aktiven Haushalt und eine eindeutige Kontextkennung bzw. Revision. Anfragen werden an den Haushalt gebunden, aus dessen Oberfläche sie stammen; veraltete Formulare werden niemals still in den neuen Haushalt umgeleitet.
- Vertrag für parallele Anfragen definieren: Bereits autorisierte laufende Schreiboperationen bleiben ihrem ursprünglichen Haushalt zugeordnet. Nach Wechsel neu eingereichte veraltete Operationen werden zurückgewiesen; Widerrufs- und Commit-Grenzen müssen nachvollziehbar sein.
- Mitgliedschaft/Status bei geschützten Requests aktuell prüfen oder sofort wirksam invalidieren. Entfernte Mitgliedschaften dürfen nicht bis zum nächsten Login weitergelten.
- Modulzuordnung und globale Verfügbarkeit bei Modulzugriffen serverseitig prüfen. Eine nachträgliche Moduldeaktivierung invalidiert betroffene Zugriffe auch in bestehenden Sitzungen; fehlende Modulfreigabe darf nicht durch einen Wechselparameter umgangen werden.
- Core-Endpunkte für Sitzung, eigene Haushalte und Adminverwaltung von fachlichen Modul-Endpunkten unterscheiden: Verwaltung für berechtigte Admins bleibt ohne aktiven Haushalt erreichbar.
- Prozesslokale Sitzungsspeicherung und Verhalten nach Neustart dokumentieren; keine Behauptung verteilter Sessions ohne entsprechende Implementierung.

### Abnahme

- [ ] Login mit 0/1/mehreren Haushalten, deaktivierter Mitgliedschaft, deaktiviertem Haushalt und abgelaufener Sitzung ist getestet.
- [ ] Bei mehreren Haushalten fragt jeder neue Login nach der Auswahl. Ein Seiten-Reload innerhalb derselben gültigen Sitzung darf deren bestätigten Haushalt behalten.
- [ ] Manipulierter Auswahlrequest und Direktzugriff auf fremde IDs scheitern ohne Preisgabe fremder Haushaltsdaten.
- [ ] Mitgliedschaftsentzug während der Sitzung verhindert nachfolgende Zugriffe; paralleler Wechsel und Speichern verändern niemals den falschen Haushalt.
- [ ] Sitzungswechsel, Logout und Serverneustart erzeugen keinen stillen globalen/ersten-Haushalt-Fallback.

## TEN-03: Admin – Haushalte, Modulauswahl und Benutzerzuweisungen verwalten

### Umfang

- Geschützte, englische Administrationsoberfläche mit Haushaltsliste, Anlegen, Umbenennen und – nach Freigabe – Deaktivieren/Reaktivieren bereitstellen.
- Im Formular zur Haushaltsanlage die auf der Instanz installierten Module zur individuellen Auswahl anbieten und die Auswahl zusammen mit dem Haushalt konsistent speichern. Nicht installierte Katalogeinträge sind nicht auswählbar; temporäre globale Betriebssperren müssen erkennbar sein.
- Beim Speichern den aktuellen Installationsbestand erneut serverseitig prüfen. Ein manipuliertes Formular oder ein zwischenzeitlich entferntes Modul erzeugt eine verständliche Validierungsmeldung, keinen teilweise angelegten Haushalt oder stillen Ersatz durch andere Module.
- Nach Freigabe des Vorschlags zur späteren Modulverwaltung die Auswahl auch bearbeiten können. Zuweisung/Deaktivierung je Haushalt protokollieren; Deaktivieren entzieht Zugriff und stoppt betroffene neue Hintergrundarbeit, lässt bisherige Daten jedoch bestehen.
- Vorhandene Keycloak-Benutzer mit minimalen serverseitigen Verzeichnisrechten suchen/auflösen und Haushalten zuweisen; keine Passwörter oder Admin-Service-Tokens an den Browser geben. Zuweisung vor erstem Monura-Login unterstützen.
- Benutzer dürfen in mehreren Haushalten erscheinen. Mitgliedschaften hinzufügen/entfernen; das Entfernen aus A verändert weder das Keycloak-Konto noch Mitgliedschaft oder Daten in B.
- Normale Benutzer dürfen keine globale Benutzer-/Haushaltsliste abrufen und sich nicht selbst zu fremden Haushalten hinzufügen.
- Administrative Änderungen mit Akteur, Ziel, Zeitpunkt und Aktion protokollieren, ohne Zugangsdaten oder unnötige fachliche Inhalte zu loggen.
- Deaktivierung erhält Daten, sperrt Zugriff und betroffene Hintergrundarbeit. Keine endgültige Haushaltslöschung und kein implizites Löschen von Moduldaten.
- Admin-Bootstrap sowie sichere Fehlerfälle bei nicht erreichbarem Keycloak-Verzeichnis oder inzwischen gelöschtem Konto erklären; keine Ersatzzuteilung nach Name/E-Mail.

### Abnahme

- [ ] Admin kann A/B anlegen, einen Benutzer beiden zuweisen und nur aus A entfernen. Ein Benutzer ohne bisheriges Monura-Login kann korrekt zugewiesen werden.
- [ ] Bei installiertem Pantry, Planning, Budget und Vehicles kann A nur Pantry/Planning und B nur Budget/Vehicles erhalten. Die Auswahl bleibt nach erneutem Öffnen der Verwaltung erhalten.
- [ ] Nicht installierte oder inzwischen entfernte Module können nicht zugewiesen werden. Die Haushaltsanlage aktiviert/installiert kein Modul global und erweitert keinen anderen Haushalt.
- [ ] Falls spätere Änderungen freigegeben sind: Entfernen und erneutes Zuweisen eines Moduls erhält dessen Haushaltsdaten; andere Haushalte nutzen ihre eigenen Zuweisungen unverändert weiter.
- [ ] Nicht-Admins können Verwaltungs-APIs auch direkt nicht ausführen; Manipulation von Rollen/Mitgliedschaften wird abgewiesen.
- [ ] Ein Admin sieht fachliche Haushaltsdaten nur mit der freigegebenen expliziten Zugriffsgrundlage, nicht automatisch mit der Verwaltungsrolle.
- [ ] Deaktivierung/Widerruf erreicht laufende Sitzungen gemäss TEN-02; Reaktivierung erhält bisherige Daten.
- [ ] Fehlgeschlagene und konkurrierende Änderungen sind nachvollziehbar und erzeugen keine halben/duplizierten Mitgliedschaften.

## TEN-04: Pantry und Planning vollständig nach Haushalt isolieren

### Umfang

- Pantry-Bestände, Zonen, Standardartikel sowie Planning-Listen und Listeneinträge in Schema, Services und APIs dem Haushalt zuordnen.
- Auswahlfelder, Suche, Übersichten, Warnungen und alle Schreiboperationen einschliesslich Bestandsanpassungen begrenzen.
- Eindeutigkeitsregeln für Namen je Haushalt statt installationsweit umstellen. Fremde Zonen, Standardartikel oder Listeneinträge nicht verknüpfen.
- Die Pantry/Planning-Erweiterung darf ausschliesslich Daten des gleichen aktiven Haushalts kombinieren und erscheint nur, wenn diesem Haushalt beide Module zugewiesen und global verfügbar sind.
- Bestehende Daten über neue unveränderliche Migrationen dem bestätigten Ersthaushalt zuweisen; neue Haushalte starten ohne fremde Bestände.

### Abnahme

- [ ] A und B können jeweils eine Zone „Kitchen“, identische Standardartikelnamen und gleichnamige Listen besitzen.
- [ ] Änderung/Löschung/Bestandsanpassung in A beeinflusst B nicht; manipulierte Eltern-/Kind-IDs werden abgewiesen.
- [ ] Warnungen, Suche und Integrationsansicht enthalten keine Ergebnisse aus dem anderen Haushalt.
- [ ] Ein Planning-only-Haushalt lädt keine Pantry-Daten oder Pantry-Erweiterung, auch wenn ein anderer Haushalt beide Module verwendet.
- [ ] Tests verwenden A-only-, B-only- und A+B-Benutzer; bestehende fachliche Regeln und deaktivierte Module bleiben geschützt.

## TEN-05: Budget inklusive Automatik, Einstellungen und Exporten nach Haushalt isolieren

### Umfang

- Sämtliche Budget-Tabellen und Operationen abgrenzen: Einstellungen, Kategorien/Pläne, Perioden, Vorlagen, Transaktionen, Konten, Ziele/Beiträge, Gläubiger/Zahlungen und Belegentwürfe/-positionen.
- Monatsbeginn, Jahresübersicht, Szenarien, empfohlenes Kategorienset und Initialisierung je Haushalt führen. Globale oder nur pro Datenbankpool gespeicherte Bereitschaftsmarker dürfen die fachliche Initialisierung anderer Haushalte nicht überspringen.
- Wiederkehrende/automatisch erzeugte Buchungen, Vorkommnisschlüssel und Idempotenz pro Haushalt absichern; fremde Konten/Kategorien/Belege dürfen nicht referenziert werden.
- CSV/JSON-Exporte, Summen und alle Belegbestätigungen auf den aktiven Haushalt beschränken. Kein Export darf als unbeabsichtigter Voll-Datenbankexport fungieren.
- Bestehende Bestände und Beziehungen verlustfrei migrieren; keine neue Seeder-/Reset-Logik, die reale Daten überschreibt.

### Abnahme

- [ ] A/B besitzen unabhängige Monatsgrenzen, Jahresansichten, Kategorien und Kontostände.
- [ ] Wiederholtes/gleichzeitiges Öffnen der Dashboards erzeugt weder doppelte Buchungen noch Buchungen im falschen Haushalt.
- [ ] Fremde IDs in Einzel- und zusammengesetzten Mutationen werden abgewehrt; Exporte enthalten nur den gewählten Haushalt.
- [ ] Bestehende fachliche Berechnungstests bestehen zusätzlich zu mandantenspezifischen Tests, inklusive Korrektur-/Löschfolgen.

## TEN-06: Vehicles inklusive Dokumenten und OCR nach Haushalt isolieren

### Umfang

- Fahrzeuge und sämtliche Unterobjekte abgrenzen: Kilometerstände, Energie, Service/Ereignisse/Kostenpositionen, Reifen/Montagen, technische Daten, Leasing, Vignetten, Dokumente und OCR-Entwürfe.
- Flottenübersichten und Kostenberechnungen dürfen ausschliesslich eigene Fahrzeuge berücksichtigen; kombinierte Fahrzeug-/Unterobjekt-IDs müssen denselben Haushalt besitzen.
- Upload, Download, Metadatenänderung, Dokumentverknüpfung und Löschen prüfen den Haushalt. Dateipfade/Speicherschlüssel erhalten eine eindeutige Zuordnung; zufällige Dateinamen sind kein Zugriffsschutz.
- Bestehende Dateien verlustfrei zuordnen. Falls physische Verlagerung nötig ist, Wiederaufnahme und Integritätsprüfung bei Unterbrechungen vorsehen.
- OCR-Verarbeitung und Bestätigung behalten den ursprünglichen Haushaltskontext. Wiederholte oder verspätete Ergebnisse dürfen weder fremde Dateien lesen noch Kosten in einem anderen Haushalt erzeugen.

### Abnahme

- [ ] A/B können unabhängig Fahrzeuge und Historien führen; Flottenkennzahlen vermischen sich nicht.
- [ ] Erratene Dokument-IDs, verschachtelte Fremd-IDs und direkte Downloadaufrufe liefern keine fremden Dateien oder Metadaten.
- [ ] Ein Haushaltswechsel während Upload/OCR führt nicht zur falschen Zuordnung; ungültige Bestätigung erzeugt keine Kosten.
- [ ] Entfernen eines eigenen Dokuments oder Fahrzeugs löscht nichts im anderen Haushalt; migrierte Anhänge bleiben lesbar und integritätsgeprüft.

## TEN-07: Navigation – Haushalt anzeigen und sicher über Dropdown wechseln

### Umfang

- Aktiven Haushaltsnamen in der gemeinsamen Navigationsleiste zeigen. Bei mehreren zugewiesenen aktiven Haushalten öffnet sich ein zugängliches Dropdown; bei genau einem genügt eine eindeutige Anzeige.
- Navigation und Launcher zeigen nur den effektiven Modulsatz des aktiven Haushalts. Beim Wechsel dessen Manifest neu laden; ist das bisherige Modul im Zielhaushalt nicht verfügbar, sicher zur Haushaltsübersicht wechseln statt alte Inhalte zu behalten.
- Wechsel nutzt den serverseitigen Vertrag aus TEN-02 und benötigt keinen erneuten Keycloak-Login.
- Vor Wechsel bei ungespeicherten Änderungen bestätigen lassen. Kein automatisches Speichern und keine Übernahme alter Entwürfe in einen anderen Haushalt.
- Modulansicht beim Wechsel vollständig vom alten Kontext lösen: offene Detailauswahl/Formulare schliessen, laufende Leseanfragen abbrechen bzw. verspätete Antworten verwerfen, Caches und Modulzustände zurücksetzen oder haushaltsspezifisch halten.
- Erst nach bestätigtem Wechsel neue Daten laden. Währenddessen keinen neuen Haushaltsnamen über alten Haushaltsdaten anzeigen.
- Andere Tabs über einen Wechsel informieren und ihren alten Kontext sperren/erneuern. Die Sicherheit hängt nicht von der Tab-Benachrichtigung ab: alte Requests werden serverseitig geprüft.
- Fehler, entfallene Mitgliedschaften und deaktivierte Haushalte verständlich behandeln. Normale Benutzer sehen nur eigene verfügbare Haushalte.

### Abnahme

- [ ] A→B→A funktioniert auf Desktop/Mobil sowie per Tastatur; Fokus, Ladezustand und aktive Auswahl sind eindeutig.
- [ ] Langsame Antwort aus A überschreibt nach Wechsel keine B-Daten. Browser-Zurück/Reload und Modulwechsel umgehen den Kontext nicht.
- [ ] Beim Wechsel von A mit Pantry/Planning nach B mit Budget/Vehicles ändern sich sichtbare Module korrekt; Direktlinks auf nicht zugewiesene Module laden keine Daten. Ein Haushalt ohne aktuell nutzbare Module erhält einen erklärenden Leerzustand statt eines globalen Fallbacks.
- [ ] Ungespeichertes Formular, paralleles Speichern und mehrere Tabs erzeugen keine Schreiboperation im falschen Haushalt; bei Ablehnung bleibt der Fehler verständlich.
- [ ] Keine Haushaltsdaten in globalen Caches/LocalStorage ohne saubere Trennung. Ein bewusst globales rein visuelles Theme bleibt möglich.

## TEN-08: Upgrade, Modul-Lifecycle und Betrieb für mehrere Haushalte absichern

### Umfang

- Upgrade einer bisherigen Einhaushaltsinstallation planen: bestätigten ersten Haushalt anlegen, bestehende Daten/IDs/Beziehungen zuordnen, Admin und zugelassene Benutzer explizit festlegen. Keine pauschale Mitgliedschaft für jeden Realm-Benutzer und keine automatische Aufnahme späterer Registrierungen.
- Der Ersthaushalt übernimmt bei der Migration die bisherigen installationsweit aktivierten Module als initiale Zuordnung. Für zuvor global deaktivierte Module bleiben Daten erhalten; deren spätere Haushaltsfreigabe wird explizit festgelegt. Neu angelegte Haushalte erhalten ausschliesslich die bei ihrer Anlage gewählte Auswahl.
- Wartungsfenster, Backup, wiederholbare Backfill-Schritte und verifizierten Abschluss vor Freigabe der neuen Anwendung vorsehen. Kein produktiver Mehrmandantenbetrieb mit teilweise unzugeordneten Datensätzen.
- Deaktivierte Module behalten ihre Daten und den vorgesehenen Ersthaushaltsbezug. Ihren bestehenden „keine Initialisierung beim Deaktiviertsein“-Vertrag erhalten: etwa durch verbindlichen Migrationszielbezug und Migration vor erstem Zugriff beim Wiederaktivieren. Niemals dann den gerade aktiven Haushalt als Besitzer wählen.
- Neu angelegte Haushalte erhalten ausschliesslich ihre eigenen fachlichen Initialwerte für ihre gewählten verfügbaren Module; Tabellen-/Schema-Migrationen bleiben ein vom Haushalt getrenntes installationsweites Anliegen.
- Installation, globale Betriebssperre und Haushaltszuordnung getrennt behandeln. Neue Module werden nicht automatisch Haushalten zugewiesen. Eine haushaltsspezifische Deaktivierung stoppt nur dortige fachliche Arbeit und entfernt keine gemeinsamen Tabellen; die globale Deaktivierung sperrt dagegen alle Haushalte, ohne deren Zuordnungen oder Daten zu löschen. Modul-Purge bleibt eine separate destruktive Betriebsaktion.
- Voll-Backup/Restore sichert Haushalte, Modulzuordnungen, Identitäten, Mitgliedschaften, fachliche Daten und Dokumente konsistent. Nach Restore auf einer Instanz mit fehlendem Modul bleibt dessen gespeicherte Zuordnung nicht nutzbar; ein anderer Modulsatz wird nicht stillschweigend zugeteilt. Mitgliedschaften nach Keycloak-Restore über stabile Identitäten auflösen; Änderungen nicht durch Namen erraten. Backups sind nur für befugte Betriebsadministratoren zugänglich.
- Bestehendes globales Modul-Purge nennt ausdrücklich die Auswirkungen auf **alle Haushalte** und bleibt eine privilegierte Betriebsaktion mit Backup/Bestätigung. Keine Core-Haushaltsdaten oder anderen Module löschen. Keine Haushalts-Löschfunktion daraus ableiten.
- Automatik und zukünftige Hintergrundjobs/Caches tragen ihren eigenen überprüften Haushaltskontext und beachten dessen effektive Modulfreigaben; sie dürfen nicht vom zuletzt angemeldeten Benutzer abhängen. Fehlende Haushaltszuordnung schliesst fachliche Jobs und haushaltsbezogene Anbieteranfragen aus.
- Den Mandantenvertrag mit der bereits angelegten Portfolio-Planung #48–#54 abstimmen: Portfolio-Objekte müssen ebenfalls innerhalb eines Haushalts liegen. Eine zusätzliche persönliche Depotberechtigung ist separat zu entscheiden und ersetzt niemals die Haushaltsgrenze. Andere GitHub-Issues erst nach Freigabe entsprechend aktualisieren; deren aktuellen Stand dann erneut prüfen.

### Abnahme

- [ ] Bestandsupgrade inklusive Anhängen, deaktivierter Module und zweitem Neustart ist mit echtem PostgreSQL geprüft; bestehende Daten gehen nicht verloren.
- [ ] Neuer Haushalt B ist leer bzw. besitzt nur bewusst definierte eigene Initialwerte; Legacy-Daten landen ausschliesslich im bestätigten A.
- [ ] Aktivieren/Deaktivieren/Wiederaktivieren, Backup/Restore und globales Purge erhalten die dokumentierte Trennung und zeigen ihren Wirkungsbereich.
- [ ] Unterschiedliche Haushalts-Modulsätze bleiben über Upgrade/Restore erhalten. Neue Installation, globale Sperre und spätere Wiederaktivierung erzeugen keine unerwarteten zusätzlichen Haushaltszuordnungen.
- [ ] Fehler während Migration/Dateizuordnung sind kontrolliert wiederaufnehmbar; Daten werden keinem Ersatzhaushalt zugeteilt.
- [ ] Betriebs-/Upgrade-Anleitung, Modulgrenzen und `CODEX_CONTEXT.md` sind aktualisiert. Testdaten und Zugangsdaten sind nicht Teil versionierter Produktionskonfiguration.

## TEN-09: Mandantenübergreifende Sicherheits- und End-to-End-Abnahme durchführen

### Testaufbau

Zwei Haushalte A/B mit absichtlich gleichnamigen Objekten; getrennte A-only-/B-only-Benutzer, ein A+B-Benutzer, ein Benutzer ohne Haushalt und ein Instanzadministrator. Sowohl gemeinsame als auch unterschiedliche zugewiesene Modulsätze prüfen. Zusätzliche Fälle: entzogene Mitgliedschaft, deaktivierter Haushalt, nicht zugewiesenes Modul, fehlende Installation, globale Modulsperre und gleichzeitige Requests. Ausschliesslich synthetische Daten und temporäre Testidentitäten verwenden.

### Abnahme

- [ ] Login-/Auswahlmatrix 0/1/mehrere, erneuter Login, Direktlinks, Logout und Sitzungsablauf vollständig prüfen.
- [ ] Positive gemeinsame Nutzung innerhalb eines Haushalts und negative Isolation zwischen Haushalten für alle Module nachweisen.
- [ ] Modulauswahl bei Haushaltsanlage, manipulierte Auswahl, verschwundenes Modul zwischen Laden/Speichern, unterschiedliche Navigationsmenüs und Direktrouten auf unzugewiesene Module prüfen.
- [ ] Globale Modulinstallation erweitert nur die Auswahl. Globale und haushaltsspezifische Sperren wirken auf bestehende Sitzungen und Hintergrundarbeit; Änderungen eines Haushalts erweitern keinen anderen.
- [ ] Jede API-Familie über Auflisten, Suche, Einzelabruf, Erstellen, Ändern, Löschen und verschachtelte Verknüpfungen abdecken; auch Exporte, Dateidownloads, OCR und administrative Endpunkte.
- [ ] Zugriff mit fremden IDs/gefälschtem Kontext scheitert ohne fachliche Datenpreisgabe. Verwaltungsbefugnis und fachlicher Datenzugriff getrennt testen.
- [ ] Parallelität, Pool-Wiederverwendung, Mitgliedschaftsentzug, zwei Tabs, langsame Antworten und Haushaltswechsel während einer Mutation prüfen; keine fremden Schreibfolgen.
- [ ] Migrierte Altinstallation und Neuinstallation inklusive Dateien, ausgeschalteter Module und Backup/Restore mit realem PostgreSQL abnehmen.
- [ ] Bestehende Modulkonfigurations-/Lifecycle-Matrix und fachliche Tests regressionsfrei; Build/Typprüfung und Browserprüfung in Englisch, mobil/desktop, Light/Dark erfolgreich.
- [ ] Sicherheitsrelevante Lücken verhindern die Freigabe. Automatisierte Ergebnisse und menschliche Abnahme separat dokumentieren; bei noch fehlendem Benutzertest ausdrücklich „Noch nicht durch einen Benutzer getestet“ festhalten.

## Nicht im ersten Umfang

- Separate Infrastruktur, Domains oder Keycloak-Realms pro Haushalt.
- Datenfreigaben, Gesamtübersichten oder Kopieren/Verschieben zwischen Haushalten.
- Selbstregistrierung in beliebige Haushalte, Einladungslinks oder eigenes Passwortmanagement.
- Fein abgestufte Haushaltsrollen, separate Softwareinstallation pro Haushalt, Abrechnung oder Quoten. Die individuelle **Zuweisung bereits auf der Instanz installierter Module** ist dagegen ausdrücklich Teil des ersten Umfangs.
- Endgültiges Löschen von Haushalten, Datenzusammenführung, einzelhaushaltsbezogener Backup-Restore oder horizontale Skalierung der bisherigen In-Memory-Sitzungen.

Die ausdrücklich als Vorschläge bezeichneten Produktentscheidungen bleiben auch in den veröffentlichten Issues entsprechend gekennzeichnet. Weitere Änderungen am Umfang sind vor Umsetzung abzustimmen.
