const PUBLIC_AUTH_PATHS = new Set(["/login", "/reset-password"]);

export function requiresPageAuthentication(pathname: string): boolean {
  if (pathname.startsWith("/api/")) return false;
  return !PUBLIC_AUTH_PATHS.has(pathname);
}

export function hasAdminRole(roles: readonly string[]): boolean {
  return roles.includes("admin");
}

/** Pages only admins can open. Other staff are sent to the dashboard. */
const ADMIN_ONLY_PATHS = ["/finance"];

export function isAdminOnlyPath(pathname: string): boolean {
  return ADMIN_ONLY_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}

export type StaffRole = "admin" | "coordinator";

export const STAFF_ROLE_CHOICES: { value: StaffRole; label: string; hint: string }[] = [
  {
    value: "coordinator",
    label: "Staff (coordinator)",
    hint: "Leads, patients and follow-ups. No finance.",
  },
  { value: "admin", label: "Admin", hint: "Everything, including finance and staff." },
];
