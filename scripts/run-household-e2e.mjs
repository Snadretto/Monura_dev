import { spawn } from "node:child_process";
import { randomUUID, createHash } from "node:crypto";
import { createServer } from "node:net";
import { mkdir, mkdtemp, writeFile, open, readFile, readdir, rm, chmod } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

// Discard inherited application settings; generate explicit disposable connections,
// identities and uploads rather than selecting any existing installation.
const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
const serveOnly = args[0] === "--serve";
const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !/^(MONURA_|KEYCLOAK_|KC_|PG|DATABASE_URL|NODE_ENV|PORT$)/.test(key)));
const runId = randomUUID();
const suffix = runId.slice(0, 8);
const containers = [];
let server;
let browser;
let cleaning;

async function command(program, args, env = environment, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { cwd: root, env, stdio: ["ignore", "pipe", "pipe"], ...options });
    let output = "";
    child.stdout?.on("data", chunk => { output += chunk; });
    child.stderr?.on("data", chunk => { output += chunk; });
    child.once("error", reject);
    child.once("close", code => code === 0 ? resolve(output.trim()) : reject(new Error(`${program} ${args[0]} failed (${code}): ${output}`)));
  });
}

async function freePort() {
  const listener = createServer();
  await new Promise((resolve, reject) => { listener.once("error", reject); listener.listen(0, "127.0.0.1", resolve); });
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  return port;
}

async function waitFor(url, child, timeout = 120_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (child && child.exitCode !== null) throw new Error("Acceptance server exited; inspect its private log.");
    try { if ((await fetch(url, { signal: AbortSignal.timeout(3000) })).ok) return; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error(`Acceptance service did not become ready: ${url}`);
}

async function stop(child) {
  if (!child || child.exitCode !== null) return;
  const closed = new Promise(resolve => child.once("close", resolve));
  // Next dev has a child process; terminate the dedicated process group as well.
  try { process.kill(-child.pid, "SIGTERM"); } catch { child.kill("SIGTERM"); }
  const timer = setTimeout(() => { try { process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); } }, 5000);
  await closed;
  clearTimeout(timer);
}

function cleanup() {
  return cleaning ??= (async () => {
    await stop(browser);
    await stop(server);
    for (const name of containers.reverse()) {
      try {
        const owner = await command("docker", ["inspect", "--format", '{{index .Config.Labels "monura.acceptance.run"}}', name]);
        if (owner !== runId) throw new Error(`Refusing to remove a container not owned by this acceptance run: ${name}`);
        await command("docker", ["rm", "--force", "--volumes", name]);
      } catch (error) { console.error(error.message); process.exitCode = 1; }
    }
  })();
}
let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => {
  // A terminal and npm can both forward the same interruption. Keep handling
  // duplicate signals while asynchronous container cleanup is still running.
  if (stopping) return;
  stopping = true;
  void cleanup().finally(() => process.exit(signal === "SIGINT" ? 130 : 143));
});

try {
  if (serveOnly && args.length !== 1) throw new Error("acceptance:serve does not accept browser test arguments.");
  if (Number(process.versions.node.split(".")[0]) !== 24) throw new Error("Household acceptance requires Node 24.");
  await command("docker", ["info", "--format", "{{.ServerVersion}}"]);
  await mkdir(path.join(root, "data"), { recursive: true });
  const artifacts = await mkdtemp(path.join(root, "data", "household-e2e-"));
  console.log(`Private synthetic acceptance artifacts: ${path.relative(root, artifacts)}`);
  const appPort = await freePort(), authPort = await freePort();
  const baseURL = `http://127.0.0.1:${appPort}`, authURL = `http://127.0.0.1:${authPort}`;
  const realm = `monura-e2e-${suffix}`, password = randomUUID(), directorySecret = randomUUID(), userAdminSecret = randomUUID();
  const users = Object.fromEntries(["a-only", "b-only", "both", "outsider", "admin", "empty"].map(name =>
    [name, { subject: randomUUID(), username: `e2e-${name}`, password }]));
  const households = { a: randomUUID(), b: randomUUID(), empty: randomUUID() };
  const realmFile = path.join(artifacts, "realm.json");
  await writeFile(realmFile, JSON.stringify({
    realm, enabled: true, sslRequired: "none", registrationAllowed: false,
    accessTokenLifespan: 300, ssoSessionIdleTimeout: 900,
    clients: [
      { clientId: "monura-web", enabled: true, publicClient: true, standardFlowEnabled: true,
        directAccessGrantsEnabled: false, redirectUris: [`${baseURL}/auth/callback`], webOrigins: [baseURL],
        attributes: { "pkce.code.challenge.method": "S256", "post.logout.redirect.uris": `${baseURL}/*` } },
      { clientId: "monura-directory", enabled: true, publicClient: false, secret: directorySecret,
        serviceAccountsEnabled: true, standardFlowEnabled: false, directAccessGrantsEnabled: false },
      { clientId: "monura-user-admin", enabled: true, publicClient: false, secret: userAdminSecret,
        serviceAccountsEnabled: true, standardFlowEnabled: false, directAccessGrantsEnabled: false }
    ],
    users: [
      ...Object.values(users).map(user => ({ id: user.subject, username: user.username, enabled: true,
        emailVerified: true, email: `${user.username}@example.invalid`, firstName: user.username, lastName: "Synthetic",
        credentials: [{ type: "password", value: password, temporary: false }] })),
      { username: "service-account-monura-directory", enabled: true, serviceAccountClientId: "monura-directory",
        clientRoles: { "realm-management": ["query-users", "view-users"] } },
      { username: "service-account-monura-user-admin", enabled: true, serviceAccountClientId: "monura-user-admin",
        clientRoles: { "realm-management": ["manage-users"] } }
    ]
  }), { mode: 0o644 }); // The container reads only this individual synthetic fixture file.
  const postgres = `monura-e2e-pg-${suffix}`, keycloak = `monura-e2e-kc-${suffix}`;
  containers.push(postgres);
  await command("docker", ["run", "--rm", "--detach", "--name", postgres, "--publish", "127.0.0.1::5432",
    "--publish", `127.0.0.1:${authPort}:8080`,
    "--label", `monura.acceptance.run=${runId}`,
    "--env", "POSTGRES_DB=monura_e2e", "--env", "POSTGRES_USER=monura_e2e", "--env", `POSTGRES_PASSWORD=${password}`,
    "postgres:16-alpine"]);
  const mapping = await command("docker", ["port", postgres, "5432/tcp"]);
  const dbPort = Number(mapping.split(":").at(-1));
  let ready = false;
  for (let i = 0; i < 60 && !ready; i++) {
    // The image's temporary initialization server accepts Unix sockets, then stops.
    // TCP becomes available only on the final server, after initialization finishes.
    try { await command("docker", ["exec", postgres, "pg_isready", "-h", "127.0.0.1", "-U", "monura_e2e", "-d", "monura_e2e"]); ready = true; }
    catch { await new Promise(resolve => setTimeout(resolve, 500)); }
  }
  if (!ready) throw new Error("Disposable PostgreSQL did not become ready.");
  await command("docker",["exec",postgres,"createdb","-U","monura_e2e","keycloak_e2e"]);
  containers.push(keycloak);
  const startKeycloak = async (importRealm = true) => command("docker", ["run", "--rm", "--detach", "--name", keycloak,
    "--network", `container:${postgres}`,
    "--label", `monura.acceptance.run=${runId}`,
    "--env", "KC_DB=postgres", "--env", "KC_DB_URL=jdbc:postgresql://127.0.0.1:5432/keycloak_e2e",
    "--env", "KC_DB_USERNAME=monura_e2e", "--env", "KC_DB_PASSWORD",
    "--mount", `type=bind,source=${realmFile},target=/opt/keycloak/data/import/realm.json,readonly`,
    "quay.io/keycloak/keycloak:26.6.3", "start-dev", ...(importRealm ? ["--import-realm"] : []), "--hostname-strict=false"],
    {...environment,KC_DB_PASSWORD:password});
  await startKeycloak();
  await waitFor(`${authURL}/realms/${realm}/.well-known/openid-configuration`);
  const fixtureFile = path.join(artifacts, "fixture.json");
  await writeFile(fixtureFile, JSON.stringify({ users, households, baseURL, authURL, realm }), { mode: 0o600 });
  const testEnvironment = { ...environment,
    MONURA_DB_DSN: `postgresql://monura_e2e:${password}@127.0.0.1:${dbPort}/monura_e2e?sslmode=disable`,
    MONURA_DB_SSLMODE: "disable", MONURA_HOUSEHOLD_DB_ROLE: `monura_e2e_${suffix}`,
    MONURA_ENABLED_MODULES: "pantry,planning,budget,vehicles,recipes",
    MONURA_UPLOAD_ROOT: path.join(artifacts, "uploads"), MONURA_KEYCLOAK_URL: authURL,
    MONURA_KEYCLOAK_INTERNAL_URL: authURL, MONURA_KEYCLOAK_REALM: realm, MONURA_KEYCLOAK_CLIENT_ID: "monura-web",
    MONURA_KEYCLOAK_REDIRECT_URI: `${baseURL}/auth/callback`,
    MONURA_KEYCLOAK_DIRECTORY_CLIENT_ID: "monura-directory", MONURA_KEYCLOAK_DIRECTORY_CLIENT_SECRET: directorySecret,
    MONURA_KEYCLOAK_USER_ADMIN_CLIENT_ID: "monura-user-admin", MONURA_KEYCLOAK_USER_ADMIN_CLIENT_SECRET: userAdminSecret,
    MONURA_VEHICLE_OCR_URL: "", MONURA_VEHICLE_OCR_TOKEN: "",
    MONURA_E2E_FIXTURE: fixtureFile, MONURA_E2E_BASE_URL: baseURL, MONURA_E2E_ARTIFACTS: artifacts,
    NEXT_TELEMETRY_DISABLED: "1"
  };
  // The explicitly supplied environment wins over local Next dotenv files.
  const seed = path.join(artifacts, "seed.mjs");
  await build({ entryPoints: [path.join(root, "tests/e2e/seed.ts")], outfile: seed,
    bundle: true, format: "esm", platform: "node", target: "node24", packages: "external", logLevel: "silent" });
  await command(process.execPath, [seed], testEnvironment);
  async function startApplication(logName, runtimeEnvironment = testEnvironment) {
    const log=await open(path.join(artifacts,logName),"w",0o600);
    server=spawn(process.execPath,["node_modules/next/dist/bin/next","dev","--hostname","127.0.0.1","--port",String(appPort)],{
      cwd:root,env:{...runtimeEnvironment,NODE_ENV:"development",NODE_OPTIONS:[environment.NODE_OPTIONS,"--max-old-space-size=4096"].filter(Boolean).join(" ")},
      detached:true,stdio:["ignore",log.fd,log.fd]
    });
    await log.close(); await waitFor(`${baseURL}/login`,server);
  }
  async function checkApplication(logName) {
    const output=await readFile(path.join(artifacts,logName),"utf8");
    // Next dev can automatically restart its worker at 80% of the V8 heap limit.
    // Never hide a restart with request retries or count a lost session as success.
    const messages=output.split("\n").filter(line=>/approaching the used memory threshold|FATAL ERROR|heap out of memory|exited with code|exited with signal/i.test(line));
    if (messages.length || server.exitCode !== null || server.signalCode !== null) {
      console.error("Acceptance Next process:",JSON.stringify({exitCode:server.exitCode,signalCode:server.signalCode,heapMiB:4096}));
      for (const line of messages.slice(-10)) console.error(line.replace(/\/auth\/callback\?\S+/g,"/auth/callback?<redacted>"));
      throw new Error(`Acceptance server restarted or exited; inspect private ${logName}.`);
    }
  }
  await startApplication("next.log");
  if (serveOnly) {
    console.log(`Disposable manual acceptance: ${baseURL}`);
    console.log(`Synthetic login details (private): ${path.relative(root, fixtureFile)}`);
    console.log("Ctrl+C stops this workspace and removes only this run's test containers.");
    await new Promise(() => {});
  } else {
    // Independent browser projects retain the same database/realm, but start a
    // fresh app process. CI must not accumulate both projects' dev compiler heaps.
    const projects=args.length ? [null] : ["desktop-light","mobile-dark"], reports=[];
    let code=0;
    for (const [index,project] of projects.entries()) {
      const logName=index ? `next-${project}.log` : "next.log";
      if (index) { await stop(server); await startApplication(logName); }
      browser=spawn(process.execPath,["node_modules/@playwright/test/cli.js","test",...args,...(project ? [`--project=${project}`] : [])],{
        cwd:root,env:{...testEnvironment,...(project ? {MONURA_E2E_PROJECT:project} : {})},detached:true,stdio:"inherit"
      });
      code=await new Promise((resolve,reject)=>{browser.once("error",reject);browser.once("close",value=>resolve(value ?? 1));});
      await checkApplication(logName);
      if (project) reports.push(JSON.parse(await readFile(path.join(artifacts,`results-${project}.json`),"utf8")));
      if (code !== 0) break;
    }
    if (reports.length) {
      const stats={startTime:reports[0].stats.startTime,duration:0,expected:0,unexpected:0,flaky:0,skipped:0};
      for (const report of reports) for (const key of ["duration","expected","unexpected","flaky","skipped"]) stats[key]+=report.stats[key];
      // Each filtered run reports the complete configuration, including both projects.
      const config=reports[0].config;
      const errors=reports.flatMap(report=>report.errors);
      await writeFile(path.join(artifacts,"results.json"),JSON.stringify({config,suites:reports.flatMap(report=>report.suites),errors,stats},null,2),{mode:0o600});
      if (!stats.expected || stats.skipped || stats.flaky || stats.unexpected || errors.length) code=1;
      if (code === 0 && reports.length === projects.length) console.log(`Full primary acceptance: ${stats.expected} passed across ${reports.length} fresh app processes.`);
    }
    process.exitCode=code;
    if (code === 0 && args.length === 0) {
      // Full acceptance includes both real databases, protected files and private
      // configuration, followed by fresh OIDC login with no realm re-import/seed.
      const uploads=testEnvironment.MONURA_UPLOAD_ROOT;
      if (path.dirname(uploads) !== artifacts) throw new Error("Restore target is not owned by this acceptance run.");
      await mkdir(uploads,{recursive:true}); await writeFile(path.join(uploads,"synthetic-restore.txt"),"Synthetic protected restore fixture\n",{mode:0o600});
      const sha = value => createHash("sha256").update(value).digest("hex");
      async function uploadManifest(directory, prefix = "") {
        const rows=[];
        for (const entry of await readdir(directory,{withFileTypes:true})) {
          const relative=path.join(prefix,entry.name), file=path.join(directory,entry.name);
          if (entry.isDirectory()) rows.push(...await uploadManifest(file,relative));
          else if (entry.isFile()) rows.push({path:relative,sha256:sha(await readFile(file))});
          else throw new Error("Unexpected non-file in disposable upload archive.");
        }
        return rows.sort((a,b)=>a.path.localeCompare(b.path));
      }
      const fileManifest=await uploadManifest(uploads);
      await stop(server); await command("docker",["stop",keycloak]);
      const dumps=[];
      const dataHash = async database => sha((await command("docker",["exec",postgres,"pg_dump","-U","monura_e2e","--data-only","--inserts","--no-owner","--no-privileges",database])).replace(/^\\(?:un)?restrict .*$/gm,""));
      for (const database of ["monura_e2e","keycloak_e2e"]) {
        const sourceHash=await dataHash(database), archive=path.join(artifacts,`${database}.dump`);
        await command("docker",["exec",postgres,"pg_dump","-U","monura_e2e","-Fc","-f",`/tmp/${database}.dump`,database]);
        await command("docker",["cp",`${postgres}:/tmp/${database}.dump`,archive]); await chmod(archive,0o600);
        dumps.push({database,sourceHash,sha256:sha(await readFile(archive))});
      }
      const configuration=path.join(artifacts,"restore-configuration.json");
      await writeFile(configuration,JSON.stringify(Object.fromEntries(Object.entries(testEnvironment).filter(([key])=>key.startsWith("MONURA_")))),{mode:0o600});
      const configurationHash=sha(await readFile(configuration)), archive=path.join(artifacts,"protected-uploads.tar.gz");
      await command("tar",["-czf",archive,"-C",uploads,"."]); await chmod(archive,0o600);
      const uploadArchiveHash=sha(await readFile(archive));
      for (const dump of dumps) {
        if (sha(await readFile(path.join(artifacts,`${dump.database}.dump`))) !== dump.sha256) throw new Error("Disposable backup checksum mismatch.");
        await command("docker",["exec",postgres,"dropdb","--force","-U","monura_e2e",dump.database]);
        await command("docker",["exec",postgres,"createdb","-U","monura_e2e",dump.database]);
        await command("docker",["exec",postgres,"pg_restore","--exit-on-error","-U","monura_e2e","-d",dump.database,`/tmp/${dump.database}.dump`]);
        if (await dataHash(dump.database) !== dump.sourceHash) throw new Error(`Restored ${dump.database} data differs.`);
      }
      if (sha(await readFile(archive)) !== uploadArchiveHash || sha(await readFile(configuration)) !== configurationHash) throw new Error("Private configuration/upload backup changed.");
      await rm(uploads,{recursive:true}); await mkdir(uploads); await command("tar",["-xzf",archive,"-C",uploads]);
      if (JSON.stringify(await uploadManifest(uploads)) !== JSON.stringify(fileManifest)) throw new Error("Restored protected files differ.");
      const verify=path.join(artifacts,"module-maintenance.mjs");
      await build({entryPoints:[path.join(root,"scripts/module-maintenance.ts")],outfile:verify,bundle:true,format:"esm",platform:"node",target:"node24",packages:"external",logLevel:"silent"});
      const restoredEnvironment={...environment,...JSON.parse(await readFile(configuration,"utf8"))};
      await command(process.execPath,[verify,"verify"],restoredEnvironment);
      await startKeycloak(false); await waitFor(`${authURL}/realms/${realm}/.well-known/openid-configuration`);
      await startApplication("next-restored.log",restoredEnvironment);
      browser=spawn(process.execPath,["node_modules/@playwright/test/cli.js","test"],{cwd:root,env:{...restoredEnvironment,MONURA_E2E_RESTORE_CHECK:"1"},detached:true,stdio:"inherit"});
      const restoredCode=await new Promise((resolve,reject)=>{browser.once("error",reject);browser.once("close",resolve);});
      await checkApplication("next-restored.log");
      process.exitCode=restoredCode ?? 1;
      await writeFile(path.join(artifacts,"restore-manifest.json"),JSON.stringify({databases:dumps,configurationHash,uploadArchiveHash,protectedFiles:fileManifest.length,realmReimported:false,restoredBrowserPassed:restoredCode === 0},null,2),{mode:0o600});
      if (restoredCode === 0) console.log("Full disposable application/Keycloak PostgreSQL, protected-upload/config restore and fresh browser login passed.");
    }
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await cleanup();
}
