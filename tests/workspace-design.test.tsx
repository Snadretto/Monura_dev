// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import React, { useState } from "react";
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EditorDrawer } from "@/components/ui/editor-drawer";
import { WorkspaceTabs } from "@/components/ui/workspace-tabs";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function DrawerExample() {
  const [open, setOpen] = useState(false);
  return <><button onClick={() => setOpen(true)}>Open editor</button>
    <EditorDrawer open={open} label="Example editor" onClose={() => setOpen(false)}>
      <button onClick={() => setOpen(false)}>Close</button>
      <label>Name<input /></label>
      <details><summary>More details</summary><label>Reference<input /></label></details>
      <button>Save</button>
    </EditorDrawer>
  </>;
}

describe("workspace design foundations", () => {
  it("uses valid slash-alpha syntax for all space-separated RGB variables", () => {
    for (const file of ["app/globals.css", "app/workspace.css", "keycloak/themes/monura/login/resources/css/monura-login.css", "keycloak/themes/monura/login/resources/css/compact.css"]) {
      const css = readFileSync(file, "utf8");
      expect(css).not.toMatch(/rgba?\(var\(--[\w-]+\),/);
    }
  });

  it("keeps white primary button text above the normal-text contrast minimum", () => {
    const luminance = (hex: string) => {
      const channels = hex.match(/[a-f\d]{2}/gi)!.map(value => parseInt(value, 16) / 255)
        .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
      return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
    };
    for (const file of ["app/workspace.css", "keycloak/themes/monura/login/resources/css/compact.css"]) {
      const action = readFileSync(file, "utf8").match(/--action:\s*(#[a-f\d]{6})/i)![1];
      expect(1.05 / (luminance(action) + 0.05)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("moves focus into the modal, contains Tab and restores focus after Escape", async () => {
    const user = userEvent.setup();
    render(<DrawerExample />);
    const opener = screen.getByRole("button", { name: "Open editor" });
    await user.click(opener);
    const dialog = screen.getByRole("dialog", { name: "Example editor" });
    expect(within(dialog).getByLabelText("Name")).toHaveFocus();
    expect(document.body.style.overflow).toBe("hidden");
    within(dialog).getByRole("button", { name: "Save" }).focus();
    await user.tab();
    expect(within(dialog).getByRole("button", { name: "Close" })).toHaveFocus();
    await user.tab({ shift: true });
    expect(within(dialog).getByRole("button", { name: "Save" })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
    expect(document.body.style.overflow).toBe("");
  });

  it("opens optional sections when native validation identifies an invalid field", async () => {
    const user = userEvent.setup();
    render(<DrawerExample />);
    await user.click(screen.getByRole("button", { name: "Open editor" }));
    const reference = screen.getByLabelText("Reference");
    expect(reference.closest("details")).not.toHaveAttribute("open");
    fireEvent.invalid(reference);
    expect(reference.closest("details")).toHaveAttribute("open");
  });

  it("restores scrolling when an open editor unmounts", async () => {
    const user = userEvent.setup();
    const view = render(<DrawerExample />);
    await user.click(screen.getByRole("button", { name: "Open editor" }));
    view.unmount();
    expect(document.body.style.overflow).toBe("");
  });

  it("supports arrow, Home and End navigation with a single tab stop", async () => {
    function TabsExample() {
      const [value, setValue] = useState("overview");
      const tabs = [{ id: "overview", label: "Overview" }, { id: "transactions", label: "Transactions" }, { id: "settings", label: "Settings" }];
      return <><WorkspaceTabs id="example" label="Example sections" tabs={tabs} value={value} onChange={setValue} />
        {tabs.map(tab => <section key={tab.id} role="tabpanel" id={`example-panel-${tab.id}`} aria-labelledby={`example-tab-${tab.id}`} hidden={value !== tab.id}>{tab.label} content</section>)}
      </>;
    }
    const user = userEvent.setup();
    render(<TabsExample />);
    screen.getByRole("tab", { name: "Overview" }).focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Transactions" })).toHaveFocus();
    expect(screen.getByRole("tabpanel", { name: "Transactions" })).toBeVisible();
    expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute("tabindex", "-1");
    await user.keyboard("{End}");
    expect(screen.getByRole("tab", { name: "Settings" })).toHaveFocus();
    await user.keyboard("{Home}");
    expect(screen.getByRole("tab", { name: "Overview" })).toHaveFocus();
    await user.keyboard("{ArrowLeft}");
    expect(screen.getByRole("tab", { name: "Settings" })).toHaveFocus();
  });

  it("keeps credential autofill on the actual login without developer setup copy", () => {
    const login = readFileSync("keycloak/themes/monura/login/login.ftl", "utf8");
    expect(login).toContain('autocomplete="username"');
    expect(login).toContain('autocomplete="current-password"');
    expect(login).toContain('action="${url.loginAction}"');
    expect(login).toContain("Welcome to Monura");
    expect(login).not.toContain("What this mount provides");
    expect(login).not.toContain('tabindex="1"');
  });
});
