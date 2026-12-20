import { useEffect, useState } from "react";
import { Copy, Minus, Square, X, WifiOff } from "lucide-react";
import { useAppStore } from "@/core/app-store";
import { loadManifest } from "@/core/product/manifests";

export function TitleBar() {
  const boot = useAppStore((s) => s.boot);
  const online = useAppStore((s) => s.online);
  const t = useAppStore((s) => s.t);
  const [maximized, setMaximized] = useState(false);
  const manifest = loadManifest(boot?.product.productId ?? "erp");
  const bridge = window.solvaryn;

  useEffect(() => {
    if (!bridge) return;
    void bridge.window.isMaximized().then(setMaximized);
    return bridge.onEvent((e) => {
      if (e.type === "window") setMaximized(Boolean((e.payload as { maximized: boolean }).maximized));
    });
  }, [bridge]);

  const btn = "sv-tb-btn grid h-8 w-11 place-items-center text-muted [-webkit-app-region:no-drag] hover:bg-raised hover:text-ink";
  return (
    <header className="sv-titlebar flex h-8 shrink-0 items-center justify-between border-b border-line bg-titlebar text-muted [-webkit-app-region:drag]" onDoubleClick={() => void bridge?.window.toggleMaximize()}>
      <div className="flex min-w-0 items-center gap-2 px-3">
        <img src={manifest.productIcon} alt="" className="h-4 w-4" />
        <span className="truncate text-[12px]">
          {boot?.company?.name ? `${boot.company.name} — ` : ""}
          {boot?.product.productName ?? "Solvaryn"}
        </span>
        {!online ? (
          <span className="ms-2 inline-flex items-center gap-1 rounded bg-raised px-1.5 text-[11px] text-sidebar-muted" title={t("app.offlineHint")}>
            <WifiOff size={11} /> {t("app.offline")}
          </span>
        ) : null}
      </div>
      {bridge ? (
        <div className="flex items-center" dir="ltr">
          <button className={btn} onClick={() => void bridge.window.minimize()} aria-label={t("window.minimize")}>
            <Minus size={14} />
          </button>
          <button className={btn} onClick={() => void bridge.window.toggleMaximize().then(setMaximized)} aria-label={t("window.maximize")}>
            {maximized ? <Copy size={11} className="-scale-x-100" /> : <Square size={11} />}
          </button>
          <button className={`${btn} hover:!bg-[#c42b1c] hover:!text-white`} onClick={() => void bridge.window.close()} aria-label={t("window.close")}>
            <X size={15} />
          </button>
        </div>
      ) : null}
    </header>
  );
}
