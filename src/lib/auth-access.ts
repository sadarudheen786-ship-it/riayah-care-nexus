/**
 * The page the PDF maker opens (quotation-print.tsx). Public, but empty without
 * a signed key that the server makes for one quotation and two minutes.
 */
export const PRINT_PATH = "/quotation-print";
/** The same for one invoice (invoice-print.tsx). */
export const INVOICE_PRINT_PATH = "/invoice-print";
/** The same for the negotiation pack of one hospital (negotiation-print.tsx). */
export const NEGOTIATION_PRINT_PATH = "/negotiation-print";

/** "/opinion" is the public page for a free second opinion (routes/opinion.ts). */
const PUBLIC_AUTH_PATHS = new Set([
  "/login",
  "/reset-password",
  "/opinion",
  PRINT_PATH,
  INVOICE_PRINT_PATH,
  NEGOTIATION_PRINT_PATH,
]);

export function requiresPageAuthentication(pathname: string): boolean {
  if (pathname.startsWith("/api/")) return false;
  return !PUBLIC_AUTH_PATHS.has(pathname) && !isPatientPage(pathname);
}

/**
 * A quotation opened with a patient's private link. No sign-in: the random
 * token in the address is the key, checked on the server.
 */
export function isPatientPage(pathname: string): boolean {
  return /^\/q\/[^/]+\/?$/.test(pathname);
}

/**
 * Where to go after signing in: only a page of this app, never another website
 * that someone put in the link.
 */
export function pageAfterSignIn(next: unknown): string {
  if (typeof next !== "string" || !/^\/(?![/\\])/.test(next)) return "/";
  const here = "https://app.invalid";
  const url = URL.canParse(next, here) ? new URL(next, here) : null;
  if (!url || url.origin !== here || !requiresPageAuthentication(url.pathname)) return "/";
  return url.pathname + url.search + url.hash;
}

export function hasAdminRole(roles: readonly string[]): boolean {
  return roles.includes("admin");
}

/**
 * Roles that may change a lead (assign a coordinator, move its stage, mark it
 * lost or reopen it). The same list as the database's private.is_staff(), which
 * the "Staff can manage cases" policy uses: everyone but "viewer".
 */
const LEAD_MANAGER_ROLES = [
  "admin",
  "coordinator",
  "medical_reviewer",
  "hospital_relations",
  "finance",
  "travel",
];

export function canManageLeads(roles: readonly string[]): boolean {
  return roles.some((role) => LEAD_MANAGER_ROLES.includes(role));
}

/** Pages only admins can open. Other staff are sent to the dashboard. */
const ADMIN_ONLY_PATHS = [
  "/finance",
  "/funnel",
  "/funnel-ads",
  "/incidents",
  "/insights",
  "/reviews",
  "/settings/agents",
  "/settings/ads",
  "/settings/calls",
  "/settings/greetings",
  "/settings/finance",
  "/settings/embassies",
  "/settings/assistant",
  "/settings/health",
  "/settings/social",
  "/settings/brand",
  "/clinic-partners",
  "/weekly-review",
];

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
