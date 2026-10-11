// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { fireEvent } from "@testing-library/react";
import { createHouseholdDraftGuard } from "@/lib/client/household-drafts";
let disconnect: (() => void) | undefined;
afterEach(() => { disconnect?.(); document.body.replaceChildren(); });
function setup() {
  const root = document.createElement("div");
  root.innerHTML = '<input aria-label="Search" value=""><form><input aria-label="Name" value="saved"><input type="checkbox"></form><article data-household-draft><button data-household-edit>Remove cost item</button></article>';
  document.body.append(root);
  const guard = createHouseholdDraftGuard(); disconnect = guard.attach(root);
  return { root, guard, input: root.querySelector<HTMLFormElement>("form")!.querySelector<HTMLInputElement>("input")! };
}
describe("household draft guard", () => {
  it("ignores filters and untouched asynchronous population but checks the current edited value", () => {
    const { root, guard, input } = setup();
    fireEvent.input(root.firstChild!, { target: { value: "query" } });
    input.value = "loaded";
    expect(guard.hasChanges()).toBe(false);
    fireEvent.focusIn(input);
    fireEvent.input(input, { target: { value: "changed" } });
    expect(guard.hasChanges()).toBe(true);
    fireEvent.input(input, { target: { value: "loaded" } });
    expect(guard.hasChanges()).toBe(false);
  });
  it("guards checkboxes and stops tracking a closed editor", () => {
    const { root, guard } = setup();
    fireEvent.click(root.querySelector('input[type="checkbox"]')!);
    expect(guard.hasChanges()).toBe(true);
    root.querySelector("form")!.remove();
    expect(guard.hasChanges()).toBe(false);
  });
  it("guards structural OCR edits even when the removed field no longer exists", () => {
    const { root, guard } = setup();
    fireEvent.click(root.querySelector("button")!);
    expect(guard.hasChanges()).toBe(true);
    root.querySelector("article")!.remove();
    expect(guard.hasChanges()).toBe(false);
  });
  it("captures editors inserted after lazy module mounting", async () => {
    const { root, guard } = setup();
    const form = document.createElement("form"); form.innerHTML = '<textarea>initial</textarea>';
    root.append(form);
    await Promise.resolve();
    fireEvent.input(form.firstChild!, { target: { value: "draft" } });
    expect(guard.hasChanges()).toBe(true);
  });
});
