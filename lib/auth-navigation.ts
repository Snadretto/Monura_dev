// Shared by the login client and server; reject browser URL normalization tricks.
export function sanitizeNextPath(value: string | null | undefined): string {
  const next = (value || "/").trim();
  if (!next.startsWith("/") || next.startsWith("//") || /[\\\u0000-\u0020\u007f]/.test(next)) return "/";
  const parsed = new URL(next, "https://monura.invalid");
  if (parsed.origin !== "https://monura.invalid" || parsed.pathname.startsWith("/auth/") ||
      parsed.pathname === "/login" || parsed.pathname === "/households") return "/";
  return `${parsed.pathname}${parsed.search}${parsed.hash}`;
}
