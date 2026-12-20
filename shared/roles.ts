import { ALL_PERMISSIONS } from "./modules";

export interface BuiltInRole {
  code: string;
  permissions: string[];
}

/** Built-in roles created at setup. Administrators may create custom roles. */
export const BUILT_IN_ROLES: BuiltInRole[] = [
  { code: "admin", permissions: ["*"] },
  {
    code: "manager",
    permissions: ALL_PERMISSIONS.filter(
      (p) => !["users.manage", "license.manage", "modules.manage", "backup.manage", "hr.sensitive"].includes(p),
    ),
  },
  {
    code: "cashier",
    permissions: ["dashboard.read", "catalog.read", "customers.read", "pos.read", "pos.sell", "pos.session", "stock.read"],
  },
  {
    code: "accountant",
    permissions: [
      "dashboard.read",
      "catalog.read",
      "customers.read",
      "customers.write",
      "invoice.read",
      "invoice.write",
      "invoice.validate",
      "invoice.payment",
      "finance.read",
      "finance.write",
      "payroll.read",
      "reports.read",
      "pos.read",
    ],
  },
  {
    code: "hr",
    permissions: [
      "dashboard.read",
      "hr.read",
      "hr.write",
      "hr.approve",
      "hr.sensitive",
      "payroll.read",
      "payroll.write",
      "payroll.validate",
      "reports.read",
    ],
  },
  {
    code: "practitioner",
    permissions: [
      "dashboard.read",
      "care.read",
      "care.write",
      "care.medical",
      "care.billing",
      "clinic.read",
      "clinic.write",
      "dental.read",
      "dental.write",
      "lab.read",
      "lab.write",
      "lab.validate",
      "physio.read",
      "physio.write",
      "vet.read",
      "vet.write",
      "pharmacy.read",
      "pharmacy.write",
      "catalog.read",
      "stock.read",
    ],
  },
  {
    code: "reception",
    permissions: ["dashboard.read", "care.read", "care.write", "care.billing", "clinic.read", "dental.read", "lab.read", "physio.read", "vet.read", "vet.write", "pharmacy.read"],
  },
  {
    code: "sales",
    permissions: ["dashboard.read", "catalog.read", "customers.read", "customers.write", "crm.read", "crm.write", "invoice.read", "invoice.write"],
  },
];

export function hasPermission(granted: string[], permission: string): boolean {
  return granted.includes("*") || granted.includes(permission);
}

export function expandPermissions(granted: string[]): string[] {
  return granted.includes("*") ? [...ALL_PERMISSIONS] : granted;
}
