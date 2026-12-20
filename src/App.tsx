import { Component, useEffect, type ReactNode } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { ShieldOff } from "lucide-react";
import type { ModuleId } from "@shared/modules";
import { useAppStore } from "./core/app-store";
import { hasBridge } from "./lib/rpc";
import { AppShell } from "./app/shell/AppShell";
import { LoginPage, SetupPage } from "./app/pages/AuthPages";
import { DashboardPage } from "./app/pages/DashboardPage";
import { CheckoutPage } from "./app/pages/pos/CheckoutPage";
import { PosSalesPage, PosSessionsPage } from "./app/pages/pos/PosPages";
import { CategoriesPage, InventoriesPage, InventoryDetailPage, ProductsPage, StockLevelsPage, StockMovesPage, SuppliersPage, WarehousesPage } from "./app/pages/stock/StockPages";
import { InvoiceDetailPage, InvoiceEditorPage, InvoiceListPage } from "./app/pages/invoice/InvoicePages";
import { ActivitiesPage, CustomersPage, LeadsPage, PipelinePage } from "./app/pages/crm/CrmPages";
import { DepartmentsPage, EmployeesPage, LeavesPage } from "./app/pages/hr/HrPages";
import { PayrollRunPage, PayrollRunsPage } from "./app/pages/payroll/PayrollPages";
import { AccountsPage, FinanceOverviewPage, TransactionsPage } from "./app/pages/finance/FinancePages";
import { ReportsPage } from "./app/pages/ReportsPage";
import { AuditPage, BackupsPage, LicensePage, ModulesPage, NotificationsPage, RolesPage, UsersPage } from "./app/pages/admin/AdminPages";
import { SettingsPage } from "./app/pages/admin/SettingsPage";
import { AgendaPage, CertificatesPage, PatientFilePage, PatientsPage, PractitionersPage, PrescriptionsPage, VisitsPage } from "./app/pages/health/CarePages";
import {
  AnimalFilePage,
  AnimalsPage,
  DentalActsPage,
  DentalChartPage,
  DentalTreatmentsPage,
  ExpiryPage,
  LabRequestPage,
  LabRequestsPage,
  LabTestsPage,
  LotsPage,
  PharmacyPrescriptionsPage,
  PhysioPlanPage,
  PhysioPlansPage,
  PhysioSessionsPage,
  VaccinationsPage,
  VetVisitsPage,
} from "./app/pages/health/TradePages";
import { CareRemindersPage, VetRemindersPage } from "./app/pages/health/RemindersPage";
import { Button } from "./shared/ui/button";
import { ConfirmHost } from "./shared/ui/dialog";
import { EmptyState, ErrorState } from "./shared/ui/empty-state";
import { Spinner } from "./shared/ui/spinner";
import { ToastViewport } from "./shared/ui/toast";

/** Renders children only when one of the modules is active and the user has one of the permissions. */
function Guard({ modules, permissions, children }: { modules: ModuleId[]; permissions: string[]; children: ReactNode }) {
  const isActive = useAppStore((s) => s.isActive);
  const can = useAppStore((s) => s.can);
  const t = useAppStore((s) => s.t);
  if (!modules.some(isActive)) return <EmptyState icon={<ShieldOff size={28} />} title={t("guard.moduleTitle")} body={t("guard.moduleBody")} />;
  if (!permissions.some(can)) return <EmptyState icon={<ShieldOff size={28} />} title={t("guard.permissionTitle")} body={t("guard.permissionBody")} />;
  return children;
}

const g = (modules: ModuleId[], permissions: string[], el: ReactNode) => (
  <Guard modules={modules} permissions={permissions}>
    {el}
  </Guard>
);

class ErrorBoundary extends Component<{ children: ReactNode; resetKey: string }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidUpdate(prev: { resetKey: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }
  render() {
    if (!this.state.error) return this.props.children;
    const t = useAppStore.getState().t;
    return (
      <ErrorState
        title={t("error.crash")}
        body={this.state.error.message}
        action={<Button onClick={() => this.setState({ error: null })}>{t("common.retry")}</Button>}
      />
    );
  }
}

function Routed() {
  const location = useLocation();
  return (
    <ErrorBoundary resetKey={location.pathname}>
      <Routes>
        <Route path="/" element={g(["core"], ["dashboard.read"], <DashboardPage />)} />
        <Route path="/notifications" element={<NotificationsPage />} />
        <Route path="/care/agenda" element={g(["care"], ["care.read"], <AgendaPage />)} />
        <Route path="/care/reminders" element={g(["care"], ["care.read"], <CareRemindersPage />)} />
        <Route path="/care/patients" element={g(["care"], ["care.read"], <PatientsPage />)} />
        <Route path="/care/patients/:id" element={g(["care"], ["care.read"], <PatientFilePage />)} />
        <Route path="/care/visits" element={g(["care"], ["care.read"], <VisitsPage />)} />
        <Route path="/care/practitioners" element={g(["care"], ["care.read"], <PractitionersPage />)} />
        <Route path="/clinic/prescriptions" element={g(["clinic"], ["clinic.read"], <PrescriptionsPage />)} />
        <Route path="/clinic/certificates" element={g(["clinic"], ["clinic.read"], <CertificatesPage />)} />
        <Route path="/dental/chart" element={g(["dental"], ["dental.read"], <DentalChartPage />)} />
        <Route path="/dental/treatments" element={g(["dental"], ["dental.read"], <DentalTreatmentsPage />)} />
        <Route path="/dental/acts" element={g(["dental"], ["dental.read"], <DentalActsPage />)} />
        <Route path="/pharmacy/lots" element={g(["pharmacy"], ["pharmacy.read"], <LotsPage />)} />
        <Route path="/pharmacy/expiry" element={g(["pharmacy"], ["pharmacy.read"], <ExpiryPage />)} />
        <Route path="/pharmacy/prescriptions" element={g(["pharmacy"], ["pharmacy.read"], <PharmacyPrescriptionsPage />)} />
        <Route path="/vet/animals" element={g(["vet"], ["vet.read"], <AnimalsPage />)} />
        <Route path="/vet/animals/:id" element={g(["vet"], ["vet.read"], <AnimalFilePage />)} />
        <Route path="/vet/visits" element={g(["vet"], ["vet.read"], <VetVisitsPage />)} />
        <Route path="/vet/vaccinations" element={g(["vet"], ["vet.read"], <VaccinationsPage />)} />
        <Route path="/vet/reminders" element={g(["vet"], ["vet.read"], <VetRemindersPage />)} />
        <Route path="/lab/requests" element={g(["lab"], ["lab.read"], <LabRequestsPage />)} />
        <Route path="/lab/requests/:id" element={g(["lab"], ["lab.read"], <LabRequestPage />)} />
        <Route path="/lab/tests" element={g(["lab"], ["lab.read"], <LabTestsPage />)} />
        <Route path="/physio/plans" element={g(["physio"], ["physio.read"], <PhysioPlansPage />)} />
        <Route path="/physio/plans/:id" element={g(["physio"], ["physio.read"], <PhysioPlanPage />)} />
        <Route path="/physio/sessions" element={g(["physio"], ["physio.read"], <PhysioSessionsPage />)} />
        <Route path="/pos" element={g(["pos"], ["pos.sell", "pos.session"], <CheckoutPage />)} />
        <Route path="/pos/sales" element={g(["pos"], ["pos.read"], <PosSalesPage />)} />
        <Route path="/pos/sessions" element={g(["pos"], ["pos.read"], <PosSessionsPage />)} />
        <Route path="/invoices" element={g(["invoice"], ["invoice.read"], <InvoiceListPage key="invoice" kind="invoice" />)} />
        <Route path="/quotes" element={g(["invoice"], ["invoice.read"], <InvoiceListPage key="quote" kind="quote" />)} />
        <Route path="/credit-notes" element={g(["invoice"], ["invoice.read"], <InvoiceListPage key="credit_note" kind="credit_note" />)} />
        <Route path="/invoices/new" element={g(["invoice"], ["invoice.write"], <InvoiceEditorPage />)} />
        <Route path="/invoices/:id/edit" element={g(["invoice"], ["invoice.write"], <InvoiceEditorPage />)} />
        <Route path="/invoices/:id" element={g(["invoice"], ["invoice.read"], <InvoiceDetailPage />)} />
        <Route path="/customers" element={g(["invoice", "crm", "pos"], ["customers.read"], <CustomersPage />)} />
        <Route path="/crm/pipeline" element={g(["crm"], ["crm.read"], <PipelinePage />)} />
        <Route path="/crm/leads" element={g(["crm"], ["crm.read"], <LeadsPage />)} />
        <Route path="/crm/activities" element={g(["crm"], ["crm.read"], <ActivitiesPage />)} />
        <Route path="/products" element={g(["catalog"], ["catalog.read"], <ProductsPage />)} />
        <Route path="/categories" element={g(["catalog"], ["catalog.read"], <CategoriesPage />)} />
        <Route path="/stock" element={g(["stock"], ["stock.read"], <StockLevelsPage />)} />
        <Route path="/stock/moves" element={g(["stock"], ["stock.read"], <StockMovesPage />)} />
        <Route path="/stock/inventories" element={g(["stock"], ["stock.read"], <InventoriesPage />)} />
        <Route path="/stock/inventories/:id" element={g(["stock"], ["stock.read"], <InventoryDetailPage />)} />
        <Route path="/warehouses" element={g(["stock"], ["stock.read"], <WarehousesPage />)} />
        <Route path="/suppliers" element={g(["stock"], ["stock.read"], <SuppliersPage />)} />
        <Route path="/hr/employees" element={g(["hr"], ["hr.read"], <EmployeesPage />)} />
        <Route path="/hr/departments" element={g(["hr"], ["hr.read"], <DepartmentsPage />)} />
        <Route path="/hr/leaves" element={g(["hr"], ["hr.read"], <LeavesPage />)} />
        <Route path="/payroll" element={g(["payroll"], ["payroll.read"], <PayrollRunsPage />)} />
        <Route path="/payroll/:id" element={g(["payroll"], ["payroll.read"], <PayrollRunPage />)} />
        <Route path="/finance" element={g(["finance"], ["finance.read"], <FinanceOverviewPage />)} />
        <Route path="/finance/transactions" element={g(["finance"], ["finance.read"], <TransactionsPage />)} />
        <Route path="/finance/accounts" element={g(["finance"], ["finance.read"], <AccountsPage />)} />
        <Route path="/reports" element={g(["reports"], ["reports.read"], <ReportsPage />)} />
        <Route path="/admin/users" element={g(["core"], ["users.manage"], <UsersPage />)} />
        <Route path="/admin/roles" element={g(["core"], ["users.manage"], <RolesPage />)} />
        <Route path="/admin/audit" element={g(["core"], ["audit.read"], <AuditPage />)} />
        <Route path="/admin/backups" element={g(["core"], ["backup.manage"], <BackupsPage />)} />
        <Route path="/admin/modules" element={g(["core"], ["modules.manage", "license.manage"], <ModulesPage />)} />
        <Route path="/admin/license" element={g(["core"], ["license.manage"], <LicensePage />)} />
        <Route path="/settings" element={g(["core"], ["settings.read"], <SettingsPage />)} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </ErrorBoundary>
  );
}

export default function App() {
  const status = useAppStore((s) => s.status);
  const boot = useAppStore((s) => s.boot);
  const error = useAppStore((s) => s.error);
  const hydrate = useAppStore((s) => s.hydrate);
  const t = useAppStore((s) => s.t);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  let content: ReactNode;
  if (!hasBridge()) {
    content = (
      <div className="grid h-full place-items-center p-8">
        <ErrorState title="Solvaryn" body={t("error.noBridge")} />
      </div>
    );
  } else if (status === "loading" || (!boot && status !== "error")) {
    content = (
      <div className="grid h-full place-items-center text-muted">
        <Spinner size={28} />
      </div>
    );
  } else if (status === "error" || !boot) {
    content = (
      <div className="grid h-full place-items-center p-8">
        <ErrorState title={t("error.startup")} body={error ?? ""} action={<Button onClick={() => void hydrate()}>{t("common.retry")}</Button>} />
      </div>
    );
  } else if (boot.needsSetup) content = <SetupPage />;
  else if (!boot.session) content = <LoginPage />;
  else
    content = (
      <AppShell>
        <Routed />
      </AppShell>
    );

  return (
    <>
      {content}
      <ToastViewport />
      <ConfirmHost />
    </>
  );
}
