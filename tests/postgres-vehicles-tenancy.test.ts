import { readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
const env = vi.hoisted(() => {
  const root = `/tmp/monura-vehicles-tenancy-${process.pid}-${Date.now()}`;
  const previous = process.env.MONURA_UPLOAD_ROOT;
  process.env.MONURA_UPLOAD_ROOT = root;
  process.env.MONURA_VEHICLE_OCR_URL = "https://ocr.fixture.invalid";
  return { root, previous };
});
import { seedVehicle } from "./helpers/vehicles-household-seed";
import * as v from "@/lib/server/modules/vehicles/service";
import { queryHouseholdDatabase, registerHouseholdEffects, withHouseholdOperation, type HouseholdContext } from "@/lib/server/households/context";
import { getDatabasePool } from "@/lib/server/db";
import { readVehicleFile, deleteVehicleFilesAfterCommit, type VehicleStoredFile } from "@/lib/server/modules/vehicles/document-storage";
import { VEHICLES_OWNED_TABLES } from "@/lib/server/modules/vehicles/migrations";
import { createSession, getActiveSession, removeSession, selectSessionHousehold } from "@/lib/server/auth";
import { KEYCLOAK_REDIRECT_URI } from "@/lib/server/config";
import { GET as listRoute, POST as createRoute } from "@/app/api/vehicles/route";
import { POST as uploadRoute } from "@/app/api/vehicles/[id]/documents/route";
import { GET as fileRoute } from "@/app/api/vehicles/[id]/documents/[documentId]/file/route";
import { POST as ocrRoute } from "@/app/api/vehicles/[id]/ocr-drafts/route";
import { POST as confirmRoute } from "@/app/api/vehicles/[id]/ocr-drafts/[draftId]/confirm/route";
import { postgresPantryPlanningFixture } from "./helpers/postgres-pantry-planning-fixture";

const date = "2026-07-10", origin = new URL(KEYCLOAK_REDIRECT_URI).origin;
const review = { provider: "Garage", occurred_on: date, description: "Reviewed service", items: [{ description: "Oil", cost: 10 }] };
const event = { event_type: "service", occurred_on: date, description: "Service", next_due_on: "2027-07-10", items: [{ description: "Labour", cost: 20 }] };
const lease = { contract_start: "2026-01-01", contract_end: "2026-12-31", rate: 100, payment_interval: "monthly", distance_limit_type: "total", distance_limit_km: 10000, start_odometer_km: 1000 };
const pdf = () => new File(["%PDF-1.7\nprivate fixture"], "invoice.pdf", { type: "application/pdf" });

(process.env.MONURA_TEST_DATABASE_URL ? describe.sequential : describe.skip)("Vehicles household isolation, files and OCR on PostgreSQL", () => {
  let f: Awaited<ReturnType<typeof postgresPantryPlanningFixture>>;
  const sessions: string[] = [];
  beforeAll(async () => { f = await postgresPantryPlanningFixture(["vehicles"]); });
  beforeEach(async () => { vi.unstubAllGlobals(); for (const id of sessions.splice(0)) removeSession(id); await f.reset(); await rm(env.root, { recursive: true, force: true }); });
  afterAll(async () => { vi.unstubAllGlobals(); for (const id of sessions) removeSession(id); await f?.close(); await rm(env.root, { recursive: true, force: true });
    if (env.previous === undefined) delete process.env.MONURA_UPLOAD_ROOT; else process.env.MONURA_UPLOAD_ROOT = env.previous;
    delete process.env.MONURA_VEHICLE_OCR_URL;
  });
  const run = <T>(h: string, work: (c: HouseholdContext) => Promise<T>) => f.run(h, "vehicles", work);
  const seed = (h: string, name = "Same car") => run(h, c => seedVehicle(c, name));
  async function login(h = f.a) {
    const id = await createSession({ access_token: "synthetic-access", refresh_token: "synthetic-refresh", expires_in: 3600, refresh_expires_in: 7200 },
      { username: "both", displayName: "Both", email: "fixture@example.invalid" }, { issuer: f.issuer, subject: "both" }, "synthetic-nonce");
    sessions.push(id); await selectSessionHousehold(id, h, (await getActiveSession(id)).session!.revision); return id;
  }
  async function request(id: string, url: string, method = "GET", body?: unknown, extra: Record<string, string> = {}) {
    const session = (await getActiveSession(id)).session!;
    return new NextRequest(`${origin}${url}`, { method, headers: { cookie: `monura_session=${id}`, origin,
      "X-Monura-Context": session.revision, "X-Monura-CSRF": session.csrfToken,
      ...(body instanceof FormData ? {} : { "content-type": "application/json" }), ...extra },
      ...(body === undefined ? {} : { body: body instanceof FormData ? body : JSON.stringify(body) }) });
  }
  const params = (id: number, documentId?: number, draftId?: number) => ({ params: Promise.resolve({ id: String(id), documentId: String(documentId), draftId: String(draftId) }) });
  const metadata = async (id: number) => (await f.pool.query<VehicleStoredFile>("SELECT household_id, storage_name, storage_layout FROM vehicle_documents WHERE id=$1", [id])).rows[0];
  const location = (m: VehicleStoredFile) => path.join(env.root, "vehicles", ...(m.storage_layout === "legacy" ? [] : [m.household_id]), m.storage_name);

  it("isolates all sixteen tables and fleet histories; deleting A leaves B and its file intact", async () => {
    const a = await seed(f.a), b = await seed(f.b);
    const bFile = await metadata(b.documentId), bBytes = await readFile(location(bFile));
    const before = await run(f.b, c => v.getVehicleFleetSummary(c));
    await run(f.a, async c => {
      for (const table of VEHICLES_OWNED_TABLES) {
        const rows = (await queryHouseholdDatabase(c, "vehicles", `SELECT household_id FROM ${table}`)).rows;
        expect(rows.length, table).toBeGreaterThan(0); expect(rows.every(row => row.household_id === f.a), table).toBe(true);
      }
      expect((await v.getVehicleFleetSummary(c)).entries.map(e => e.vehicleId)).toEqual([a.vehicle.id]);
      await v.deleteVehicleDocument(c, a.vehicle.id, a.documentId);
      expect((await v.getVehicleDocuments(c, a.vehicle.id))!.vignettes[0].documentId).toBeNull();
      await v.deleteVehicle(c, a.vehicle.id);
    });
    expect(await run(f.b, c => v.getVehicleFleetSummary(c))).toEqual(before);
    expect(await readFile(location(bFile))).toEqual(bBytes);
    expect((await run(f.b, c => v.getVehicleEvents(c, b.vehicle.id)))!.entries[0].documentId).toBe(b.documentId);
  });

  it("treats foreign and mixed nested IDs as absent across every service family", async () => {
    const a = await seed(f.a), b = await seed(f.b);
    await run(f.a, async c => {
      for (const id of [b.vehicle.id, a.vehicle.id]) {
        expect(await v.getVehicleDocumentFile(c, id, b.documentId)).toBeNull();
        expect(await v.updateVehicleDocument(c, id, b.documentId, { document_type: "invoice", title: "Foreign", notes: "" })).toBeNull();
        expect(await v.deleteVehicleDocument(c, id, b.documentId)).toBe(false);
        expect(await v.deleteVehicleEnergyEntry(c, id, b.energyId)).toBe(false);
        expect(await v.deleteVehicleMileageEntry(c, id, b.mileageId)).toBe(false);
        expect(await v.deleteVehicleEvent(c, id, b.eventId)).toBe(false);
        expect(await v.deleteVehicleTireSet(c, id, b.tireId)).toBe(false);
        expect(await v.deleteVehicleVignette(c, id, b.vignetteId)).toBe(false);
        expect(await v.updateVehicleOcrDraft(c, id, b.draftId, review)).toBeNull();
        expect(await v.confirmVehicleOcrDraft(c, id, b.draftId)).toBeNull();
        expect(await v.createVehicleOcrDraft(c, id, { document_id: b.documentId, target_event_type: "service", raw_text: "Foreign" })).toBeNull();
      }
      expect(await v.getVehicle(c, b.vehicle.id)).toBeNull();
      expect(await v.updateVehicle(c, b.vehicle.id, { name: "Foreign" })).toBeNull();
      expect(await v.deleteVehicle(c, b.vehicle.id)).toBe(false);
      expect(await v.getVehicleLease(c, b.vehicle.id)).toBeNull();
      expect(await v.getVehicleTechnicalProfile(c, b.vehicle.id)).toBeNull();
    });
    for (const attempt of [
      (c: HouseholdContext) => v.createVehicleEvent(c, a.vehicle.id, { ...event, document_id: b.documentId }),
      (c: HouseholdContext) => v.upsertVehicleLease(c, a.vehicle.id, { ...lease, document_id: b.documentId }),
      (c: HouseholdContext) => v.createVehicleVignette(c, a.vehicle.id, { country: "CH", vignette_type: "Motorway", valid_from: date, valid_until: date, document_id: b.documentId }),
      (c: HouseholdContext) => v.createVehicle(c, { name: "Forged", vehicle_type: "car", household_id: f.b })
    ]) await expect(run<unknown>(f.a, attempt)).rejects.toThrow();
  });

  it("enforces every composite foreign key and household write even for maintenance", async () => {
    const a = await seed(f.a); await seed(f.b);
    await expect(run(f.a, c => queryHouseholdDatabase(c, "vehicles", "UPDATE vehicles SET household_id=$1 WHERE id=$2", [f.b, a.vehicle.id]))).rejects.toMatchObject({ code: "42501" });
    const refs = (await f.pool.query<{ child: string; parent: string; column_name: string }>(`SELECT child.relname AS child,parent.relname AS parent,a.attname AS column_name
      FROM pg_constraint k JOIN pg_class child ON child.oid=k.conrelid JOIN pg_class parent ON parent.oid=k.confrelid JOIN pg_namespace n ON n.oid=child.relnamespace
      JOIN pg_attribute a ON a.attrelid=child.oid AND a.attnum=k.conkey[2]
      WHERE n.nspname=current_schema() AND k.contype='f' AND array_length(k.conkey,1)=2 AND child.relname LIKE 'vehicle%'`)).rows;
    expect(refs).toHaveLength(20);
    for (const ref of refs) {
      const foreign = (await f.pool.query(`SELECT id FROM ${ref.parent} WHERE household_id=$1 LIMIT 1`, [f.b])).rows[0].id;
      await expect(f.pool.query(`UPDATE ${ref.child} SET ${ref.column_name}=$1 WHERE household_id=$2`, [foreign, f.a]), `${ref.child}.${ref.column_name}`).rejects.toMatchObject({ code: "23503" });
    }
  });

  it("requires explicit membership, household activation and module assignment, including admins", async () => {
    await seed(f.a); await seed(f.b);
    for (const [h, subject] of [[f.b, "a-only"], [f.a, "b-only"], [f.a, "admin"], [f.c, "planning-only"]])
      await expect(f.run(h, "vehicles", c => v.fetchVehicles(c), subject)).rejects.toThrow("Not found");
    await f.pool.query("UPDATE monura_household_modules SET is_enabled=FALSE WHERE household_id=$1 AND module_id='vehicles'", [f.a]);
    await expect(run(f.a, c => v.fetchVehicles(c))).rejects.toThrow("Not found");
    expect(await run(f.b, c => v.fetchVehicles(c))).toHaveLength(1);
  });

  it("rolls back new uploads and deferred deletions with the outer SQL transaction", async () => {
    const a = await seed(f.a), before = await metadata(a.documentId), bytes = await readFile(location(before));
    const filesBefore = await readdir(path.dirname(location(before)));
    await expect(run(f.a, async c => { await v.createVehicleDocument(c, a.vehicle.id, { document_type: "invoice", title: "Rolled back" }, pdf()); throw new Error("abort upload"); })).rejects.toThrow("abort upload");
    expect(await readdir(path.dirname(location(before)))).toEqual(filesBefore);
    await f.pool.query("ALTER TABLE vehicle_documents ADD CONSTRAINT fixture_deferred_title UNIQUE (household_id, title) DEFERRABLE INITIALLY DEFERRED");
    // The INSERT succeeds; only outer COMMIT fails. Its new file must also disappear.
    await expect(run(f.a, c => v.createVehicleDocument(c, a.vehicle.id, { document_type: "invoice", title: "Same car" }, pdf()))).rejects.toMatchObject({ code: "23505" });
    expect(await readdir(path.dirname(location(before)))).toEqual(filesBefore);
    await expect(run(f.a, async c => { await v.deleteVehicleDocument(c, a.vehicle.id, a.documentId); throw new Error("abort delete"); })).rejects.toThrow("abort delete");
    expect(await readFile(location(before))).toEqual(bytes);
    expect(await run(f.a, c => v.getVehicleDocumentFile(c, a.vehicle.id, a.documentId))).not.toBeNull();
    await expect(run(f.a, async c => { await v.deleteVehicle(c, a.vehicle.id); throw new Error("abort cascade"); })).rejects.toThrow("abort cascade");
    expect(await readFile(location(before))).toEqual(bytes);
  });

  it("rejects escaped/forged file contexts, guessed legacy names, corruption and symlinks", async () => {
    const a = await seed(f.a), b = await seed(f.b), stored = await metadata(a.documentId), foreign = await metadata(b.documentId);
    const flatForeign = path.join(env.root, "vehicles", foreign.storage_name);
    await rename(location(foreign), flatForeign);
    await f.pool.query("UPDATE vehicle_documents SET storage_layout='legacy' WHERE id=$1", [b.documentId]);
    foreign.storage_layout = "legacy";
    const escaped = await run(f.a, async c => c);
    await expect(readVehicleFile(escaped, stored)).rejects.toThrow();
    await expect(readVehicleFile({ ...escaped }, stored)).rejects.toThrow();
    // Even supplying A's owner field with B's guessed flat key cannot authorize it.
    await expect(run(f.a, c => readVehicleFile(c, { ...foreign, household_id: f.a, storage_layout: "legacy" }))).rejects.toThrow();
    await expect(run(f.a, c => deleteVehicleFilesAfterCommit(c, [{ ...foreign, household_id: f.a, storage_layout: "legacy" }]))).rejects.toThrow();
    await writeFile(location(stored), "changed");
    await expect(run(f.a, c => v.getVehicleDocumentFile(c, a.vehicle.id, a.documentId))).rejects.toThrow(/integrity/i);
    await rm(location(stored)); await symlink(location(foreign), location(stored));
    await expect(run(f.a, c => v.getVehicleDocumentFile(c, a.vehicle.id, a.documentId))).rejects.toThrow();
    await rm(location(stored));
    const directory = path.dirname(location(stored));
    await rename(directory, directory + "-saved"); await symlink(path.dirname(location(foreign)), directory);
    await expect(run(f.a, c => v.getVehicleDocumentFile(c, a.vehicle.id, a.documentId))).rejects.toThrow(/symbolic link/);
  });

  it("drains admitted non-SQL work and rolls back swallowed failures", async () => {
    let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
    let entered!: () => void; const entry = new Promise<void>(resolve => { entered = resolve; });
    let completed = false;
    const work = run(f.a, async c => { void withHouseholdOperation(c, "vehicles", async () => { entered(); await gate; completed = true; }); return "done"; });
    await entry; let committed = false; void work.then(() => { committed = true; });
    await Promise.resolve(); expect(committed).toBe(false); release(); expect(await work).toBe("done"); expect(completed).toBe(true);
    await expect(run(f.a, async c => {
      await v.createVehicle(c, { name: "Should roll back", vehicle_type: "car" });
      await withHouseholdOperation(c, "vehicles", async () => { throw new Error("file failed"); }).catch(() => {});
    })).rejects.toThrow("file failed");
    expect(await run(f.a, c => v.fetchVehicles(c))).toEqual([]);
    let blocked = 0;
    const cleanup = async () => { try { getDatabasePool(); } catch { blocked++; } };
    await run(f.a, async c => { registerHouseholdEffects(c, "vehicles", { commit: cleanup }); });
    await expect(run(f.a, async c => {
      registerHouseholdEffects(c, "vehicles", { rollback: cleanup }); throw new Error("abort cleanup");
    })).rejects.toThrow("abort cleanup");
    expect(blocked).toBe(2);
  });

  it("confirms OCR once concurrently, rejects invalid review without costs and preserves B", async () => {
    const a = await seed(f.a), b = await seed(f.b), before = await run(f.b, c => v.getVehicleFleetSummary(c));
    await run(f.a, c => v.updateVehicleOcrDraft(c, a.vehicle.id, a.draftId, { ...review, occurred_on: "" }));
    const cost = await run(f.a, c => v.getVehicleCostSummary(c, a.vehicle.id));
    await expect(run(f.a, c => v.confirmVehicleOcrDraft(c, a.vehicle.id, a.draftId))).rejects.toThrow();
    expect(await run(f.a, c => v.getVehicleCostSummary(c, a.vehicle.id))).toEqual(cost);
    await run(f.a, c => v.updateVehicleOcrDraft(c, a.vehicle.id, a.draftId, review));
    const outcomes = await Promise.all(Array.from({ length: 4 }, () => run(f.a, c => v.confirmVehicleOcrDraft(c, a.vehicle.id, a.draftId))));
    expect(outcomes.filter(Boolean)).toHaveLength(1);
    expect((await run(f.a, c => v.getVehicleEvents(c, a.vehicle.id)))!.entries).toHaveLength(2);
    expect(await run(f.b, c => v.getVehicleFleetSummary(c))).toEqual(before);
    expect(await run(f.b, c => v.confirmVehicleOcrDraft(c, b.vehicle.id, a.draftId))).toBeNull();
  });

  it("protects direct downloads and HTTP writes with private responses, context revision and CSRF", async () => {
    const a = await seed(f.a, "A private"), b = await seed(f.b, "B private"), id = await login();
    const file = await fileRoute(await request(id, "/api/vehicles/file"), params(a.vehicle.id, a.documentId));
    expect(file.status).toBe(200); expect(file.headers.get("cache-control")).toBe("private, no-store"); expect(file.headers.get("vary")).toBe("Cookie");
    expect(await file.text()).toBe("%PDF-1.7\nprivate fixture");
    for (const vehicleId of [a.vehicle.id, b.vehicle.id]) expect((await fileRoute(await request(id, "/api/vehicles/file"), params(vehicleId, b.documentId))).status).toBe(404);
    expect((await createRoute(await request(id, "/api/vehicles", "POST", { name: "No CSRF", vehicle_type: "car" }, { "X-Monura-CSRF": "forged" }))).status).toBe(403);
    const stale = await request(id, "/api/vehicles", "POST", { name: "Stale", vehicle_type: "car" });
    await selectSessionHousehold(id, f.b, (await getActiveSession(id)).session!.revision);
    expect((await createRoute(stale)).status).toBe(409);
    const list = await listRoute(await request(id, "/api/vehicles")); const text = await list.text(); expect(text).toContain("B private"); expect(text).not.toContain("A private");
    expect((await confirmRoute(await request(id, "/api/vehicles/confirm", "POST"), params(b.vehicle.id, undefined, a.draftId))).status).toBe(404);
  });

  it("keeps an admitted upload in its original household when selection changes during body parsing", async () => {
    const a = await seed(f.a), b = await seed(f.b), id = await login();
    const form = new FormData(); form.set("file", pdf()); form.set("title", "Captured A"); form.set("document_type", "invoice");
    const req = await request(id, "/api/vehicles/upload", "POST", form);
    let release!: () => void, entered!: () => void; const gate = new Promise<void>(resolve => { release = resolve; }), entry = new Promise<void>(resolve => { entered = resolve; });
    const parse = req.formData.bind(req); req.formData = async () => { entered(); await gate; return parse(); };
    const pending = uploadRoute(req, params(a.vehicle.id));
    await entry;
    try { await selectSessionHousehold(id, f.b, (await getActiveSession(id)).session!.revision); } finally { release(); }
    expect((await pending).status).toBe(201);
    expect((await run(f.a, c => v.getVehicleDocuments(c, a.vehicle.id)))!.documents).toHaveLength(2);
    expect((await run(f.b, c => v.getVehicleDocuments(c, b.vehicle.id)))!.documents).toHaveLength(1);
  });

  it("keeps late external OCR in its captured household and rejects confirmation with the switched session", async () => {
    const a = await seed(f.a), b = await seed(f.b), id = await login();
    await run(f.a, c => v.deleteVehicleOcrDraft(c, a.vehicle.id, a.draftId));
    let release!: () => void, entered!: () => void; const gate = new Promise<void>(resolve => { release = resolve; }), entry = new Promise<void>(resolve => { entered = resolve; });
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => { expect(await ((init.body as FormData).get("file") as File).text()).toBe("%PDF-1.7\nprivate fixture"); entered(); await gate; return Response.json({ text: "Garage\n10.07.2026\nOil 10.00\nTotal 10.00" }); }));
    const pending = ocrRoute(await request(id, "/api/vehicles/ocr", "POST", { document_id: a.documentId, target_event_type: "service", raw_text: "" }), params(a.vehicle.id));
    await entry;
    try { await selectSessionHousehold(id, f.b, (await getActiveSession(id)).session!.revision); } finally { release(); }
    expect((await pending).status).toBe(201);
    const drafts = await run(f.a, c => v.getVehicleOcrDrafts(c, a.vehicle.id)); expect(drafts!.drafts).toHaveLength(1);
    expect((await confirmRoute(await request(id, "/api/vehicles/confirm", "POST"), params(a.vehicle.id, undefined, drafts!.drafts[0].id))).status).toBe(404);
    expect((await run(f.b, c => v.getVehicleOcrDrafts(c, b.vehicle.id)))!.drafts).toHaveLength(1);
  });
});
