import type { ReactNode } from "react";
import { useAppStore } from "@/core/app-store";
import { loadManifest } from "@/core/product/manifests";
import { LocaleSwitcher } from "./locale-switcher";

export function AuthLayout({ children }: { children: ReactNode }) {
  const boot = useAppStore((s) => s.boot);
  const t = useAppStore((s) => s.t);
  const manifest = loadManifest(boot?.product.productId ?? "erp");
  return (
    <div className="relative grid h-full min-h-0 md:grid-cols-[minmax(260px,34%)_1fr]">
      <aside className="flex flex-col justify-between bg-sidebar px-8 py-10 text-sidebar-ink">
        <div>
          <img src={manifest.productLogo} alt="" className="h-11 w-11" />
          <p className="mt-8 text-[12px] tracking-[0.16em] text-sidebar-muted uppercase">Solvaryn</p>
          <h1 className="sv-display mt-2 text-[32px] leading-tight">{manifest.productName}</h1>
          <p className="mt-3 max-w-xs text-[15px] text-sidebar-muted">{t(`product.${manifest.productId}.tagline`)}</p>
        </div>
        <div className="space-y-2 text-[12px] text-sidebar-muted">
          <p>{t("auth.local")}</p>
          <p>v{boot?.product.version}</p>
        </div>
      </aside>
      <main className="relative grid min-h-0 place-items-center overflow-auto bg-canvas p-8">
        <div className="absolute end-4 top-4">
          <LocaleSwitcher />
        </div>
        {children}
      </main>
    </div>
  );
}
