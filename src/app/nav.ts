import {
  Activity,
  BellRing,
  BriefcaseMedical,
  CalendarClock,
  FileHeart,
  FlaskConical,
  Hourglass,
  ListOrdered,
  PawPrint,
  Pill,
  ScrollText,
  Smile,
  Stethoscope,
  Syringe,
  TestTubes,
  UserRound,
  BarChart3,
  Bell,
  Boxes,
  Briefcase,
  Building2,
  CalendarDays,
  ClipboardList,
  Contact,
  CreditCard,
  DatabaseBackup,
  FileMinus,
  FileSignature,
  FileText,
  History,
  KeyRound,
  Landmark,
  LayoutDashboard,
  ListChecks,
  Package,
  Puzzle,
  Receipt,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Tags,
  Target,
  Truck,
  UserCog,
  Users,
  Wallet,
  Warehouse,
  type LucideIcon,
} from "lucide-react";
import type { ModuleId } from "@shared/modules";

export type NavGroup = "overview" | "care" | "sales" | "operations" | "people" | "finance" | "admin";

export interface NavItem {
  path: string;
  label: string;
  icon: LucideIcon;
  /** The item is shown when any of these modules is active. */
  modules: ModuleId[];
  /** The item is shown when the user has any of these permissions. */
  permissions: string[];
  group: NavGroup;
  /** Keyboard shortcut index (Alt+digit) assigned to main entries. */
  hidden?: boolean;
}

export const NAV: NavItem[] = [
  { path: "/", label: "nav.dashboard", icon: LayoutDashboard, modules: ["core"], permissions: ["dashboard.read"], group: "overview" },
  { path: "/notifications", label: "nav.notifications", icon: Bell, modules: ["core"], permissions: ["dashboard.read"], group: "overview", hidden: true },

  { path: "/care/agenda", label: "nav.agenda", icon: CalendarClock, modules: ["care"], permissions: ["care.read"], group: "care" },
  { path: "/care/reminders", label: "nav.reminders", icon: BellRing, modules: ["care"], permissions: ["care.read"], group: "care" },
  { path: "/care/patients", label: "nav.patients", icon: UserRound, modules: ["care"], permissions: ["care.read"], group: "care" },
  { path: "/care/visits", label: "nav.visits", icon: Stethoscope, modules: ["care"], permissions: ["care.read"], group: "care" },
  { path: "/clinic/prescriptions", label: "nav.prescriptions", icon: ScrollText, modules: ["clinic"], permissions: ["clinic.read"], group: "care" },
  { path: "/clinic/certificates", label: "nav.certificates", icon: FileHeart, modules: ["clinic"], permissions: ["clinic.read"], group: "care" },
  { path: "/dental/chart", label: "nav.dentalChart", icon: Smile, modules: ["dental"], permissions: ["dental.read"], group: "care" },
  { path: "/dental/treatments", label: "nav.dentalTreatments", icon: ListOrdered, modules: ["dental"], permissions: ["dental.read"], group: "care" },
  { path: "/dental/acts", label: "nav.dentalActs", icon: BriefcaseMedical, modules: ["dental"], permissions: ["dental.read"], group: "care" },
  { path: "/lab/requests", label: "nav.labRequests", icon: TestTubes, modules: ["lab"], permissions: ["lab.read"], group: "care" },
  { path: "/lab/tests", label: "nav.labTests", icon: FlaskConical, modules: ["lab"], permissions: ["lab.read"], group: "care" },
  { path: "/physio/plans", label: "nav.physioPlans", icon: Activity, modules: ["physio"], permissions: ["physio.read"], group: "care" },
  { path: "/physio/sessions", label: "nav.physioSessions", icon: ListOrdered, modules: ["physio"], permissions: ["physio.read"], group: "care" },
  { path: "/pharmacy/prescriptions", label: "nav.pharmacyPrescriptions", icon: ScrollText, modules: ["pharmacy"], permissions: ["pharmacy.read"], group: "care" },
  { path: "/pharmacy/lots", label: "nav.lots", icon: Pill, modules: ["pharmacy"], permissions: ["pharmacy.read"], group: "care" },
  { path: "/pharmacy/expiry", label: "nav.expiry", icon: Hourglass, modules: ["pharmacy"], permissions: ["pharmacy.read"], group: "care" },
  { path: "/vet/animals", label: "nav.animals", icon: PawPrint, modules: ["vet"], permissions: ["vet.read"], group: "care" },
  { path: "/vet/visits", label: "nav.vetVisits", icon: Stethoscope, modules: ["vet"], permissions: ["vet.read"], group: "care" },
  { path: "/vet/vaccinations", label: "nav.vaccinations", icon: Syringe, modules: ["vet"], permissions: ["vet.read"], group: "care" },
  { path: "/vet/reminders", label: "nav.reminders", icon: BellRing, modules: ["vet"], permissions: ["vet.read"], group: "care" },
  { path: "/care/practitioners", label: "nav.practitioners", icon: BriefcaseMedical, modules: ["care"], permissions: ["care.read"], group: "admin" },

  { path: "/pos", label: "nav.checkout", icon: ShoppingCart, modules: ["pos"], permissions: ["pos.sell"], group: "sales" },
  { path: "/pos/sales", label: "nav.posSales", icon: Receipt, modules: ["pos"], permissions: ["pos.read"], group: "sales" },
  { path: "/pos/sessions", label: "nav.posSessions", icon: Wallet, modules: ["pos"], permissions: ["pos.read"], group: "sales" },
  { path: "/invoices", label: "nav.invoices", icon: FileText, modules: ["invoice"], permissions: ["invoice.read"], group: "sales" },
  { path: "/quotes", label: "nav.quotes", icon: FileSignature, modules: ["invoice"], permissions: ["invoice.read"], group: "sales" },
  { path: "/credit-notes", label: "nav.creditNotes", icon: FileMinus, modules: ["invoice"], permissions: ["invoice.read"], group: "sales" },
  { path: "/customers", label: "nav.customers", icon: Contact, modules: ["invoice", "crm", "pos"], permissions: ["customers.read"], group: "sales" },
  { path: "/crm/pipeline", label: "nav.pipeline", icon: Briefcase, modules: ["crm"], permissions: ["crm.read"], group: "sales" },
  { path: "/crm/leads", label: "nav.leads", icon: Target, modules: ["crm"], permissions: ["crm.read"], group: "sales" },
  { path: "/crm/activities", label: "nav.activities", icon: ListChecks, modules: ["crm"], permissions: ["crm.read"], group: "sales" },

  { path: "/products", label: "nav.products", icon: Package, modules: ["catalog"], permissions: ["catalog.read"], group: "operations" },
  { path: "/categories", label: "nav.categories", icon: Tags, modules: ["catalog"], permissions: ["catalog.read"], group: "operations" },
  { path: "/stock", label: "nav.stockLevels", icon: Boxes, modules: ["stock"], permissions: ["stock.read"], group: "operations" },
  { path: "/stock/moves", label: "nav.stockMoves", icon: History, modules: ["stock"], permissions: ["stock.read"], group: "operations" },
  { path: "/stock/inventories", label: "nav.inventories", icon: ClipboardList, modules: ["stock"], permissions: ["stock.read"], group: "operations" },
  { path: "/warehouses", label: "nav.warehouses", icon: Warehouse, modules: ["stock"], permissions: ["stock.read"], group: "operations" },
  { path: "/suppliers", label: "nav.suppliers", icon: Truck, modules: ["stock"], permissions: ["stock.read"], group: "operations" },

  { path: "/hr/employees", label: "nav.employees", icon: Users, modules: ["hr"], permissions: ["hr.read"], group: "people" },
  { path: "/hr/departments", label: "nav.departments", icon: Building2, modules: ["hr"], permissions: ["hr.read"], group: "people" },
  { path: "/hr/leaves", label: "nav.leaves", icon: CalendarDays, modules: ["hr"], permissions: ["hr.read"], group: "people" },
  { path: "/payroll", label: "nav.payroll", icon: CreditCard, modules: ["payroll"], permissions: ["payroll.read"], group: "people" },

  { path: "/finance", label: "nav.financeOverview", icon: Landmark, modules: ["finance"], permissions: ["finance.read"], group: "finance" },
  { path: "/finance/transactions", label: "nav.transactions", icon: Receipt, modules: ["finance"], permissions: ["finance.read"], group: "finance" },
  { path: "/finance/accounts", label: "nav.accounts", icon: Wallet, modules: ["finance"], permissions: ["finance.read"], group: "finance" },
  { path: "/reports", label: "nav.reports", icon: BarChart3, modules: ["reports"], permissions: ["reports.read"], group: "finance" },

  { path: "/admin/users", label: "nav.users", icon: UserCog, modules: ["core"], permissions: ["users.manage"], group: "admin" },
  { path: "/admin/roles", label: "nav.roles", icon: ShieldCheck, modules: ["core"], permissions: ["users.manage"], group: "admin" },
  { path: "/admin/audit", label: "nav.audit", icon: History, modules: ["core"], permissions: ["audit.read"], group: "admin" },
  { path: "/admin/backups", label: "nav.backups", icon: DatabaseBackup, modules: ["core"], permissions: ["backup.manage"], group: "admin" },
  { path: "/admin/modules", label: "nav.modules", icon: Puzzle, modules: ["core"], permissions: ["modules.manage", "license.manage"], group: "admin" },
  { path: "/admin/license", label: "nav.license", icon: KeyRound, modules: ["core"], permissions: ["license.manage"], group: "admin" },
  { path: "/settings", label: "nav.settings", icon: Settings, modules: ["core"], permissions: ["settings.read"], group: "admin" },
];

export const NAV_GROUPS: NavGroup[] = ["overview", "care", "sales", "operations", "people", "finance", "admin"];

export function visibleNav(isActive: (m: ModuleId) => boolean, can: (p: string) => boolean): NavItem[] {
  return NAV.filter((item) => item.modules.some(isActive) && item.permissions.some(can));
}
