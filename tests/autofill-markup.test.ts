import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

describe("password-manager form semantics", () => {
  it("marks the pantry item editor and all of its fields as non-credential data", () => {
    const component = readFileSync(
      path.resolve(process.cwd(), "components/modules/pantry/pantry-app.tsx"),
      "utf8"
    );
    const itemForm = component.match(
      /<form(?=[^>]*className="item-form")[^>]*>[\s\S]*?<\/form>/
    )?.[0];

    expect(itemForm).toBeDefined();
    expect(itemForm).toContain('autoComplete="off"');
    expect(itemForm?.match(/data-form-type="other"/g)).toHaveLength(9);
  });

  it("identifies only the credential controls in the Keycloak login form", () => {
    const template = readFileSync(
      path.resolve(process.cwd(), "keycloak/themes/monura/login/login.ftl"),
      "utf8"
    );

    expect(template).toMatch(/<form id="kc-form-login"[^>]*data-form-type="login"/);
    expect(template.match(/data-form-type="username"/g)).toHaveLength(2);
    expect(template.match(/data-form-type="password"/g)).toHaveLength(1);
  });
});
