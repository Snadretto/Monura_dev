import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

type InstallerFixture = {
  root: string;
  installation: string;
  runtime: string;
  environmentFile: string;
  fakeBin: string;
  state: string;
};

const temporaryDirectories: string[] = [];

function bashExecutable(): string {
  if (process.env.MONURA_TEST_BASH) return process.env.MONURA_TEST_BASH;
  if (process.platform !== "win32") return "bash";

  const gitBash = "C:\\Program Files\\Git\\bin\\bash.exe";
  return fs.existsSync(gitBash) ? gitBash : "bash";
}

function bashPath(filePath: string): string {
  const normalized = filePath.replaceAll("\\", "/");
  if (process.platform !== "win32") return normalized;
  return normalized.replace(/^([A-Za-z]):/, (_match, drive: string) => `/${drive.toLowerCase()}`);
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\"'\"'`)}'`;
}

function makeExecutable(filePath: string, contents: string): void {
  fs.writeFileSync(filePath, contents, "utf8");
  fs.chmodSync(filePath, 0o755);
}

const FAKE_DOCKER = String.raw`#!/usr/bin/env bash
set -Eeuo pipefail

state="__D__{FAKE_STATE_DIR:?}"
events="__D__{state}/events.log"
database="__D__{state}/monura.db"
keycloak_database="__D__{state}/keycloak.db"

event() {
  printf '%s\n' "__D__*" >>"__D__{events}"
}

is_running() {
  [[ -f "__D__{state}/running-__D__1" ]]
}

set_running() {
  local service="__D__1"
  : >"__D__{state}/running-__D__{service}"
  if [[ "__D__{service}" == "monura" ]]; then
    printf '%s\n' "__D__{MONURA_ENABLED_MODULES:-}" >"__D__{state}/app-modules"
  fi
}

set_stopped() {
  rm -f -- "__D__{state}/running-__D__1"
}

verify_modules() {
  local failure=""
  local module_id
  local temporary

  if [[ -f "__D__{state}/fail-verify" ]]; then
    failure="__D__(<"__D__{state}/fail-verify")"
  fi
  if [[ "__D__{failure}" == "__D__{MONURA_ENABLED_MODULES:-}" ]]; then
    event "VERIFY_FAIL|__D__{MONURA_ENABLED_MODULES:-}"
    printf 'ERROR: injected migration verification failure for %s\n' \
      "__D__{MONURA_ENABLED_MODULES:-}" >&2
    return 1
  fi

  IFS=',' read -r -a selected_modules <<<"__D__{MONURA_ENABLED_MODULES:-}"
  for module_id in "__D__{selected_modules[@]}"; do
    [[ -n "__D__{module_id}" ]] || continue
    temporary="__D__{database}.verify.__D____D__"
    if grep -q "^MODULE|__D__{module_id}|MIGRATION|" "__D__{database}"; then
      awk -F'|' -v module_id="__D__{module_id}" '
        BEGIN { OFS = "|" }
        __D__1 == "MODULE" && __D__2 == module_id && __D__3 == "MIGRATION" {
          if (!written) print "MODULE", module_id, "MIGRATION", "current"
          written = 1
          next
        }
        { print }
      ' "__D__{database}" >"__D__{temporary}"
      mv -f -- "__D__{temporary}" "__D__{database}"
    else
      printf 'MODULE|%s|MIGRATION|current\n' "__D__{module_id}" >>"__D__{database}"
    fi
  done

  event "VERIFY_OK|__D__{MONURA_ENABLED_MODULES:-}"
  printf '{"verified":true,"enabledModuleIds":"%s"}\n' \
    "__D__{MONURA_ENABLED_MODULES:-}"
}

purge_hash() {
  printf '%064d' 0
}

plan_module() {
  local module_id="__D__1"
  local empty=true

  if grep -q "^MODULE|__D__{module_id}|" "__D__{database}"; then
    empty=false
  fi
  event "PLAN|__D__{module_id}|empty=__D__{empty}"
  printf '{"moduleId":"%s","ownedStatePresent":%s}\n' "__D__{module_id}" \
    "__D__( [[ "__D__{empty}" == "true" ]] && printf false || printf true )"
  printf 'MONURA_PURGE_PLAN_HASH=%s\n' "__D__(purge_hash)"
  printf 'MONURA_PURGE_PLAN_EMPTY=%s\n' "__D__{empty}"
}

apply_purge() {
  local module_id="__D__1"
  local supplied_hash="__D__2"
  local temporary="__D__{database}.purge.__D____D__"

  [[ "__D__{supplied_hash}" == "__D__(purge_hash)" ]] || {
    printf 'ERROR: stale fake purge hash\n' >&2
    return 1
  }
  awk -F'|' -v module_id="__D__{module_id}" \
    '!(__D__1 == "MODULE" && __D__2 == module_id)' \
    "__D__{database}" >"__D__{temporary}"
  mv -f -- "__D__{temporary}" "__D__{database}"
  event "APPLY_PURGE|__D__{module_id}"
  printf '{"purged":true,"moduleId":"%s"}\n' "__D__{module_id}"
}

handle_ps() {
  local quiet=0
  local service=""
  local argument

  while (( __D__# > 0 )); do
    argument="__D__1"
    shift
    case "__D__{argument}" in
      -q)
        quiet=1
        ;;
      --status)
        shift
        ;;
      -*)
        ;;
      *)
        service="__D__{argument}"
        ;;
    esac
  done

  if [[ -n "__D__{service}" ]]; then
    if is_running "__D__{service}"; then
      if (( quiet )); then
        printf 'fake-%s\n' "__D__{service}"
      else
        printf 'fake-%s %s running\n' "__D__{service}" "__D__{service}"
      fi
    fi
    return 0
  fi

  for service in monura monura-db keycloak keycloak-db; do
    is_running "__D__{service}" && printf 'fake-%s %s running\n' "__D__{service}" "__D__{service}"
  done
}

handle_up() {
  local argument
  local -a services=()
  if [[ -f "__D__{state}/fail-up" ]]; then return 84; fi

  for argument in "__D__@"; do
    [[ "__D__{argument}" == -* ]] || services+=("__D__{argument}")
  done
  if (( __D__{#services[@]} == 0 )); then
    services=(monura monura-db keycloak keycloak-db)
  fi
  for argument in "__D__{services[@]}"; do
    set_running "__D__{argument}"
  done
  event "UP|__D__{services[*]}|modules=__D__{MONURA_ENABLED_MODULES:-}"
}

handle_stop() {
  local service
  local -a services=()

  for service in "__D__@"; do
    [[ "__D__{service}" == -* ]] || services+=("__D__{service}")
  done
  for service in "__D__{services[@]}"; do
    set_stopped "__D__{service}"
  done
  event "STOP|__D__{services[*]}"
}

handle_run() {
  while (( __D__# > 0 )) && [[ "__D__1" == -* ]]; do
    if [[ "__D__1" == -v ]]; then event "MOUNT|__D__2"; shift 2; else shift; fi
  done
  local service="__D__{1:-}"
  (( __D__# > 0 )) && shift
  local command_line="__D__*"
  local module_id
  local expected_hash

  event "RUN|__D__{service}|__D__{command_line}|modules=__D__{MONURA_ENABLED_MODULES:-}"
  if [[ "__D__{command_line}" == *"scripts/module-maintenance.mjs verify"* ]]; then
    verify_modules
  elif [[ "__D__{command_line}" == *"scripts/household-upgrade.mjs "* ]]; then
    cat >/dev/null
    if [[ -f "__D__{state}/fail-household-upgrade" ]]; then return 1; fi
    event "HOUSEHOLD_UPGRADE|__D__{command_line}"
    printf '{"confirmed":true,"planHash":"%s"}\n' "__D__(purge_hash)"
  elif [[ "__D__{command_line}" == *"scripts/recipes-handover.mjs "* ]]; then
    cat >/dev/null
    event "RECIPES_HANDOVER|__D__{command_line}"
    if [[ -f "__D__{state}/fail-recipes-handover" && "__D__{command_line}" == *" apply "* ]]; then return 1; fi
    printf '{"completed":true,"planHash":"%s"}\n' "__D__(purge_hash)"
  elif [[ "__D__{command_line}" == *"scripts/module-maintenance.mjs plan "* ]]; then
    module_id="__D__{!#}"
    plan_module "__D__{module_id}"
  elif [[ "__D__{command_line}" == *"scripts/module-maintenance.mjs apply "* ]]; then
    expected_hash="__D__{!#}"
    module_position=__D__(( __D__# - 1 ))
    module_id="__D__{!module_position}"
    apply_purge "__D__{module_id}" "__D__{expected_hash}"
  elif [[ "__D__{command_line}" == *"tar -C /var/lib/monura/uploads -czf - ."* ]]; then
    tar -czf - --files-from /dev/null
    event "UPLOAD_BACKUP"
  elif [[ "__D__{command_line}" == *"tar -C /var/lib/monura/uploads -xzf -"* ]]; then
    cat >/dev/null
    event "UPLOAD_RESTORE"
  else
    # This includes the Keycloak-realm fetch probe.
    return 0
  fi
}

handle_exec() {
  [[ "__D__{1:-}" == "-T" ]] && shift
  local service="__D__{1:-}"
  (( __D__# > 0 )) && shift
  local executable="__D__{1:-}"
  (( __D__# > 0 )) && shift
  local command_line="__D__{executable} __D__*"

  event "EXEC|__D__{service}|__D__{command_line}|modules=__D__{MONURA_ENABLED_MODULES:-}"
  if [[ "__D__{service}" == "monura" && "__D__{command_line}" == *"module-maintenance.mjs verify"* ]]; then
    if [[ -f "__D__{state}/fail-runtime-verify" ]]; then event "RUNTIME_VERIFY_FAIL"; return 1; fi
    verify_modules
    return
  fi
  if [[ "__D__{service}" == "monura" && "__D__{executable}" == "node" ]]; then
    printf '%s' "__D__{MONURA_ENABLED_MODULES:-}"
    return
  fi

  case "__D__{executable}" in
    pg_dump)
      if is_running monura || is_running keycloak; then
        printf 'Synthetic backup attempted with active writers.\n' >&2
        return 82
      fi
      if [[ -f "__D__{state}/fail-dump-__D__{service}" ]]; then return 83; fi
      event "PG_DUMP|__D__{service}"
      if [[ "__D__{service}" == "monura-db" ]]; then
        cat "__D__{database}"
      else
        cat "__D__{keycloak_database}"
      fi
      ;;
    pg_restore)
      if [[ " __D__* " == *" --list "* ]]; then
        cat >/dev/null
        event "PG_RESTORE_LIST|__D__{service}"
      elif [[ "__D__{service}" == "monura-db" ]]; then
        cat >"__D__{database}"
        event "PG_RESTORE|__D__{service}"
      else
        cat >"__D__{keycloak_database}"
        event "PG_RESTORE|__D__{service}"
      fi
      ;;
    dropdb)
      if [[ "__D__{service}" == "monura-db" ]]; then
        : >"__D__{database}"
      else
        : >"__D__{keycloak_database}"
      fi
      event "DROPDB|__D__{service}"
      ;;
    createdb)
      event "CREATEDB|__D__{service}"
      ;;
    *)
      return 0
      ;;
  esac
}

case "__D__{1:-}" in
  info)
    exit 0
    ;;
  inspect)
    container_id="__D__{!#}"
    service="__D__{container_id#fake-}"
    is_running "__D__{service}" && printf 'healthy\n' || printf 'exited\n'
    ;;
  compose)
    shift
    while (( __D__# > 0 )); do
      case "__D__1" in
        --project-name | --env-file | -f)
          shift 2
          ;;
        *)
          break
          ;;
      esac
    done
    compose_command="__D__{1:-}"
    (( __D__# > 0 )) && shift
    case "__D__{compose_command}" in
      version | config | build | logs)
        event "COMPOSE___D__{compose_command^^}|__D__*|modules=__D__{MONURA_ENABLED_MODULES:-}"
        ;;
      ps)
        handle_ps "__D__@"
        ;;
      up)
        handle_up "__D__@"
        ;;
      stop)
        handle_stop "__D__@"
        ;;
      run)
        handle_run "__D__@"
        ;;
      exec)
        handle_exec "__D__@"
        ;;
      *)
        printf 'unsupported fake compose command: %s\n' "__D__{compose_command}" >&2
        exit 91
        ;;
    esac
    ;;
  *)
    printf 'unsupported fake docker command: %s\n' "__D__{1:-}" >&2
    exit 92
    ;;
esac
`.replaceAll("__D__", "$");

const FAKE_GIT = String.raw`#!/usr/bin/env bash
set -Eeuo pipefail
state="__D__{FAKE_STATE_DIR:?}"

if [[ "__D__{1:-}" == "-C" ]]; then
  shift 2
fi

case "__D__{1:-}" in
  status)
    exit 0
    ;;
  rev-parse)
    printf '%040d\n' 0
    ;;
  pull)
    printf 'GIT_PULL|%s\n' "__D__*" >>"__D__{state}/events.log"
    printf 'Already up to date.\n'
    ;;
  *)
    printf 'unsupported fake git command: %s\n' "__D__{1:-}" >&2
    exit 93
    ;;
esac
`.replaceAll("__D__", "$");

function createFixture(
  enabledModules: string,
  databaseLines: string[] = [
    "CORE|DATA|core-state",
    ...enabledModules.split(",").map((moduleId) => `MODULE|${moduleId}|MIGRATION|current`)
  ]
): InstallerFixture {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monura-installer-operations-"));
  temporaryDirectories.push(root);
  const installation = path.join(root, "installation");
  const runtime = path.join(installation, ".runtime");
  const fakeBin = path.join(root, "fake-bin");
  const state = path.join(root, "fake-state");

  fs.cpSync(path.join(process.cwd(), "installation"), installation, {
    recursive: true,
    filter(source) {
      return !source.split(path.sep).includes(".runtime");
    }
  });
  fs.mkdirSync(runtime, { recursive: true });
  fs.mkdirSync(fakeBin, { recursive: true });
  fs.mkdirSync(state, { recursive: true });

  const environmentFile = path.join(runtime, "compose.env");
  fs.writeFileSync(
    environmentFile,
    [
      "COMPOSE_PROJECT_NAME=monura-production",
      `MONURA_DOCKER_ROOT=${bashPath(root)}`,
      `MONURA_DEPLOYMENT_DIR=${bashPath(runtime)}`,
      `MONURA_PROJECT_DIR=${bashPath(root)}`,
      "MONURA_APP_DOMAIN=monura.example.test",
      "MONURA_AUTH_DOMAIN=auth.example.test",
      "PROXY_MODE=host",
      "MONURA_BIND_ADDRESS=127.0.0.1",
      "MONURA_APP_PORT=28080",
      "MONURA_AUTH_PORT=28081",
      "MONURA_PROXY_NETWORK=unused",
      "KEYCLOAK_VERSION=26.6.3",
      `MONURA_ENABLED_MODULES=${enabledModules}`,
      "MONURA_DB_PASSWORD=fake-monura-password",
      "KEYCLOAK_DB_PASSWORD=fake-keycloak-password",
      "KEYCLOAK_ADMIN_USERNAME=fake-admin",
      "KEYCLOAK_ADMIN_PASSWORD=fake-admin-password",
      "MONURA_INITIAL_USER_USERNAME=fake-user",
      "MONURA_INITIAL_USER_EMAIL=fake@example.test",
      "MONURA_INITIAL_USER_PASSWORD=fake-user-password",
      ""
    ].join("\n"),
    "utf8"
  );

  fs.writeFileSync(path.join(state, "events.log"), "", "utf8");
  fs.writeFileSync(path.join(state, "monura.db"), `${databaseLines.join("\n")}\n`, "utf8");
  fs.writeFileSync(path.join(state, "keycloak.db"), "KEYCLOAK|DATA|original-user\n", "utf8");
  fs.writeFileSync(path.join(state, "app-modules"), `${enabledModules}\n`, "utf8");
  for (const service of ["monura", "monura-db", "keycloak", "keycloak-db"]) {
    fs.writeFileSync(path.join(state, `running-${service}`), "", "utf8");
  }

  makeExecutable(path.join(fakeBin, "docker"), FAKE_DOCKER);
  makeExecutable(path.join(fakeBin, "git"), FAKE_GIT);

  return { root, installation, runtime, environmentFile, fakeBin, state };
}

function runInstaller(
  fixture: InstallerFixture,
  scriptName: string,
  args: string[] = [],
  options: { input?: string; environment?: Record<string, string> } = {}
): SpawnSyncReturns<string> {
  const script = bashPath(path.join(fixture.installation, scriptName));
  const command = [
    `export PATH=${shellQuote(bashPath(fixture.fakeBin))}:"$PATH"`,
    `exec "$BASH" ${shellQuote(script)} ${args.map(shellQuote).join(" ")}`
  ].join("\n");

  return spawnSync(bashExecutable(), ["-c", command], {
    cwd: fixture.root,
    env: {
      ...process.env,
      MONURA_MODULES_SOURCE_ONLY: "0",
      MONURA_INSTALL_SOURCE_ONLY: "0",
      FAKE_STATE_DIR: bashPath(fixture.state),
      ...options.environment
    },
    input: options.input,
    encoding: "utf8",
    timeout: 20_000
  });
}

function expectSuccess(result: SpawnSyncReturns<string>): void {
  expect(result.error).toBeUndefined();
  expect(result.signal, `${result.stdout}\n${result.stderr}`).toBeNull();
  expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
}

function enabledModules(fixture: InstallerFixture): string | undefined {
  const match = fs
    .readFileSync(fixture.environmentFile, "utf8")
    .match(/^MONURA_ENABLED_MODULES=(.*)$/m);
  return match?.[1];
}

function replaceEnabledModules(fixture: InstallerFixture, value?: string): void {
  const lines = fs
    .readFileSync(fixture.environmentFile, "utf8")
    .split(/\r?\n/)
    .filter((line) => !line.startsWith("MONURA_ENABLED_MODULES="));
  if (value !== undefined) lines.splice(11, 0, `MONURA_ENABLED_MODULES=${value}`);
  fs.writeFileSync(fixture.environmentFile, `${lines.filter(Boolean).join("\n")}\n`, "utf8");
}

function database(fixture: InstallerFixture): string {
  return fs.readFileSync(path.join(fixture.state, "monura.db"), "utf8");
}

function events(fixture: InstallerFixture): string[] {
  return fs
    .readFileSync(path.join(fixture.state, "events.log"), "utf8")
    .trim()
    .split(/\r?\n/)
    .filter(Boolean);
}

function completedBackups(fixture: InstallerFixture): string[] {
  const backupRoot = path.join(fixture.runtime, "backups");
  if (!fs.existsSync(backupRoot)) return [];
  return fs
    .readdirSync(backupRoot)
    .map((name) => path.join(backupRoot, name))
    .filter((directory) => fs.existsSync(path.join(directory, "COMPLETE")));
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

describe.sequential("installer operational workflows", () => {
  it("recovers a failed or interrupted backup and preserves both services' previous states", () => {
    const fixture=createFixture("planning");
    fs.rmSync(path.join(fixture.state,"running-keycloak"));
    fs.writeFileSync(path.join(fixture.state,"fail-dump-monura-db"),"");
    const failed=runInstaller(fixture,"backup.sh");
    expect(failed.status).toBe(83);
    expect(completedBackups(fixture)).toEqual([]);
    expect(fs.existsSync(path.join(fixture.state,"running-monura"))).toBe(true);
    expect(fs.existsSync(path.join(fixture.state,"running-keycloak"))).toBe(false);
    expect(fs.existsSync(path.join(fixture.runtime,"backup-services.env"))).toBe(false);
    fs.rmSync(path.join(fixture.state,"fail-dump-monura-db"));
    fs.rmSync(path.join(fixture.state,"running-monura"));
    fs.writeFileSync(path.join(fixture.runtime,"backup-services.env"),"MONURA_WAS_RUNNING=0\nKEYCLOAK_WAS_RUNNING=1\n",{mode:0o600});
    expectSuccess(runInstaller(fixture,"backup.sh"));
    expect(fs.existsSync(path.join(fixture.state,"running-monura"))).toBe(false);
    expect(fs.existsSync(path.join(fixture.state,"running-keycloak"))).toBe(true);
    expect(fs.existsSync(path.join(fixture.runtime,"backup-services.env"))).toBe(false);
    fs.writeFileSync(path.join(fixture.state,"fail-up"),"");
    const restartFailed=runInstaller(fixture,"backup.sh");
    expect(restartFailed.status).toBe(1);
    expect(fs.existsSync(path.join(fixture.runtime,"backup-services.env"))).toBe(true);
    expect(fs.existsSync(path.join(fixture.state,"running-keycloak"))).toBe(false);
    fs.rmSync(path.join(fixture.state,"fail-up"));
    expectSuccess(runInstaller(fixture,"backup.sh"));
    expect(fs.existsSync(path.join(fixture.state,"running-monura"))).toBe(false);
    expect(fs.existsSync(path.join(fixture.state,"running-keycloak"))).toBe(true);
  });

  it("requires a private explicit upgrade plan, backs up before apply and leaves failed migrations stopped", () => {
    const fixture=createFixture("planning");
    const configuration=path.join(fixture.root,"synthetic-upgrade.json");
    fs.writeFileSync(configuration,JSON.stringify({householdId:"11111111-1111-4111-8111-111111111111",householdName:"Synthetic A",
      issuer:"https://auth.example.test/realms/monura",adminSubject:"synthetic-admin",memberSubjects:[],reason:"Synthetic reviewed setup"}),{mode:0o600});
    const args=["plan",bashPath(configuration)];
    expect(runInstaller(fixture,"upgrade-households.sh",args).status).toBe(1);
    expect(events(fixture).some(e=>e.startsWith("HOUSEHOLD_UPGRADE"))).toBe(false);
    fs.rmSync(path.join(fixture.state,"running-monura"));
    expectSuccess(runInstaller(fixture,"upgrade-households.sh",args));
    expect(completedBackups(fixture)).toEqual([]);
    fs.writeFileSync(path.join(fixture.state,"fail-verify"),"planning");
    const applyArgs=["apply",bashPath(configuration),"0".repeat(64)];
    expect(runInstaller(fixture,"upgrade-households.sh",applyArgs).status).toBe(1);
    expect(completedBackups(fixture)).toHaveLength(1);
    expect(fs.existsSync(path.join(fixture.state,"running-monura"))).toBe(false);
    expect(fs.readFileSync(path.join(fixture.runtime,"maintenance-journal.env"),"utf8")).toContain("OPERATION=household-upgrade");
    fs.rmSync(path.join(fixture.state,"fail-verify"));
    expectSuccess(runInstaller(fixture,"upgrade-households.sh",args));
    expectSuccess(runInstaller(fixture,"upgrade-households.sh",applyArgs));
    expect(fs.existsSync(path.join(fixture.state,"running-monura"))).toBe(false);
    expect(fs.existsSync(path.join(fixture.runtime,"maintenance-journal.env"))).toBe(false);
    const log=events(fixture);
    const apply=log.findIndex(e=>e.includes("HOUSEHOLD_UPGRADE|")&&e.includes(" apply "));
    expect(apply).toBeGreaterThan(log.indexOf("PG_DUMP|monura-db"));
    const journal="OPERATION=update\nSTAGE=verifying\nPREVIOUS_MODULES=planning\n";
    fs.writeFileSync(path.join(fixture.runtime,"maintenance-journal.env"),journal,{mode:0o600});
    expectSuccess(runInstaller(fixture,"upgrade-households.sh",applyArgs));
    expect(fs.readFileSync(path.join(fixture.runtime,"maintenance-journal.env"),"utf8")).toBe(journal);
  });

  it("quiesces Recipes maintenance, preserves its verified backup on interruption and leaves the rollout stopped", () => {
    const fixture = createFixture("planning");
    const configuration = path.join(fixture.root, "synthetic-recipes-request.json");
    fs.writeFileSync(configuration, JSON.stringify({ initialize: ["recipes", "planning"], householdModuleChanges: [], reason: "Synthetic explicit handover" }), { mode: 0o644 });
    const planArgs = ["plan", bashPath(configuration)], applyArgs = ["apply", bashPath(configuration), "0".repeat(64)];
    expect(runInstaller(fixture, "recipes-handover.sh", planArgs).status).toBe(1);
    fs.chmodSync(configuration, 0o600);
    expect(runInstaller(fixture, "recipes-handover.sh", planArgs).status).toBe(1);
    expect(events(fixture).some(e => e.startsWith("RECIPES_HANDOVER"))).toBe(false);
    fs.rmSync(path.join(fixture.state, "running-monura"));
    expectSuccess(runInstaller(fixture, "recipes-handover.sh", planArgs));
    expect(completedBackups(fixture)).toEqual([]);
    fs.writeFileSync(path.join(fixture.state, "fail-recipes-handover"), "1");
    expect(runInstaller(fixture, "recipes-handover.sh", applyArgs).status).toBe(1);
    expect(completedBackups(fixture)).toHaveLength(1);
    const originalBackup = fs.readFileSync(path.join(fixture.runtime, "recipes-handover-backup-path"), "utf8").trim();
    const configSnapshot = `${originalBackup}.private-config.env`;
    expect(fs.readFileSync(configSnapshot)).toEqual(fs.readFileSync(fixture.environmentFile));
    expect(fs.statSync(configSnapshot).mode & 0o777).toBe(0o600);
    expect(fs.readFileSync(path.join(fixture.runtime, "maintenance-journal.env"), "utf8")).toContain("STAGE=applying");
    expect(runInstaller(fixture,"recipes-handover.sh",["resume"]).status).toBe(1);
    fs.rmSync(path.join(fixture.state, "fail-recipes-handover"));
    expectSuccess(runInstaller(fixture, "recipes-handover.sh", planArgs));
    expectSuccess(runInstaller(fixture, "recipes-handover.sh", applyArgs));
    expect(completedBackups(fixture)).toHaveLength(1);
    expect(fs.existsSync(path.join(fixture.state, "running-monura"))).toBe(false);
    expect(fs.existsSync(path.join(fixture.state, "running-keycloak"))).toBe(true);
    expect(fs.readFileSync(path.join(fixture.runtime, "maintenance-journal.env"), "utf8")).toContain("STAGE=completed");
    const log = events(fixture);
    expect(log.findIndex(e => e.startsWith("RECIPES_HANDOVER|") && e.includes(" apply "))).toBeGreaterThan(log.indexOf("PG_DUMP|monura-db"));
    expect(log.some(e => e.startsWith("MOUNT|") && e.endsWith(":/monura-recipes-backup:ro"))).toBe(true);
    expect(log.some(e => e.startsWith("MOUNT|") && e.endsWith(":/monura-recipes-configuration.env:ro"))).toBe(true);
    expect(runInstaller(fixture, "modules.sh", ["enable", "budget"]).status).toBe(1);
    fs.writeFileSync(path.join(fixture.state,"fail-verify"),"planning");
    expect(runInstaller(fixture,"recipes-handover.sh",["resume"]).status).toBe(1);
    expect(fs.existsSync(path.join(fixture.state,"running-monura"))).toBe(false);
    expect(fs.readFileSync(path.join(fixture.runtime,"maintenance-journal.env"),"utf8")).toContain("STAGE=resuming");
    expect(fs.readFileSync(path.join(fixture.runtime,"maintenance-journal.env"),"utf8")).toContain(originalBackup);
    fs.rmSync(path.join(fixture.state,"fail-verify"));
    fs.writeFileSync(path.join(fixture.state,"fail-runtime-verify"),"1");
    expect(runInstaller(fixture,"recipes-handover.sh",["resume"]).status).toBe(1);
    expect(fs.existsSync(path.join(fixture.state,"running-monura"))).toBe(false);
    expect(fs.readFileSync(path.join(fixture.runtime,"maintenance-journal.env"),"utf8")).toContain("STAGE=resuming");
    fs.rmSync(path.join(fixture.state,"fail-runtime-verify"));
    expectSuccess(runInstaller(fixture,"recipes-handover.sh",["resume"]));
    expect(fs.existsSync(path.join(fixture.state,"running-monura"))).toBe(true);
    expect(fs.existsSync(path.join(fixture.runtime,"maintenance-journal.env"))).toBe(false);
    expect(fs.existsSync(originalBackup)).toBe(true); expect(fs.existsSync(configSnapshot)).toBe(true);
    expect(completedBackups(fixture)).toHaveLength(1);
    expect(events(fixture).some(e=>e.includes("module-maintenance.mjs verify-recipes-release"))).toBe(true);
    expect(runInstaller(fixture,"recipes-handover.sh",["resume"]).status).toBe(1);
  }, 60_000);

  it("executes the required Planning-to-all lifecycle and preserves Planning data", () => {
    const fixture = createFixture("planning", [
      "CORE|DATA|core-state",
      "MODULE|planning|MIGRATION|current",
      "MODULE|planning|DATA|preserved-list"
    ]);
    const steps: Array<[string[], string]> = [
      [["enable", "budget"], "planning,budget"],
      [["disable", "planning"], "budget"],
      [["enable", "pantry"], "pantry,budget"],
      [["enable", "planning"], "pantry,planning,budget"]
    ];

    for (const [arguments_, expectedModules] of steps) {
      expectSuccess(runInstaller(fixture, "modules.sh", arguments_));
      expect(enabledModules(fixture)).toBe(expectedModules);
      expect(database(fixture)).toContain("MODULE|planning|DATA|preserved-list");
    }

    const listing = runInstaller(fixture, "modules.sh", ["list", "--json"]);
    expectSuccess(listing);
    expect(JSON.parse(listing.stdout)).toEqual({
      enabledModuleIds: ["pantry", "planning", "budget"],
      extensions: ["pantry-planning"]
    });
    expect(events(fixture).filter((entry) => entry.startsWith("VERIFY_OK|"))).toEqual([
      "VERIFY_OK|planning,budget",
      "VERIFY_OK|planning,budget",
      "VERIFY_OK|budget",
      "VERIFY_OK|budget",
      "VERIFY_OK|pantry,budget",
      "VERIFY_OK|pantry,budget",
      "VERIFY_OK|pantry,planning,budget",
      "VERIFY_OK|pantry,planning,budget"
    ]);
  }, 60_000);

  it("recomputes the Pantry integration for both enable orders and Pantry removal", () => {
    const planningFirst = createFixture("planning", [
      "CORE|DATA|core-state",
      "MODULE|planning|MIGRATION|current",
      "MODULE|planning|DATA|planning-first-list"
    ]);
    expectSuccess(runInstaller(planningFirst, "modules.sh", ["enable", "pantry"]));
    let listing = runInstaller(planningFirst, "modules.sh", ["list", "--json"]);
    expectSuccess(listing);
    expect(JSON.parse(listing.stdout).extensions).toEqual(["pantry-planning"]);
    expectSuccess(runInstaller(planningFirst, "modules.sh", ["disable", "pantry"]));
    listing = runInstaller(planningFirst, "modules.sh", ["list", "--json"]);
    expectSuccess(listing);
    expect(JSON.parse(listing.stdout)).toEqual({
      enabledModuleIds: ["planning"],
      extensions: []
    });
    expect(database(planningFirst)).toContain("MODULE|planning|DATA|planning-first-list");
    expect(database(planningFirst)).toContain("MODULE|pantry|MIGRATION|current");

    const pantryFirst = createFixture("pantry");
    expectSuccess(runInstaller(pantryFirst, "modules.sh", ["enable", "planning"]));
    fs.appendFileSync(
      path.join(pantryFirst.state, "monura.db"),
      "MODULE|planning|DATA|pantry-first-list\n",
      "utf8"
    );
    listing = runInstaller(pantryFirst, "modules.sh", ["list", "--json"]);
    expectSuccess(listing);
    expect(JSON.parse(listing.stdout).extensions).toEqual(["pantry-planning"]);
    expectSuccess(runInstaller(pantryFirst, "modules.sh", ["disable", "pantry"]));
    listing = runInstaller(pantryFirst, "modules.sh", ["list", "--json"]);
    expectSuccess(listing);
    expect(JSON.parse(listing.stdout)).toEqual({
      enabledModuleIds: ["planning"],
      extensions: []
    });
    expect(database(pantryFirst)).toContain("MODULE|planning|DATA|pantry-first-list");
  }, 60_000);

  it("rejects invalid persisted configuration before mutating Docker, data, or configuration", () => {
    const fixture = createFixture("planning", [
      "CORE|DATA|core-state",
      "MODULE|planning|DATA|untouched"
    ]);
    replaceEnabledModules(fixture, "planning,unknown");
    const originalEnvironment = fs.readFileSync(fixture.environmentFile, "utf8");
    const originalDatabase = database(fixture);

    const result = runInstaller(fixture, "modules.sh", ["enable", "budget"]);

    expect(result.error).toBeUndefined();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Invalid module configuration");
    expect(fs.readFileSync(fixture.environmentFile, "utf8")).toBe(originalEnvironment);
    expect(database(fixture)).toBe(originalDatabase);
    expect(events(fixture)).toEqual([]);
    expect(fs.existsSync(path.join(fixture.runtime, "maintenance-journal.env"))).toBe(false);
    expect(fs.readFileSync(path.join(fixture.state, "app-modules"), "utf8").trim()).toBe(
      "planning"
    );
  }, 60_000);

  it("rolls a failed target verification back and allows a clean retry", () => {
    const fixture = createFixture("planning", [
      "CORE|DATA|core-state",
      "MODULE|planning|MIGRATION|old",
      "MODULE|planning|DATA|recoverable-list"
    ]);
    fs.writeFileSync(path.join(fixture.state, "fail-verify"), "planning,budget\n", "utf8");

    const failed = runInstaller(fixture, "modules.sh", ["enable", "budget"]);

    expect(failed.error).toBeUndefined();
    expect(failed.status).toBe(1);
    expect(failed.stderr).toContain("Previous module configuration restored");
    expect(enabledModules(fixture)).toBe("planning");
    expect(database(fixture)).toContain("MODULE|planning|DATA|recoverable-list");
    expect(fs.readFileSync(path.join(fixture.state, "app-modules"), "utf8").trim()).toBe(
      "planning"
    );
    expect(fs.existsSync(path.join(fixture.runtime, "maintenance-journal.env"))).toBe(false);
    expect(events(fixture)).toEqual(
      expect.arrayContaining(["VERIFY_FAIL|planning,budget", "VERIFY_OK|planning"])
    );

    fs.rmSync(path.join(fixture.state, "fail-verify"));
    expectSuccess(runInstaller(fixture, "modules.sh", ["enable", "budget"]));
    expect(enabledModules(fixture)).toBe("planning,budget");
    expect(database(fixture)).toContain("MODULE|planning|DATA|recoverable-list");
    expect(database(fixture)).toContain("MODULE|budget|MIGRATION|current");
  }, 60_000);

  it("backs up and restores the selected set together with disabled Planning data", () => {
    const fixture = createFixture("budget", [
      "CORE|DATA|core-before-backup",
      "MODULE|budget|MIGRATION|current",
      "MODULE|budget|DATA|budget-before-backup",
      "MODULE|planning|MIGRATION|old",
      "MODULE|planning|DATA|disabled-planning-list"
    ]);
    const backup = runInstaller(fixture, "backup.sh");
    expectSuccess(backup);
    const backupEvents=events(fixture);
    const paused=backupEvents.indexOf("STOP|monura keycloak");
    expect(paused).toBeGreaterThanOrEqual(0);
    expect(backupEvents.indexOf("PG_DUMP|monura-db")).toBeGreaterThan(paused);
    expect(backupEvents.findIndex(e=>e.startsWith("UP|monura keycloak|"))).toBeGreaterThan(backupEvents.indexOf("UPLOAD_BACKUP"));
    const [backupDirectory] = completedBackups(fixture);
    expect(backupDirectory).toBeDefined();
    expect(
      fs.readFileSync(path.join(backupDirectory!, "backup-manifest.env"), "utf8")
    ).toContain("MONURA_ENABLED_MODULES=budget");
    expect(fs.readFileSync(path.join(backupDirectory!, "monura.dump"), "utf8")).toContain(
      "MODULE|planning|DATA|disabled-planning-list"
    );

    replaceEnabledModules(fixture, "pantry");
    fs.writeFileSync(
      path.join(fixture.state, "monura.db"),
      "CORE|DATA|mutated\nMODULE|pantry|DATA|post-backup-only\n",
      "utf8"
    );
    fs.writeFileSync(path.join(fixture.state, "keycloak.db"), "KEYCLOAK|DATA|mutated\n", "utf8");

    const restore = runInstaller(fixture, "restore.sh", [bashPath(backupDirectory!)], {
      input: "RESTORE\n"
    });
    expectSuccess(restore);

    expect(enabledModules(fixture)).toBe("budget");
    expect(database(fixture)).toContain("MODULE|planning|DATA|disabled-planning-list");
    expect(database(fixture)).toContain("MODULE|budget|DATA|budget-before-backup");
    expect(database(fixture)).not.toContain("post-backup-only");
    expect(fs.readFileSync(path.join(fixture.state, "keycloak.db"), "utf8")).toContain(
      "KEYCLOAK|DATA|original-user"
    );
    expect(fs.readFileSync(path.join(fixture.state, "app-modules"), "utf8").trim()).toBe(
      "budget"
    );
    expect(fs.existsSync(path.join(fixture.runtime, "maintenance-journal.env"))).toBe(false);
  }, 60_000);

  it("preserves explicit and legacy module selections across an actual update", () => {
    const fixture = createFixture("planning,budget", [
      "CORE|DATA|core-state",
      "MODULE|planning|MIGRATION|current",
      "MODULE|planning|DATA|update-list",
      "MODULE|budget|MIGRATION|current"
    ]);
    expectSuccess(runInstaller(fixture, "update.sh"));
    expect(enabledModules(fixture)).toBe("planning,budget");
    expect(database(fixture)).toContain("MODULE|planning|DATA|update-list");
    expect(events(fixture)).toContain("GIT_PULL|pull --ff-only");
    expect(completedBackups(fixture)).toHaveLength(1);
    expect(fs.existsSync(path.join(fixture.runtime, "maintenance-journal.env"))).toBe(false);

    const legacyFixture = createFixture("pantry,planning,budget");
    replaceEnabledModules(legacyFixture);
    expectSuccess(
      runInstaller(legacyFixture, "update.sh", [], {
        environment: { MONURA_ENABLED_MODULES: "budget" }
      })
    );
    expect(enabledModules(legacyFixture)).toBe("pantry,planning,budget");
    const legacyBackup = completedBackups(legacyFixture)[0];
    expect(fs.readFileSync(path.join(legacyBackup, "backup-manifest.env"), "utf8")).toContain(
      "MONURA_ENABLED_MODULES=pantry,planning,budget"
    );
  }, 60_000);

  it("purges only the confirmed disabled target after publishing a verified backup", () => {
    const fixture = createFixture("budget", [
      "CORE|DATA|core-state",
      "MODULE|pantry|MIGRATION|current",
      "MODULE|pantry|DATA|keep-pantry",
      "MODULE|planning|MIGRATION|old",
      "MODULE|planning|DATA|purge-only-this",
      "MODULE|budget|MIGRATION|current",
      "MODULE|budget|DATA|keep-budget"
    ]);

    const purge = runInstaller(fixture, "modules.sh", [
      "purge",
      "planning",
      "--confirm-purge-module-data=planning"
    ]);
    expectSuccess(purge);

    expect(enabledModules(fixture)).toBe("budget");
    expect(database(fixture)).not.toContain("MODULE|planning|");
    expect(database(fixture)).toContain("MODULE|pantry|DATA|keep-pantry");
    expect(database(fixture)).toContain("MODULE|budget|DATA|keep-budget");
    expect(database(fixture)).toContain("CORE|DATA|core-state");
    expect(fs.readFileSync(path.join(fixture.state, "keycloak.db"), "utf8")).toContain(
      "KEYCLOAK|DATA|original-user"
    );

    const [backupDirectory] = completedBackups(fixture);
    expect(backupDirectory).toBeDefined();
    expect(fs.readFileSync(path.join(backupDirectory!, "monura.dump"), "utf8")).toContain(
      "MODULE|planning|DATA|purge-only-this"
    );
    expect(
      fs.readFileSync(path.join(backupDirectory!, "backup-manifest.env"), "utf8")
    ).toContain("MONURA_BACKUP_REASON=module-purge:planning");

    const operationEvents = events(fixture);
    const firstPlan = operationEvents.findIndex((entry) => entry.startsWith("PLAN|planning"));
    const stop = operationEvents.findIndex((entry) => entry === "STOP|monura");
    const monuraDump = operationEvents.findIndex((entry) => entry === "PG_DUMP|monura-db");
    const keycloakDump = operationEvents.findIndex((entry) => entry === "PG_DUMP|keycloak-db");
    const secondPlan = operationEvents.findIndex(
      (entry, index) => index > firstPlan && entry.startsWith("PLAN|planning")
    );
    const apply = operationEvents.findIndex((entry) => entry === "APPLY_PURGE|planning");
    const restart = operationEvents.findIndex(
      (entry, index) => index > apply && entry.startsWith("UP|monura|")
    );
    expect(firstPlan).toBeGreaterThanOrEqual(0);
    expect(stop).toBeGreaterThan(firstPlan);
    expect(monuraDump).toBeGreaterThan(stop);
    expect(keycloakDump).toBeGreaterThan(monuraDump);
    expect(secondPlan).toBeGreaterThan(keycloakDump);
    expect(apply).toBeGreaterThan(secondPlan);
    expect(restart).toBeGreaterThan(apply);
    expect(operationEvents).toContain("STOP|monura keycloak");
    expect(operationEvents.some(entry=>entry.startsWith("UP|keycloak|"))).toBe(true);
    expect(fs.existsSync(path.join(fixture.runtime, "maintenance-journal.env"))).toBe(false);
  }, 60_000);
});
