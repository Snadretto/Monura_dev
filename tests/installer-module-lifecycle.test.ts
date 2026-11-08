import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";
import { MODULE_IDS } from "@/lib/modules";

const moduleSelections = Array.from({ length: 2 ** MODULE_IDS.length - 1 }, (_, mask) =>
  MODULE_IDS.filter((_, index) => ((mask + 1) & (1 << index)) !== 0).join(","));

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

function runBash(
  script: string,
  environment: Record<string, string | undefined> = {}
) {
  return spawnSync(bashExecutable(), ["-c", script], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      MONURA_MODULES_SOURCE_ONLY: "1",
      ...environment
    },
    encoding: "utf8"
  });
}

function temporaryInstaller(): { root: string; installation: string; environmentFile: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monura-installer-"));
  temporaryDirectories.push(root);
  const installation = path.join(root, "installation");
  const runtime = path.join(installation, ".runtime");
  fs.mkdirSync(runtime, { recursive: true });
  fs.copyFileSync(path.join(process.cwd(), "installation", "lib.sh"), path.join(installation, "lib.sh"));
  fs.copyFileSync(
    path.join(process.cwd(), "installation", "compose.modules.yml"),
    path.join(installation, "compose.modules.yml")
  );
  return {
    root,
    installation,
    environmentFile: path.join(runtime, "compose.env")
  };
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

describe("installer module lifecycle", () => {
  it("keeps pending Recipes out of fresh/legacy defaults and labels explicit configuration", () => {
    const result = runBash(`
      source installation/modules.sh
      printf '%s|%s\\n' "\${MONURA_INSTALL_DEFAULT_MODULES}" "\${MONURA_LEGACY_DEFAULT_MODULES}"
      MONURA_ENABLED_MODULES="$(selection_after_enable planning recipes)"
      configured_modules_json "\${MONURA_ENABLED_MODULES}"
      list_modules
    `);
    expect(result.status, result.stderr).toBe(0);
    const lines = result.stdout.trim().split(/\r?\n/);
    expect(lines[0]).toBe("pantry,planning,budget,vehicles|pantry,planning,budget");
    expect(JSON.parse(lines[1])).toEqual({ enabledModuleIds: ["planning", "recipes"], extensions: [] });
    expect(result.stdout).toContain("Recipes is registered for configuration but is not available yet.");
  });
  it("prints lifecycle help without Docker or an installed runtime", () => {
    const result = runBash(
      'MONURA_MODULES_SOURCE_ONLY=0 "${BASH}" installation/modules.sh --help'
    );

    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("modules.sh enable <module>...");
    expect(result.stdout).toContain("modules.sh purge <module>");
  });

  it("canonicalizes every non-empty selection and rejects empty, unknown, or core targets", () => {
    const result = runBash(`
      source installation/modules.sh
      for selection in ${moduleSelections.join(" ")}
      do
        normalize_enabled_modules "\${selection}"
      done
      printf '%s\\n' "$(normalize_enabled_modules ' BUDGET, pantry, budget ')"
      for invalid in '' core keycloak all pantry, ',pantry' 'pantry,,budget'; do
        if normalize_enabled_modules "\${invalid}" >/dev/null 2>&1; then
          exit 41
        fi
      done
    `);

    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout.trim().split(/\r?\n/)).toEqual([...moduleSelections, "pantry,budget"]);
  });

  it("implements the required Planning-to-all lifecycle and recomputes the integration", () => {
    const result = runBash(`
      source installation/modules.sh
      current=planning
      printf '%s|%s\\n' "\${current}" "$(module_integration_status "\${current}")"
      current="$(selection_after_enable "\${current}" budget)"
      printf '%s|%s\\n' "\${current}" "$(module_integration_status "\${current}")"
      current="$(selection_after_disable "\${current}" planning)"
      printf '%s|%s\\n' "\${current}" "$(module_integration_status "\${current}")"
      current="$(selection_after_enable "\${current}" pantry)"
      printf '%s|%s\\n' "\${current}" "$(module_integration_status "\${current}")"
      current="$(selection_after_enable "\${current}" planning)"
      printf '%s|%s\\n' "\${current}" "$(module_integration_status "\${current}")"
      current="$(selection_after_disable "\${current}" pantry)"
      printf '%s|%s\\n' "\${current}" "$(module_integration_status "\${current}")"
    `);

    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout.trim().split(/\r?\n/)).toEqual([
      "planning|disabled",
      "planning,budget|disabled",
      "budget|disabled",
      "pantry,budget|disabled",
      "pantry,planning,budget|enabled",
      "planning,budget|disabled"
    ]);
  });

  it("uses distinct usage and safety exit codes before any Compose mutation", () => {
    const lastModule = runBash(`
      source installation/modules.sh
      MONURA_ENABLED_MODULES=planning
      MONURA_MODULE_CONFIG_WAS_MISSING=0
      change_modules disable planning
    `);
    expect(lastModule.status).toBe(3);
    expect(lastModule.stderr).toContain("At least one top-level module");

    const activePurge = runBash(`
      source installation/modules.sh
      MONURA_ENABLED_MODULES=planning
      purge_module planning --confirm-purge-module-data=planning
    `);
    expect(activePurge.status).toBe(3);
    expect(activePurge.stderr).toContain("Disable planning before purging");

    const corePurge = runBash(`
      source installation/modules.sh
      MONURA_ENABLED_MODULES=planning
      purge_module core
    `);
    expect(corePurge.status).toBe(2);
    expect(corePurge.stderr).toContain("purge requires pantry, planning, budget, vehicles, or recipes");
  });

  it("treats a missing legacy setting as the pre-Vehicles set and ignores an ambient override", () => {
    const fixture = temporaryInstaller();
    fs.writeFileSync(
      fixture.environmentFile,
      ["PROXY_MODE=host", "MONURA_APP_DOMAIN=monura.example.test", "MONURA_AUTH_DOMAIN=auth.example.test", ""].join("\n")
    );

    const result = runBash(
      `
        source "\${TEST_INSTALLATION_DIR}/lib.sh"
        load_runtime
        printf '%s|%s|%s\\n' \
          "\${MONURA_ENABLED_MODULES}" \
          "\${MONURA_MODULE_CONFIG_WAS_MISSING}" \
          "\${COMPOSE_ARGS[\${#COMPOSE_ARGS[@]}-1]}"
      `,
      {
        TEST_INSTALLATION_DIR: bashPath(fixture.installation),
        MONURA_ENABLED_MODULES: "budget"
      }
    );

    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout.trim()).toBe(
      `pantry,planning,budget|1|${bashPath(path.join(fixture.installation, "compose.modules.yml"))}`
    );
  });

  it("atomically changes only the module key in the production environment", () => {
    const fixture = temporaryInstaller();
    fs.writeFileSync(
      fixture.environmentFile,
      [
        "MONURA_DB_PASSWORD=keep-this-secret",
        "MONURA_ENABLED_MODULES=planning",
        "PROXY_MODE=host",
        "MONURA_ENABLED_MODULES=duplicate-old-value",
        ""
      ].join("\n")
    );

    const result = runBash(
      `
        source installation/modules.sh
        ENV_FILE="\${TEST_ENV_FILE}"
        MONURA_ENABLED_MODULES=planning
        MONURA_MODULE_CONFIG_WAS_MISSING=0
        persist_enabled_modules ' Budget, PANTRY, budget '
      `,
      { TEST_ENV_FILE: bashPath(fixture.environmentFile) }
    );

    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
    expect(fs.readFileSync(fixture.environmentFile, "utf8").trim().split(/\r?\n/)).toEqual([
      "MONURA_DB_PASSWORD=keep-this-secret",
      "MONURA_ENABLED_MODULES=pantry,budget",
      "PROXY_MODE=host"
    ]);
  });

  it("generates an external production Compose file with runtime module interpolation", () => {
    const fixture = temporaryInstaller();
    const composeFile = path.join(fixture.root, "compose.yml");
    const result = runBash(
      `
        MONURA_INSTALL_SOURCE_ONLY=1 source installation/install.sh
        COMPOSE_FILE="\${TEST_COMPOSE_FILE}"
        PROXY_MODE=host
        MONURA_BIND_ADDRESS=127.0.0.1
        MONURA_APP_PORT=28080
        MONURA_AUTH_PORT=28081
        MONURA_APP_DOMAIN=monura.example.test
        MONURA_AUTH_DOMAIN=auth.example.test
        MONURA_PROXY_NETWORK=unused
        write_compose_file
      `,
      { TEST_COMPOSE_FILE: bashPath(composeFile) }
    );

    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
    const generatedCompose = fs.readFileSync(composeFile, "utf8");
    expect(generatedCompose).toContain(
      "MONURA_ENABLED_MODULES: ${MONURA_ENABLED_MODULES-pantry,planning,budget}"
    );
    expect(generatedCompose).toContain('${MONURA_PROJECT_DIR:?Run installation/install.sh first}');
    expect(generatedCompose).toContain(
      '${MONURA_BIND_ADDRESS:-127.0.0.1}:${MONURA_APP_PORT:-18080}:8000'
    );
    expect(generatedCompose).toContain(
      '${MONURA_BIND_ADDRESS:-127.0.0.1}:${MONURA_AUTH_PORT:-18081}:8080'
    );
  });

  it("serializes maintenance without flock and releases the lock on termination", () => {
    const fixture = temporaryInstaller();
    const lockRuntime = path.join(fixture.root, "lock-runtime");
    fs.mkdirSync(lockRuntime, { recursive: true });
    const environment = { TEST_LOCK_RUNTIME: bashPath(lockRuntime) };
    const configureLock = `
      RUNTIME_DIR="\${TEST_LOCK_RUNTIME}"
      MAINTENANCE_LOCK_FILE="\${RUNTIME_DIR}/maintenance.lock"
      MAINTENANCE_LOCK_DIR="\${MAINTENANCE_LOCK_FILE}.d"
      MAINTENANCE_LOCK_OWNED=0
      MAINTENANCE_LOCK_OWNER_TOKEN=''
      MAINTENANCE_LOCK_OPERATION=''
    `;

    const contention = runBash(
      `
        source installation/modules.sh
        ${configureLock}
        trap release_maintenance_lock EXIT
        acquire_maintenance_lock parent-test
        if ! MONURA_MODULES_SOURCE_ONLY=1 TEST_LOCK_RUNTIME="\${TEST_LOCK_RUNTIME}" \
          "\${BASH}" -c '
            source installation/modules.sh
            RUNTIME_DIR="${bashPath(lockRuntime)}"
            MAINTENANCE_LOCK_FILE="\${RUNTIME_DIR}/maintenance.lock"
            MAINTENANCE_LOCK_DIR="\${MAINTENANCE_LOCK_FILE}.d"
            validate_inherited_maintenance_lock
          '
        then
          exit 43
        fi
        if MONURA_MODULES_SOURCE_ONLY=1 MONURA_MAINTENANCE_LOCK_TOKEN=wrong \
          TEST_LOCK_RUNTIME="\${TEST_LOCK_RUNTIME}" "\${BASH}" -c '
            source installation/modules.sh
            RUNTIME_DIR="${bashPath(lockRuntime)}"
            MAINTENANCE_LOCK_FILE="\${RUNTIME_DIR}/maintenance.lock"
            MAINTENANCE_LOCK_DIR="\${MAINTENANCE_LOCK_FILE}.d"
            validate_inherited_maintenance_lock
          ' >/dev/null 2>&1
        then
          exit 44
        fi
        if MONURA_MODULES_SOURCE_ONLY=1 TEST_LOCK_RUNTIME="\${TEST_LOCK_RUNTIME}" \
          "\${BASH}" -c '
            source installation/modules.sh
            RUNTIME_DIR="${bashPath(lockRuntime)}"
            MAINTENANCE_LOCK_FILE="\${RUNTIME_DIR}/maintenance.lock"
            MAINTENANCE_LOCK_DIR="\${MAINTENANCE_LOCK_FILE}.d"
            acquire_maintenance_lock child-test
          ' >/dev/null 2>&1
        then
          exit 42
        fi
        release_maintenance_lock
        acquire_maintenance_lock reacquire-test
        release_maintenance_lock
      `,
      environment
    );

    expect(contention.error).toBeUndefined();
    expect(contention.status, contention.stderr).toBe(0);
    expect(fs.existsSync(path.join(lockRuntime, "maintenance.lock.d"))).toBe(false);

    const termination = runBash(
      `
        source installation/modules.sh
        ${configureLock}
        trap release_maintenance_lock EXIT
        trap 'exit 143' TERM
        acquire_maintenance_lock signal-test
        kill -TERM $$
        printf 'continued-after-term\\n'
      `,
      environment
    );

    expect(termination.error).toBeUndefined();
    expect(termination.status).toBe(143);
    expect(termination.stdout).not.toContain("continued-after-term");
    expect(fs.existsSync(path.join(lockRuntime, "maintenance.lock.d"))).toBe(false);
  });

  it("keeps purge target-bound, backup-gated, app-only, and backed by the server contract", () => {
    const modulesScript = fs.readFileSync(
      path.join(process.cwd(), "installation", "modules.sh"),
      "utf8"
    );
    const backupScript = fs.readFileSync(
      path.join(process.cwd(), "installation", "backup.sh"),
      "utf8"
    );
    const restoreScript = fs.readFileSync(
      path.join(process.cwd(), "installation", "restore.sh"),
      "utf8"
    );
    const installScript = fs.readFileSync(
      path.join(process.cwd(), "installation", "install.sh"),
      "utf8"
    );
    const updateScript = fs.readFileSync(
      path.join(process.cwd(), "installation", "update.sh"),
      "utf8"
    );

    expect(modulesScript).toMatch(/acquire_maintenance_lock "modules-\$\{command\}"\s+load_runtime/);
    expect(modulesScript).toMatch(/acquire_maintenance_lock modules-purge\s+load_runtime/);
    expect(installScript).toMatch(/acquire_maintenance_lock install-retry\s+load_runtime/);
    expect(installScript.indexOf("acquire_maintenance_lock install\n")).toBeLessThan(
      installScript.lastIndexOf("write_compose_environment")
    );
    expect(installScript).toContain("publish_generated_file");
    expect(updateScript).toMatch(/acquire_maintenance_lock update\s+load_runtime/);
    expect(backupScript).toMatch(/acquire_maintenance_lock "backup"[\s\S]*?fi\s+load_runtime/);
    expect(restoreScript).toMatch(
      /acquire_maintenance_lock "restore"\s+RESTORE_LOCK_ACQUIRED=1\s+load_runtime/
    );
    expect(modulesScript).toContain("--confirm-purge-module-data=<module>");
    expect(modulesScript).toContain("compose stop monura");
    expect(modulesScript).not.toMatch(/compose stop[^\n]*(?:keycloak|monura-db|keycloak-db)/);
    expect(modulesScript).toContain('MONURA_BACKUP_REASON="module-purge:${module_id}"');
    expect(modulesScript).toContain("node scripts/module-maintenance.mjs apply");
    expect(modulesScript).toContain("verify_enabled_module_databases");
    expect(modulesScript).not.toContain("DROP TABLE");

    expect(backupScript).toContain("pg_restore --list");
    expect(backupScript).toContain("validate_inherited_maintenance_lock");
    expect(backupScript).toContain("sha256sum --check --strict");
    expect(backupScript.indexOf('>"${PARTIAL_BACKUP_DIR}/COMPLETE"')).toBeGreaterThan(
      backupScript.indexOf("sha256sum --check --strict")
    );
    expect(restoreScript.indexOf("Verifying backup checksums")).toBeLessThan(
      restoreScript.indexOf("Stopping application services")
    );
    expect(restoreScript).toContain('persist_enabled_modules "${BACKUP_MODULES}"');
    expect(restoreScript).toContain("restore restoring-monura");
    expect(restoreScript).toContain('"${BACKUP_DIR}"');
  });
});
