/**
 * Solvaryn module catalog. Shared by the main process (activation, guards)
 * and the renderer (navigation, workspace).
 */
export const MODULE_IDS = [
  "core",
  "catalog",
  "stock",
  "pos",
  "invoice",
  "crm",
  "hr",
  "finance",
  "payroll",
  "reports",
  "care",
  "clinic",
  "dental",
  "pharmacy",
  "vet",
  "lab",
  "physio",
] as const;

export type ModuleId = (typeof MODULE_IDS)[number];

export interface ModuleManifest {
  id: ModuleId;
  version: string;
  /** Cannot be deactivated. */
  required?: boolean;
  /** Must be active for this module to be activated. */
  dependsOn: ModuleId[];
  /** Optional integrations: data is shared only when both modules are active. */
  integratesWith: ModuleId[];
  permissions: string[];
}

export const MODULES: Record<ModuleId, ModuleManifest> = {
  core: {
    id: "core",
    version: "1.0.0",
    required: true,
    dependsOn: [],
    integratesWith: [],
    permissions: [
      "dashboard.read",
      "settings.read",
      "settings.write",
      "users.manage",
      "audit.read",
      "backup.manage",
      "license.manage",
      "modules.manage",
      "customers.read",
      "customers.write",
    ],
  },
  catalog: {
    id: "catalog",
    version: "1.0.0",
    dependsOn: [],
    integratesWith: [],
    permissions: ["catalog.read", "catalog.write"],
  },
  stock: {
    id: "stock",
    version: "1.0.0",
    dependsOn: ["catalog"],
    integratesWith: ["pos", "invoice"],
    permissions: ["stock.read", "stock.write", "stock.validate"],
  },
  pos: {
    id: "pos",
    version: "1.0.0",
    dependsOn: ["catalog"],
    integratesWith: ["stock", "finance"],
    permissions: ["pos.read", "pos.sell", "pos.refund", "pos.session"],
  },
  invoice: {
    id: "invoice",
    version: "1.0.0",
    dependsOn: ["catalog"],
    integratesWith: ["stock", "finance", "crm"],
    permissions: ["invoice.read", "invoice.write", "invoice.validate", "invoice.payment"],
  },
  crm: {
    id: "crm",
    version: "1.0.0",
    dependsOn: [],
    integratesWith: ["invoice"],
    permissions: ["crm.read", "crm.write"],
  },
  hr: {
    id: "hr",
    version: "1.0.0",
    dependsOn: [],
    integratesWith: ["payroll"],
    permissions: ["hr.read", "hr.write", "hr.approve", "hr.sensitive"],
  },
  finance: {
    id: "finance",
    version: "1.0.0",
    dependsOn: [],
    integratesWith: ["pos", "invoice", "payroll"],
    permissions: ["finance.read", "finance.write"],
  },
  payroll: {
    id: "payroll",
    version: "1.0.0",
    dependsOn: ["hr"],
    integratesWith: ["finance"],
    permissions: ["payroll.read", "payroll.write", "payroll.validate"],
  },
  reports: {
    id: "reports",
    version: "1.0.0",
    dependsOn: [],
    integratesWith: [],
    permissions: ["reports.read"],
  },
  /* -------------------------------- Santé -------------------------------- */
  care: {
    id: "care",
    version: "1.0.0",
    dependsOn: [],
    integratesWith: ["clinic", "dental", "lab", "physio"],
    permissions: ["care.read", "care.write", "care.medical", "care.billing"],
  },
  clinic: {
    id: "clinic",
    version: "1.0.0",
    dependsOn: ["care"],
    integratesWith: [],
    permissions: ["clinic.read", "clinic.write"],
  },
  dental: {
    id: "dental",
    version: "1.0.0",
    dependsOn: ["care"],
    integratesWith: [],
    permissions: ["dental.read", "dental.write"],
  },
  pharmacy: {
    id: "pharmacy",
    version: "1.0.0",
    dependsOn: ["catalog", "stock"],
    integratesWith: ["pos"],
    permissions: ["pharmacy.read", "pharmacy.write"],
  },
  vet: {
    id: "vet",
    version: "1.0.0",
    dependsOn: [],
    integratesWith: ["stock", "pos"],
    permissions: ["vet.read", "vet.write"],
  },
  lab: {
    id: "lab",
    version: "1.0.0",
    dependsOn: ["care"],
    integratesWith: [],
    permissions: ["lab.read", "lab.write", "lab.validate"],
  },
  physio: {
    id: "physio",
    version: "1.0.0",
    dependsOn: ["care"],
    integratesWith: [],
    permissions: ["physio.read", "physio.write"],
  },
};

export const ALL_PERMISSIONS: string[] = MODULE_IDS.flatMap((id) => MODULES[id].permissions);

export function moduleOfPermission(permission: string): ModuleId {
  for (const id of MODULE_IDS) {
    if (MODULES[id].permissions.includes(permission)) return id;
  }
  return "core";
}

/**
 * Resolve the set of modules that may run, given what the product edition ships,
 * what the license grants and what the administrator deactivated.
 * Dependencies are enforced transitively.
 */
export function resolveActiveModules(
  shipped: ModuleId[],
  licensed: ModuleId[],
  deactivated: ModuleId[],
): ModuleId[] {
  const candidates = new Set<ModuleId>(
    shipped.filter((id) => MODULES[id].required || (licensed.includes(id) && !deactivated.includes(id))),
  );
  candidates.add("core");
  let changed = true;
  while (changed) {
    changed = false;
    for (const id of [...candidates]) {
      if (MODULES[id].dependsOn.some((dep) => !candidates.has(dep))) {
        candidates.delete(id);
        changed = true;
      }
    }
  }
  return MODULE_IDS.filter((id) => candidates.has(id));
}

export function integrationActive(active: ModuleId[], a: ModuleId, b: ModuleId): boolean {
  return active.includes(a) && active.includes(b);
}
