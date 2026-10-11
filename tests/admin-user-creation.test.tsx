// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AdminUserCreation } from "@/components/admin-user-creation";

const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
function fill(confirmation = "synthetic-temporary-password") {
  for (const [label, value] of Object.entries({ "New username": "synthetic", "First name": "Synthetic", "Last name": "User", "Email address": "synthetic@example.invalid", "Temporary password": "synthetic-temporary-password", "Confirm temporary password": confirmation, "Reason for account creation": "Create approved account" })) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  }
}
it("creates a login through Monura only, clears secrets and explains explicit assignment", async () => {
  fetchMock.mockResolvedValue(Response.json({ subject: "synthetic-subject", username: "synthetic", enabled: true }));
  render(<AdminUserCreation configured csrfToken="synthetic-csrf" />); fill();
  fireEvent.click(screen.getByRole("button", { name: "Create user account" }));
  await screen.findByText(/Created synthetic/);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock.mock.calls[0][0]).toBe("/api/admin/users");
  expect(new Headers(fetchMock.mock.calls[0][1]?.headers).get("X-Monura-CSRF")).toBe("synthetic-csrf");
  const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
  expect(body).toMatchObject({ username: "synthetic", reason: "Create approved account", temporaryPassword: "synthetic-temporary-password" });
  expect(body).not.toHaveProperty("householdId"); expect(body).not.toHaveProperty("isInstanceAdmin");
  expect(screen.getByLabelText("Temporary password")).toHaveValue("");
  expect(screen.getByLabelText("Confirm temporary password")).toHaveValue("");
});
it("preserves nonsecret fields after failure, clears passwords and never retries", async () => {
  fetchMock.mockResolvedValue(Response.json({ error: "Search for the account before submitting again." }, { status: 503 }));
  render(<AdminUserCreation configured csrfToken="synthetic-csrf" />); fill();
  fireEvent.click(screen.getByRole("button", { name: "Create user account" }));
  await screen.findByRole("alert");
  await waitFor(() => expect(screen.getByLabelText("Temporary password")).toHaveValue(""));
  expect(screen.getByLabelText("New username")).toHaveValue("synthetic");
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
it("rejects mismatching passwords without a request", () => {
  render(<AdminUserCreation configured csrfToken="synthetic-csrf" />); fill("different-password");
  fireEvent.click(screen.getByRole("button", { name: "Create user account" }));
  expect(screen.getByRole("alert")).toHaveTextContent("do not match"); expect(fetchMock).not.toHaveBeenCalled();
});
it("explains missing configuration and disables submission", () => {
  render(<AdminUserCreation configured={false} csrfToken="synthetic-csrf" />);
  expect(screen.getByRole("status")).toHaveTextContent("not configured");
  expect(screen.getByRole("button", { name: "Create user account" })).toBeDisabled();
});
