# Budget-Webapp Briefing für Codex

Stand: 2026-06-22  
Währung: CHF  
Person: 1-Personen-Haushalt, Schweiz, Villigen AG  
Budgetlogik: konservativ mit fixem Monatslohn von 7'200 CHF. 13. Monatslohn, Feuerwehrgeld und variable Zulagen werden nicht für laufende Fixkosten verwendet.

---

## 1. Ziel der Webapplikation

Erstelle eine private Budget-Webapplikation, mit der monatliche Fixkosten automatisch verbucht und variable Ausgaben manuell oder per OCR-Einkaufszettel erfasst werden können.

Die App soll helfen:

- Fixkosten vollständig sichtbar zu machen
- variable Ausgaben wie Einkauf, Kantine, Freizeit und Gesundheit zu tracken
- Budget vs. Ist pro Monat auszuwerten
- Jahresziele wie Ferien, Notgroschen, Steuern und Geschenke zu planen
- Veränderungen über die Zeit abzubilden, z.B. Wegfall 3b, Erhöhung 3a, Wegfall Streaming
- Einkaufszettel per OCR zu analysieren und automatisch Kategorien vorzuschlagen

Die App ist für eine einzelne Privatperson gedacht. Datenschutz ist wichtig. Keine Bankintegration in der ersten Version.

---

## 2. Budget-Grundannahmen

### 2.1 Sicheres Monatseinkommen

| Position | Betrag | Behandlung |
|---|---:|---|
| Netto-Lohn | 7'200 CHF/Monat | Basis für Monatsbudget |
| 13. Monatslohn | ca. 7'200 CHF/Jahr | nicht im Monatsbudget, für Ferien/Jahresziele |
| Feuerwehr-Auszahlung | Auszahlung im Dezember | stille Reserve, nicht einplanen |
| Pikettdienst | ca. 600 CHF brutto alle 6 Wochen | variabler Zielhebel, nicht für Fixkosten |
| Wochenend-/Nachtarbeit | ca. 100–150 CHF brutto/Monat | variabler Zielhebel, nicht für Fixkosten |

Konservativer budgetierbarer Nettoeffekt aus Pikettdienst plus Wochenend-/Nachtarbeit: ca. 400 CHF/Monat. Dieser Betrag soll nicht für Lifestyle verwendet werden, sondern für Notgroschen, Ferien, Vater-Darlehen oder Steuerpuffer.

---

## 3. Vollständige Budgetstruktur

## 3.1 Wohnen

| Unterpunkt | Rhythmus | Betrag pro Monat |
|---|---:|---:|
| Miete inkl. Nebenkosten | monatlich | 2'200.00 |
| Strom | halbjährlich, 609.25 CHF für 6 Monate | 101.55 |
| Internet | monatlich | 49.95 |
| TV | monatlich | 10.00 |
| Serafe | jährlich, ca. 335 CHF | 27.90 |
| Parkplatz | monatlich | 170.00 |
| **Total Wohnen** |  | **2'559.40** |

Hinweis: Nebenkosten sind in der Miete enthalten. Für 2025 gab es ca. 600 CHF Rückerstattung, dennoch wird konservativ mit 2'200 CHF Miete gerechnet.

---

## 3.2 Versicherungen, Gesundheit und Vorsorge

### Aktueller Zustand

| Unterpunkt | Rhythmus | Betrag pro Monat |
|---|---:|---:|
| KVG Grundversicherung | monatlich | 526.15 |
| ZVG Zusatzversicherung | monatlich | 59.50 |
| Franchise Gesundheitskosten | 300 CHF/Jahr | 25.00 |
| Hausratversicherung | 284.10 CHF/Jahr | 23.70 |
| Rechtsschutzversicherung | 232.80 CHF/Jahr | 19.40 |
| Auto-Versicherung | 1'819.50 CHF/Jahr | 151.65 |
| Motorrad-Versicherung | 816.60 CHF/Jahr | 68.05 |
| Säule 3a Versicherung aktuell | monatlich | 250.00 |
| Säule 3b Versicherung bis Oktober | monatlich | 250.00 |
| **Total aktuell** |  | **1'373.40** |

### Zielzustand ab November / langfristig

Annahme: Säule 3a wird auf den jährlichen Maximalbetrag für Angestellte hochgeführt. Durchschnittlicher Monatswert: ca. 604.85 CHF. Säule 3b fällt ab November weg.

| Unterpunkt | Betrag pro Monat |
|---|---:|
| Versicherungen, Gesundheit und Vorsorge langfristig | ca. 1'478.25 |

Wichtige Logik:
- 3b fällt nach Oktober weg.
- 3a wird erhöht.
- Gegenüber heute steigt der Block langfristig nur um ca. 104.85 CHF/Monat, weil 3b wegfällt.

---

## 3.3 Mobilität

| Unterpunkt | Rhythmus | Betrag pro Monat |
|---|---:|---:|
| Auto Leasing | monatlich | 393.45 |
| Benzin | 7–8 Füllungen/Jahr à 50 Liter, konservativ ca. 2 CHF/Liter | 65.00 |
| Öffentliches Laden | nicht genutzt | 0.00 |
| Service Auto | ca. 1'000 CHF/Jahr | 83.35 |
| Service Motorrad | ca. 500 CHF/Jahr | 41.70 |
| Reifen | ca. 500 CHF/Jahr | 41.70 |
| Autobahnvignette, 2 Stück | 80 CHF/Jahr | 6.70 |
| Motorfahrzeugsteuer Auto | 273 CHF/Jahr | 22.75 |
| Motorfahrzeugsteuer Motorrad | 101 CHF/Jahr | 8.40 |
| Halbtax | ca. 160 CHF/Jahr | 13.35 |
| Parkgebühren extern | monatlich geschätzt | 15.00 |
| Waschanlage / Pflege | monatlich | 20.00 |
| **Total Mobilität** |  | **711.40** |

Hinweis: Elektro-Laden zuhause ist in den Stromkosten enthalten. Öffentliches Laden wird nicht genutzt.

---

## 3.4 Kommunikation, Abos und Mitgliedschaften

### Aktuell

| Unterpunkt | Betrag pro Monat |
|---|---:|
| Handy-Abo | 32.50 |
| Streaming-Abos bis Ende Juli | 35.00 |
| Microsoft 365 Family | ca. 11.70 |
| Software-Abos | 0.00 |
| Zeitungen/Magazine | 0.00 |
| Fitnessstudio | 99.00 |
| Vereinsbeiträge | 5.00 |
| Bankgebühren/Kreditkartengebühren | ca. 15.00 |
| **Total aktuell** | **198.20** |

### Langfristig / Zielzustand

| Unterpunkt | Betrag pro Monat |
|---|---:|
| Handy-Abo | 32.50 |
| Streaming-Abos | 0.00 |
| Microsoft 365 Family | 0.00, geplant durch lokale Nextcloud / Arbeitgeber-M365 |
| Fitnessstudio | 99.00 |
| Vereinsbeiträge | 5.00 |
| Bankgebühren/Kreditkartengebühren | ca. 15.00 |
| **Total langfristig** | **151.50** |

---

## 3.5 Lebensmittel und Haushalt

| Unterpunkt | Betrag pro Monat |
|---|---:|
| Lebensmittel / Supermarkt, Zielbudget Coop | 550.00 |
| SodaStream Gas | 15.00 |
| Drogerie / Duschgel | 8.00 |
| Putzmittel / Haushalt | 20.00 |
| **Total Lebensmittel & Haushalt** | **593.00** |

Essensprofil:
- 1 Person
- ca. 7 Abendessen pro Woche zuhause
- ca. 4 Mittagessen pro Woche selber/privat
- Frühstück normalerweise keines
- Ziel: gesünder essen, mehr Gemüse und Früchte, Abnehmziel unterstützen
- Einkauf grundsätzlich bei Coop

---

## 3.6 Essen auswärts und Freizeitkonsum

| Unterpunkt | Annahme | Betrag pro Monat |
|---|---|---:|
| Kantine | 3x pro Woche, max. 11.50 CHF | 150.00 |
| Auswärts-Mittag statt Kantine | gelegentlich, ca. 2x pro Monat à 25 CHF | 50.00 |
| Snacks unterwegs | praktisch keine | 0.00 |
| Bars / Ausgang | praktisch keine | 0.00 |
| Freizeit allgemein | geschätzt | 50.00 |
| **Total Essen auswärts & Freizeit** |  | **250.00** |

---

## 3.7 Kleidung, Gesundheit und persönliche Ausgaben

| Unterpunkt | Betrag pro Monat |
|---|---:|
| Kleidung / Schuhe | 50.00 |
| Coiffeur | 20.00 |
| Medikamente | 150.00 |
| Geschenke | 0.00 im Monatsbudget, über 13. Monatslohn |
| Spenden | 10.00 |
| **Total persönliche Ausgaben** | **230.00** |

---

## 3.8 Steuern

| Unterpunkt | Betrag |
|---|---:|
| Quellensteuer | nein |
| Wohnort | Villigen, Kanton Aargau |
| Zivilstand | ledig |
| Konfession | konfessionslos |
| Kinder | keine |
| Erwartete Steuerbelastung | ca. 8'000–12'000 CHF/Jahr |
| Bisherige Rückstellung | 500 CHF/Monat |
| Neue empfohlene Rückstellung | 1'000 CHF/Monat |

Budgetwert: 1'000 CHF/Monat.

Begründung:
- 500 CHF/Monat = 6'000 CHF/Jahr ist sehr wahrscheinlich zu niedrig.
- 1'000 CHF/Monat = 12'000 CHF/Jahr ist konservativ.
- Überschüsse bleiben später als Ferien-, Steuer- oder Investitionspuffer verfügbar.

---

## 3.9 Sparen, Notgroschen und Kreditoren

| Unterpunkt | Betrag / Status |
|---|---:|
| Aktueller Notgroschen | 1'000 CHF |
| Ziel-Notgroschen | ca. 20'000 CHF |
| Fehlender Betrag | 19'000 CHF |
| Aktuelle monatliche Sparrate | 250 CHF |
| Privatdarlehen Vater | 5'000 CHF |
| Behandlung Darlehen Vater | als Kreditor ohne geplante Rückzahlung |
| Kreditkarte | keine verzinsten Schulden, wird monatlich per LSV bezahlt |
| Weitere Finanzierungen | keine |
| Offene Steuerrechnungen | keine |
| Sonstige offene Rechnungen | keine |

Darlehen an den Vater soll in der App sichtbar sein, aber nicht automatisch als monatliche Ausgabe budgetiert werden.

---

## 3.10 Jahresziele

| Ziel | Jahresbetrag | Monatswert rechnerisch |
|---|---:|---:|
| Ferien Minimum | 2'000 CHF | 166.70 |
| Ferien Wunschziel | 5'000 CHF | 416.70 |
| Geschenke | 400 CHF | 33.35 |
| Zahnarzt / Brille / medizinische Zusatzkosten | 400 CHF | 33.35 |
| Elektronik / PC / Laptop / Server | 0 CHF | 0.00 |
| Möbel / Haushaltsgeräte | 0 CHF | 0.00 |

Jahresziel-Varianten:

### Mindestvariante

| Ziel | Jahresbetrag |
|---|---:|
| Ferien | 2'000 |
| Geschenke | 400 |
| Zahnarzt / Brille / Zusatzkosten | 400 |
| **Total** | **2'800** |

### Wunschvariante

| Ziel | Jahresbetrag |
|---|---:|
| Ferien | 5'000 |
| Geschenke | 400 |
| Zahnarzt / Brille / Zusatzkosten | 400 |
| **Total** | **5'800** |

Finanzierungslogik:
- Wunsch-Ferienbudget idealerweise aus dem 13. Monatslohn.
- Geschenke und Zahnarzt/Brille ebenfalls aus dem 13. Monatslohn.
- Feuerwehrgeld bleibt stille Reserve.
- Pikettdienst/Nachtarbeit primär für Notgroschen und Puffer.

---

## 4. Budget-Zusammenfassung

### 4.1 Aktueller Zustand

| Oberpunkt | Betrag pro Monat |
|---|---:|
| Einkommen sicher | 7'200.00 |
| Wohnen | 2'559.40 |
| Versicherungen, Gesundheit und Vorsorge aktuell | 1'373.40 |
| Mobilität | 711.40 |
| Kommunikation, Abos und Mitgliedschaften aktuell | 198.20 |
| Lebensmittel und Haushalt | 593.00 |
| Essen auswärts und Freizeit | 250.00 |
| Kleidung, Gesundheit und Persönliches | 230.00 |
| Steuer-Rückstellung | 1'000.00 |
| Aktuelle Sparrate | 250.00 |
| **Total verplant** | **7'165.40** |
| **Rest aus sicherem Monatslohn** | **34.60** |

### 4.2 Langfristiger Zielzustand

Annahmen:
- 3a auf ca. 604.85 CHF/Monat
- 3b weggefallen
- Streaming weggefallen
- Microsoft 365 Family weggefallen
- Steuer-Rückstellung 1'000 CHF/Monat
- Sparrate 250 CHF/Monat bleibt

| Oberpunkt | Betrag pro Monat |
|---|---:|
| Einkommen sicher | 7'200.00 |
| Wohnen | 2'559.40 |
| Versicherungen, Gesundheit und Vorsorge langfristig | 1'478.25 |
| Mobilität | 711.40 |
| Kommunikation, Abos und Mitgliedschaften langfristig | 151.50 |
| Lebensmittel und Haushalt | 593.00 |
| Essen auswärts und Freizeit | 250.00 |
| Kleidung, Gesundheit und Persönliches | 230.00 |
| Steuer-Rückstellung | 1'000.00 |
| Aktuelle Sparrate | 250.00 |
| **Total verplant** | **7'223.55** |
| **Rest aus sicherem Monatslohn** | **-23.55** |

### 4.3 Mit konservativem Zusatzlohn

| Position | Betrag pro Monat |
|---|---:|
| Rest langfristiger Zielzustand | -23.55 |
| Konservativer Nettoeffekt Pikettdienst/Nachtarbeit | 400.00 |
| **Realistischer monatlicher Zielspielraum** | **376.45** |

Dieser Spielraum soll nicht für normale Fixkosten verwendet werden, sondern für:
- Notgroschen
- Steuerpuffer
- Ferienreserve
- Vater-Kreditor
- Investieren ausserhalb 3a
- unerwartete Kosten

---

## 5. Anforderungen an die Webapp

## 5.1 Kernfunktionen

Die App soll folgende Hauptbereiche haben:

1. Dashboard
2. Budgetplan
3. Fixkosten
4. Variable Ausgaben
5. Einnahmen
6. Jahresziele
7. Kreditoren
8. OCR Einkaufszettel
9. Auswertungen
10. Einstellungen / Datenexport

---

## 5.2 Dashboard

Das Dashboard soll zeigen:

- aktueller Monat
- sicherer Monatslohn: 7'200 CHF
- geplantes Monatsbudget
- bereits ausgegebener Betrag
- verbleibender Betrag
- Budgetfortschritt in Prozent
- Ampellogik pro Kategorie:
  - Grün: unter 80 Prozent des Budgets
  - Gelb: 80–100 Prozent
  - Rot: über 100 Prozent
- Steuer-Rückstellung aktuell
- Notgroschen-Fortschritt: 1'000 / 20'000 CHF
- Ferienziel-Fortschritt: Minimum 2'000 CHF, Wunsch 5'000 CHF
- Puffer aus variablen Einkünften

---

## 5.3 Fixkosten

Fixkosten sollen als wiederkehrende Buchungen angelegt werden.

Felder:
- Name
- Kategorie
- Unterkategorie
- Betrag
- Rhythmus: monatlich, jährlich, halbjährlich, quartalsweise, einmalig
- Fälligkeitsdatum oder Fälligkeitsmonat
- Startdatum
- Enddatum optional
- aktiv/inaktiv
- Zahlungsart
- Notiz

Die App soll Fixkosten automatisch in den jeweiligen Monat einplanen und optional als "bezahlt" markieren.

Wichtig:
- Die App soll keine echten Bankabbuchungen ausführen.
- "Direkt abgebucht" bedeutet in dieser Version: automatisch im Budget als geplante/gebuchte Ausgabe erfassen.

---

## 5.4 Variable Ausgaben

Variable Ausgaben sollen manuell eingetragen werden können.

Felder:
- Datum
- Betrag
- Händler/Ort
- Oberkategorie
- Unterkategorie
- Zahlungsart: Debitkarte, Kreditkarte, Bar, Twint, Rechnung, LSV
- Beschreibung
- Notiz
- Beleg optional
- Wiederkehrend ja/nein
- Budgetrelevant ja/nein

Beispiele:
- Coop Einkauf
- Kantine
- anderes Mittagessen
- Medikamente
- Freizeit
- Parkgebühren
- Drogerie
- Haushaltsartikel

---

## 5.5 Kategorien

Starte mit folgenden Oberkategorien:

- Einkommen
- Wohnen
- Versicherungen & Vorsorge
- Mobilität
- Kommunikation & Abos
- Lebensmittel & Haushalt
- Essen auswärts & Freizeit
- Persönliches & Gesundheit
- Steuern
- Sparen & Rücklagen
- Jahresziele
- Kreditoren

Unterkategorien siehe Budgetstruktur oben.

Die App soll Kategorien editierbar machen.

---

## 5.6 Einnahmen

Einnahmen sollen getrennt werden in:

1. Sicheres Einkommen
2. Variable Einkommen
3. Jahres-/Sondereinkommen

Felder:
- Datum
- Name
- Betrag
- brutto/netto
- Kategorie
- budgetrelevant ja/nein
- steuerrelevant ja/nein
- Notiz

Beispiele:
- Netto-Lohn 7'200 CHF, budgetrelevant
- Pikettdienst, variabel, nicht für Fixkosten
- Wochenend-/Nachtarbeit, variabel, nicht für Fixkosten
- 13. Monatslohn, Jahresziel-Finanzierung
- Feuerwehrgeld, stille Reserve

---

## 5.7 Jahresziele

Jahresziele sollen sichtbar sein und finanziert werden können.

Initiale Ziele:
- Ferien Minimum: 2'000 CHF/Jahr
- Ferien Wunsch: 5'000 CHF/Jahr
- Geschenke: 400 CHF/Jahr
- Zahnarzt/Brille/Zusatzkosten: 400 CHF/Jahr
- Notgroschen: Ziel 20'000 CHF, aktuell 1'000 CHF

Felder:
- Zielname
- Zielbetrag
- aktueller Stand
- Fälligkeitsdatum optional
- Priorität
- Finanzierungsquelle: Monatsbudget, 13. Monatslohn, variable Einkünfte, Feuerwehrgeld
- Status

---

## 5.8 Kreditoren

Kreditoren sind offene Beträge ohne automatische monatliche Rückzahlung.

Initial:
- Vater-Darlehen: 5'000 CHF
- Status: offen
- Rückzahlplan: keiner
- Budgetbelastung: 0 CHF/Monat

Felder:
- Name
- Betrag ursprünglich
- Betrag offen
- Gläubiger
- Startdatum
- geplante Rückzahlung optional
- tatsächliche Rückzahlungen
- Notiz
- Status: offen, teilweise zurückbezahlt, erledigt

---

## 5.9 OCR Einkaufszettel Analyse

Die App soll Einkaufszettel analysieren können.

User Flow:
1. Nutzer lädt Foto oder PDF eines Einkaufszettels hoch.
2. OCR erkennt Text.
3. App extrahiert:
   - Händler
   - Datum
   - Gesamtbetrag
   - Zahlungsart, falls erkennbar
   - einzelne Positionen
   - Mengen
   - Einzelpreise
   - Rabatte
   - MWST/VAT, falls vorhanden
4. App schlägt Kategorien pro Position vor:
   - Lebensmittel
   - Gemüse/Früchte
   - Getränke
   - Drogerie
   - Haushalt
   - Sonstiges
5. Nutzer kann korrigieren.
6. App speichert:
   - Gesamtbeleg als Transaktion
   - optional einzelne Belegpositionen
7. Die Ausgaben werden dem Monatsbudget angerechnet.

Technische Anforderungen:
- OCR soll modular sein.
- In MVP reicht lokale OCR oder ein austauschbares OCR-Interface.
- Implementiere eine klare Schnittstelle:
  - `extractReceiptText(file)`
  - `parseReceipt(text)`
  - `categorizeReceiptItems(items)`
  - `createTransactionFromReceipt(receipt)`
- Keine automatische Ausgabe speichern, bevor der Nutzer bestätigt hat.

Belegposition Datenfelder:
- receipt_id
- name
- raw_text
- quantity
- unit_price
- total_price
- suggested_category
- confirmed_category
- confidence
- is_food
- is_household
- is_health
- notes

---

## 5.10 Auswertungen

Die App soll folgende Auswertungen bieten:

- Monatsübersicht Budget vs. Ist
- Kategorieübersicht
- Fixkostenquote
- variable Ausgaben pro Kategorie
- Lebensmittelbudget Fortschritt
- Kantinen-/Auswärtsessen-Tracking
- Steuerrückstellung Fortschritt
- Notgroschen Fortschritt
- Ferienbudget Fortschritt
- Jahresübersicht
- Prognose Monatsende
- Durchschnittswerte der letzten 3, 6 und 12 Monate

Beispiele:
- "Lebensmittel: 320 von 550 CHF verbraucht"
- "Kantine: 92 von 150 CHF verbraucht"
- "Steuern: 6'000 von 12'000 CHF Jahresziel erreicht"
- "Notgroschen: 1'000 von 20'000 CHF"

---

## 5.11 Budgetphasen

Die App soll zeitabhängige Budgetänderungen unterstützen.

Initiale Phasen:

### Phase A: Aktuell bis Ende Juli
- Streaming: 35 CHF/Monat
- M365: ca. 11.70 CHF/Monat
- 3a: 250 CHF/Monat
- 3b: 250 CHF/Monat

### Phase B: August/September bis Oktober
- Streaming: 0 CHF
- M365: ggf. noch aktiv, bis Migration erledigt
- 3a: auf Zielbetrag erhöht
- 3b: noch 250 CHF/Monat bis Oktober

### Phase C: ab November / Zielzustand
- Streaming: 0 CHF
- M365: 0 CHF, sobald migriert
- 3a: ca. 604.85 CHF/Monat
- 3b: 0 CHF

Die App soll Budgeteinträge mit Start- und Enddatum unterstützen.

---

## 6. Technischer Vorschlag

Baue eine moderne Webapp mit:

- Frontend: React / Next.js oder vergleichbar
- Sprache: TypeScript
- Styling: Tailwind CSS oder vergleichbar
- Backend: API-Routen oder separater kleiner Server
- Datenbank: SQLite für lokale/private Nutzung
- ORM: Prisma oder vergleichbar
- Auth: Single-User Login, optional später
- Import/Export: JSON und CSV
- OCR: modularer Adapter, z.B. lokale OCR oder später Cloud-OCR
- Deployment: lokal via Docker möglich

Wichtig:
- Keine Bankintegration im MVP
- Keine echten Zahlungen auslösen
- Daten lokal/private-first
- Alle Budgets editierbar
- Seed-Daten aus diesem Markdown übernehmen

---

## 7. Datenmodell Vorschlag

### Category
- id
- name
- parent_id optional
- type: income, expense, saving, liability
- monthly_budget
- yearly_budget
- active

### BudgetItem
- id
- name
- category_id
- amount
- frequency: monthly, yearly, quarterly, semiannual, one_time
- start_date
- end_date optional
- due_day optional
- payment_method
- is_fixed
- is_active
- notes

### Transaction
- id
- date
- amount
- merchant
- category_id
- subcategory_id optional
- payment_method
- source: manual, recurring, receipt_ocr, import
- description
- notes
- receipt_id optional
- confirmed
- created_at
- updated_at

### Income
- id
- date
- name
- amount
- is_gross
- is_budget_relevant
- is_tax_relevant
- category
- notes

### Goal
- id
- name
- target_amount
- current_amount
- target_date optional
- priority
- funding_source
- status
- notes

### Creditor
- id
- name
- creditor_name
- original_amount
- open_amount
- monthly_payment optional
- is_budgeted
- status
- notes

### Receipt
- id
- transaction_id optional
- merchant
- receipt_date
- total_amount
- raw_text
- file_path
- ocr_confidence
- status: uploaded, parsed, confirmed
- created_at

### ReceiptLineItem
- id
- receipt_id
- raw_text
- name
- quantity
- unit_price
- total_price
- suggested_category_id
- confirmed_category_id
- confidence
- notes

### BudgetPeriod
- id
- name
- start_date
- end_date optional
- notes

---

## 8. MVP Umfang

Baue zuerst:

1. Dashboard
2. Kategorienverwaltung
3. Fixkosten als wiederkehrende BudgetItems
4. Automatische Monatsgenerierung für Fixkosten
5. Manuelle variable Ausgaben
6. Monatsübersicht Budget vs. Ist
7. Jahresziele
8. Kreditorenübersicht
9. CSV/JSON Export
10. OCR-Upload als experimentelles Modul mit manueller Bestätigung

Nicht im MVP:
- echte Bankintegration
- automatische Zahlungen
- Multi-User
- komplexe KI-Analyse ohne Nutzerbestätigung

---

## 9. Akzeptanzkriterien

Die App gilt als erfüllt, wenn:

- alle oben genannten Budgetposten als Seed-Daten vorhanden sind
- der aktuelle Monat korrekt mit Fixkosten gefüllt wird
- variable Ausgaben manuell erfasst werden können
- Lebensmittel, Kantine, Freizeit und Medikamente gegen Monatsbudget laufen
- langfristiger Zielzustand separat angezeigt werden kann
- Vater-Darlehen als Kreditor sichtbar ist, aber nicht automatisch Budget belastet
- 13. Monatslohn und Feuerwehrgeld als Sonder-/Reserve-Einkommen modelliert werden können
- Steuer-Rückstellung von 1'000 CHF/Monat sichtbar ist
- Notgroschen-Ziel 20'000 CHF trackbar ist
- Ferienziel Minimum 2'000 CHF und Wunsch 5'000 CHF trackbar sind
- OCR-Belege hochgeladen, analysiert und vor Speicherung bestätigt werden können
- Daten exportierbar sind

---

## 10. Seed-Daten kompakt

```json
{
  "currency": "CHF",
  "baseMonthlyIncome": 7200,
  "monthlyBudgetCurrent": {
    "housing": 2559.40,
    "insuranceHealthPension": 1373.40,
    "mobility": 711.40,
    "communicationSubscriptions": 198.20,
    "foodHousehold": 593.00,
    "eatingOutLeisure": 250.00,
    "personalHealth": 230.00,
    "taxReserve": 1000.00,
    "savings": 250.00,
    "totalPlanned": 7165.40,
    "remaining": 34.60
  },
  "monthlyBudgetTarget": {
    "housing": 2559.40,
    "insuranceHealthPension": 1478.25,
    "mobility": 711.40,
    "communicationSubscriptions": 151.50,
    "foodHousehold": 593.00,
    "eatingOutLeisure": 250.00,
    "personalHealth": 230.00,
    "taxReserve": 1000.00,
    "savings": 250.00,
    "totalPlanned": 7223.55,
    "remaining": -23.55
  },
  "variableIncomeConservativeNet": 400,
  "goals": [
    {"name": "Notgroschen", "current": 1000, "target": 20000},
    {"name": "Ferien Minimum", "target": 2000},
    {"name": "Ferien Wunsch", "target": 5000},
    {"name": "Geschenke", "target": 400},
    {"name": "Zahnarzt Brille Zusatzkosten", "target": 400}
  ],
  "creditors": [
    {"name": "Vater Darlehen", "openAmount": 5000, "budgetedMonthlyPayment": 0}
  ]
}
```

---

## 11. UX Hinweise

Die App soll nicht wie eine Business-Buchhaltung wirken, sondern wie ein persönliches Cockpit.

Wichtige UI-Elemente:
- Monatskarte: "Noch verfügbar"
- Kategorienkarten mit Fortschrittsbalken
- "Heute ausgeben?" Warnhinweis, wenn Kategorie fast ausgeschöpft ist
- Button "Einkauf erfassen"
- Button "Beleg scannen"
- Button "Kantinenessen hinzufügen"
- Button "Monat abschliessen"
- Jahresziele als Fortschrittsbalken
- Kreditoren separat und ohne Schuldendruck darstellen

Ton der App:
- ruhig
- klar
- nicht belehrend
- zielorientiert
- Fokus auf Kontrolle und Ferien-/Notgroschenziele
