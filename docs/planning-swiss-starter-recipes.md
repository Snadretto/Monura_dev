# Swiss starter recipes (#82)

Current extraction checkpoint (#92): [authorized stock/run/shopping integrations](planning/recipes-module-integrations.md)
are connected under their own effective module combinations. Canonical stock/link routes
are Recipes-owned, source proofs and full fingerprints protect separate owner steps,
and final list/run/receipt writes stay atomic. Production rollout/startup remains gated
through #93; dated earlier release evidence below remains historical.

Extraction checkpoint (#91, 2026-11-09): the owning UI is now **Recipes → Recipe book**
and **Recipes → Week plan**, with canonical `/api/recipes` requests. Planning owns
shopping lists. The production Recipes gate remains closed through #92–#93; stock/run/
shopping integrations await #92. See [the current UI checkpoint](planning/recipes-module-ui.md).
Dated implementation and acceptance evidence below describes the earlier release.

Planning ships 50 independently written Monura recipe variants in Swiss High German.
The product UI remains English. Betty Bossi and the linked regional references provided
culinary inspiration; their preparation texts and photos are not imported or copied.
Quantities are independently specified for these variants, rather than converted from
unavailable provider data. Source pages with JavaScript-rendered `NaN` amounts were not
used as quantity evidence. No images, provider accounts or external runtime calls are needed.

## Using the catalog

Open Planning → Recipes → **Add Swiss starter recipes**. Preview any recipe, choose
individual entries or **Select all available**, and add the selection. No household is
seeded automatically. Close/Escape retains the selection; **Discard selection** removes it.
The household draft guard also sees a closed selection and confirms disposal on switching.

A matching ingredient name requires an explicit decision: reuse a compatible existing
ingredient (individual selection or **Reuse compatible name matches**) or enter a distinct
name. Existing ingredient properties and Pantry mappings are preserved. Previously saved
starter ingredient identities are reused even after renaming. Planning-only households
can preview/import/edit/archive/plan recipes without Pantry requests. The existing shopping
preview/confirmation extension remains separately gated by Pantry and Planning.

Copies use the existing editor and archive controls. Re-import, including concurrent retries,
skips copies already imported even when their titles, content or archive state changed.
Matching recipe titles alone never merge recipes. Later catalog versions do not overwrite
household copies. There is intentionally no automatic upgrade or reset action.

## Content and portion basis

Every entry includes the whole dish named in its title, including its side dishes. Measured
amounts use exact decimal strings and `g`, `ml` or `pcs`; salt/pepper and similar unspecified
seasonings remain visible manual checks. Ready-made stocks, doughs, shells and cooked marroni
are explicitly named as ingredients. Cooking water added as a process aid is described in
instructions rather than treated as a purchased ingredient. No spoon, packet or whole-food
weight conversion is inferred. Bread/cake yields and required equipment sizes are stated.
Scaling changes ingredient quantities; it does not rewrite fixed quantities, times or tin sizes
inside preparation prose. Use the base recipe instructions and adjust equipment/batches when
scaling. Whole-piece shopping quantities retain the existing ceiling rule.

The complete list below is the approved selection, in its approved order. Source URLs were
checked on 2026-10-25; category pages are explicitly broad inspiration, not claims that the
Monura variant reproduces a provider recipe. Switzerland Tourism's Pizzoccheri page was also
verified through browser retrieval (its automated HTTP client rejects some requests with 406).

| # | Recipe | Base portions | Inspiration/reference |
| --- | --- | --- | --- |
| 1 | Älplermagronen mit Apfelmus | 4 | [Reference](https://www.bettybossi.ch/de/rezepte/rezept/alplermagronen-mit-apfelmus-10002109/) |
| 2 | Ghackets mit Hörnli und Apfelmus | 4 | [Reference](https://www.bettybossi.ch/de/rezepte/kategorie/schweizer-rezeptklassiker/) |
| 3 | Zürcher Geschnetzeltes mit Rösti | 4 | [Reference](https://www.bettybossi.ch/de/rezepte/kategorie/schweizer-rezeptklassiker/) |
| 4 | Rösti mit Spiegelei | 4 | [Reference](https://www.bettybossi.ch/de/rezepte/kategorie/schweizer-rezeptklassiker/) |
| 5 | Bratwurst an Zwiebelsauce mit Rösti | 4 | [Reference](https://www.bettybossi.ch/de/rezepte/kategorie/schweizer-rezeptklassiker/) |
| 6 | Schweizer Cordon bleu mit Kartoffeln | 4 | [Reference](https://www.bettybossi.ch/de/rezepte/kategorie/schweizer-rezeptklassiker/) |
| 7 | Riz Casimir | 4 | [Reference](https://www.bettybossi.ch/de/rezepte/kategorie/schweizer-rezeptklassiker/) |
| 8 | Hackbraten mit Kartoffelstock | 4 | [Reference](https://www.bettybossi.ch/de/rezepte/kategorie/schweizer-rezeptklassiker/) |
| 9 | Käsewähe | 4 | [Reference](https://www.bettybossi.ch/de/rezepte/kategorie/schweizer-rezeptklassiker/) |
| 10 | Spinatwähe | 4 | [Reference](https://www.bettybossi.ch/de/rezepte/kategorie/schweizer-rezeptklassiker/) |
| 11 | Walliser Cholera | 4 | [Reference](https://www.bettybossi.ch/de/rezepte/rezept/cholera-10003022/) |
| 12 | Capuns mit Salsiz | 4 | [Reference](https://www.bettybossi.ch/de/rezepte/kategorie/schweizer-rezeptklassiker/) |
| 13 | Pizokel mit Gemüse und Bergkäse | 4 | [Reference](https://www.bettybossi.ch/de/rezepte/kategorie/schweizer-rezeptklassiker/) |
| 14 | Bündner Gerstensuppe | 4 | [Reference](https://www.bettybossi.ch/de/rezepte/kategorie/schweizer-rezeptklassiker/) |
| 15 | Papet vaudois mit Saucisson | 4 | [Reference](https://www.bettybossi.ch/de/rezepte/rezept/papet-vaudois-10004245/) |
| 16 | Tessiner Safranrisotto | 4 | [Reference](https://www.bettybossi.ch/de/rezepte/rezept/risotto-milanese-safranrisotto-10001854/) |
| 17 | Polenta mit Pilzragout | 4 | [Reference](https://www.bettybossi.ch/de/rezepte/kategorie/schweizer-rezeptklassiker/) |
| 18 | Fondue moitié-moitié | 4 | [Reference](https://www.bettybossi.ch/de/rezepte/kategorie/schweizer-rezeptklassiker/) |
| 19 | Raclette mit Gschwellti | 4 | [Reference](https://www.bettybossi.ch/de/rezepte/kategorie/schweizer-rezeptklassiker/) |
| 20 | Basler Mehlsuppe | 4 | [Reference](https://www.bettybossi.ch/de/rezepte/rezept/basler-mehlsuppe-10003127/) |
| 21 | Birchermüesli | 4 | [Reference](https://www.bettybossi.ch/de/rezepte/kategorie/schweizer-rezeptklassiker/) |
| 22 | Butterzopf | 12 | [Reference](https://www.bettybossi.ch/de/magazin/artikel/fur-mehr-brotgenuss/) |
| 23 | Apfelwähe | 8 | [Reference](https://www.bettybossi.ch/de/rezepte/kategorie/schweizer-rezeptklassiker/) |
| 24 | Aargauer Rüeblitorte | 12 | [Reference](https://www.bettybossi.ch/de/rezepte/kategorie/schweizer-rezeptklassiker/) |
| 25 | Bündner Nusstorte | 12 | [Reference](https://www.bettybossi.ch/de/rezepte/kategorie/schweizer-rezeptklassiker/) |
| 26 | Berner Platte | 4 | [Reference](https://www.bettybossi.ch/de/rezepte/kategorie/schweizer-rezeptklassiker/) |
| 27 | Luzerner Chügelipastete | 4 | [Reference](https://www.bettybossi.ch/de/rezepte/kategorie/schweizer-rezeptklassiker/) |
| 28 | Suure Mocke mit Spätzli | 4 | [Reference](https://www.bettybossi.ch/de/rezepte/rezept/suure-mocke-10004957/) |
| 29 | Siedfleisch mit Bouillongemüse | 4 | [Reference](https://www.bettybossi.ch/de/rezepte/kategorie/schweizer-rezeptklassiker/) |
| 30 | Fleischvögel mit Kartoffelstock | 4 | [Reference](https://www.bettybossi.ch/de/rezepte/kategorie/schweizer-rezeptklassiker/) |
| 31 | Eglifilets nach Müllerinart | 4 | [Reference](https://www.bettybossi.ch/de/rezepte/kategorie/schweizer-rezeptklassiker/) |
| 32 | Felchenfilets an Weissweinsauce | 4 | [Reference](https://www.bettybossi.ch/de/rezepte/kategorie/schweizer-rezeptklassiker/) |
| 33 | Maluns mit Apfelmus | 4 | [Reference](https://www.bettybossi.ch/de/rezepte/kategorie/schweizer-rezeptklassiker/) |
| 34 | Plain in Pigna | 4 | [Reference](https://www.bettybossi.ch/de/rezepte/rezept/plain-in-pigna-10001392/) |
| 35 | Pizzoccheri aus dem Puschlav | 4 | [Reference](https://www.myswitzerland.com/de-ch/erlebnisse/essen-trinken/pizzoccheri/) |
| 36 | Glarner Schabzigerhörnli | 4 | [Reference](https://www.bettybossi.ch/de/rezepte/kategorie/schweizer-rezeptklassiker/) |
| 37 | Soupe de chalet (Freiburger Hüttensuppe) | 4 | [Reference](https://www.bettybossi.ch/de/rezepte/kategorie/schweizer-rezeptklassiker/) |
| 38 | Rheintaler Ribel mit Apfelmus | 4 | [Reference](https://www.bettybossi.ch/de/rezepte/rezept/rheintaler-ribel-10002387/) |
| 39 | St. Galler Brot | 12 | [Reference](https://www.bettybossi.ch/de/magazin/artikel/fur-mehr-brotgenuss/) |
| 40 | Tessiner Brot | 12 | [Reference](https://www.bettybossi.ch/de/magazin/artikel/fur-mehr-brotgenuss/) |
| 41 | Cuchaule (Freiburger Safranbrot) | 12 | [Reference](https://www.bettybossi.ch/de/magazin/artikel/fur-mehr-brotgenuss/) |
| 42 | Walliser Roggenbrot | 14 | [Reference](https://www.bettybossi.ch/de/magazin/artikel/fur-mehr-brotgenuss/) |
| 43 | Grittibänz | 4 | [Reference](https://www.bettybossi.ch/de/magazin/artikel/fur-mehr-brotgenuss/) |
| 44 | Zuger Kirschtorte | 12 | [Reference](https://www.bettybossi.ch/de/rezepte/kategorie/schweizer-rezeptklassiker/) |
| 45 | Glarner Pastete | 10 | [Reference](https://www.bettybossi.ch/de/rezepte/kategorie/schweizer-rezeptklassiker/) |
| 46 | Basler Läckerli | 20 | [Reference](https://www.bettybossi.ch/de/rezepte/kategorie/schweizer-rezeptklassiker/) |
| 47 | Vermicelles | 4 | [Reference](https://www.bettybossi.ch/de/rezepte/kategorie/schweizer-rezeptklassiker/) |
| 48 | Meringues mit Doppelrahm | 4 | [Reference](https://www.bettybossi.ch/de/rezepte/kategorie/schweizer-rezeptklassiker/) |
| 49 | Torta di pane (Tessiner Brotkuchen) | 12 | [Reference](https://www.bettybossi.ch/de/rezepte/rezept/torta-di-pane-10010391/) |
| 50 | Murtner Nidelkuchen | 10 | [Reference](https://fribourg.ch/de/regionmurtensee/unsere-regionalen-rezepte/) |

## Ownership and persistence

`lib/recipe-catalog/swiss-starter-catalog.json` is the shipped version 1 catalog;
recipe and ingredient IDs are permanent identities. Changing a label does not change its ID.
Bump catalog/template versions for content releases; new ingredients with different semantics
need new IDs. Do not infer identity from display names. Retain identities from old versions.

`GET /api/planning/starter-recipes` returns the catalog plus household-local imports, ingredient
links and available ingredients. `POST` accepts `catalog_version`, distinct `template_ids`, and
explicit `resolutions` (an existing ingredient UUID plus `expected_revision`, or a new name).
The API rejects unexpected fields, foreign IDs, stale catalog versions and incompatible units.
Responses are private/no-store. Authentication/module access precede lazy backend loading;
mutations use the existing CSRF/session-revision and household transaction boundary.

Planning migration v6 adds only `planning_starter_recipe_imports` and
`planning_starter_ingredient_links`, with forced restrictive RLS, composite household references
and ownership/purge/role inventories. Historical migration payloads and checksums are unchanged.
The existing household Planning advisory lock serializes the full import with other mutations.
All recipes, ingredients and provenance commit or roll back together. Uniqueness is by household
and template ID, independent of template version. The importer never writes Pantry, planned
meals, procurement runs or shopping lists. Normal planning/preview/confirmation happens later.

## Verification and acceptance

Automated content checks cover the exact approved titles, permanent ID uniqueness, all existing
recipe validation rules, complete ingredient references, positive quantities, manual notes and
fractional scaling. Real PostgreSQL tests cover all-50 import, concurrent/repeated imports,
archive/edit preservation, identity reuse after renaming, explicit conflicts, stale/foreign IDs,
atomic rollback, forced RLS, role provisioning, additive migration preservation/drift and purge.
An imported Rösti recipe is planned for 1.5 servings and confirmed via the existing shopping
flow: 375 g potatoes and 2 purchased eggs (1.5 exact egg demand).

UI tests cover lazy loading, full/subset selection, conflict choices, archived-copy disabling,
closed draft retention, refresh/retry and cancellation/ignored late results after a household
switch. Isolated Keycloak/PostgreSQL browser acceptance covers the all-50 flow, keyboard Escape
and focus restoration, editable/archivable copies and scaled meal planning on desktop/light and
mobile/dark. The domain HTTP inventory includes both new methods.

On 2026-10-25 the user accepted the locally tested functions and explicitly requested
a PR. That functional approval includes the starter catalog and supersedes the earlier
pending user-acceptance status. It does not establish a cook-through or taste validation
of every recipe, or physical Android/WebView acceptance. See the consolidated
[acceptance and upgrade handover](planning-acceptance.md) for evidence and remaining limits.
