import pos from "../../../products/pos/manifest.json";
import stock from "../../../products/stock/manifest.json";
import invoice from "../../../products/invoice/manifest.json";
import erp from "../../../products/erp/manifest.json";
import crm from "../../../products/crm/manifest.json";
import hr from "../../../products/hr/manifest.json";
import finance from "../../../products/finance/manifest.json";
import payroll from "../../../products/payroll/manifest.json";
import clinic from "../../../products/clinic/manifest.json";
import dental from "../../../products/dental/manifest.json";
import pharmacy from "../../../products/pharmacy/manifest.json";
import vet from "../../../products/vet/manifest.json";
import lab from "../../../products/lab/manifest.json";
import physio from "../../../products/physio/manifest.json";

export type ProductManifest = typeof erp;

const MANIFESTS: Record<string, ProductManifest> = { pos, stock, invoice, erp, crm, hr, finance, payroll, clinic, dental, pharmacy, vet, lab, physio };

export function loadManifest(productId: string): ProductManifest {
  return MANIFESTS[productId] ?? erp;
}
