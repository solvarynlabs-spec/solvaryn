import { NavLink } from "react-router-dom";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useAppStore } from "@/core/app-store";
import { loadManifest } from "@/core/product/manifests";
import { cn } from "@/shared/lib/cn";
import { NAV_GROUPS, visibleNav, type NavItem } from "../nav";

export function Sidebar() {
  const collapsed = useAppStore((s) => s.sidebarCollapsed);
  const toggle = useAppStore((s) => s.toggleSidebar);
  const boot = useAppStore((s) => s.boot);
  const t = useAppStore((s) => s.t);
  const isActive = useAppStore((s) => s.isActive);
  const can = useAppStore((s) => s.can);
  const manifest = loadManifest(boot?.product.productId ?? "erp");
  const items = visibleNav(isActive, can).filter((i) => !i.hidden);

  return (
    <aside className={cn("sv-side flex h-full shrink-0 flex-col border-e border-line bg-sidebar text-sidebar-ink transition-[width] duration-150", collapsed ? "w-[60px]" : "w-[236px]")}>
      <div className="flex items-center gap-3 px-3.5 py-4">
        <img src={manifest.productIcon} alt="" className="h-8 w-8 shrink-0" />
        {!collapsed && (
          <div className="min-w-0">
            <div className="truncate text-[14px] font-semibold">{boot?.product.productName}</div>
            <div className="truncate text-[11px] text-sidebar-muted">{boot?.company?.name ?? t(`product.${manifest.productId}.tagline`)}</div>
          </div>
        )}
      </div>
      <nav className="flex flex-1 flex-col gap-3 overflow-y-auto overflow-x-hidden px-2 pb-3" aria-label={t("nav.main")}>
        {NAV_GROUPS.map((group) => {
          const groupItems = items.filter((i) => i.group === group);
          if (!groupItems.length) return null;
          return (
            <div key={group}>
              {!collapsed && group !== "overview" ? <div className="sv-side-group px-2.5 pb-1 text-[10.5px] font-semibold tracking-[0.08em] text-faint uppercase">{t(`nav.group.${group}`)}</div> : null}
              <div className="flex flex-col gap-0.5">
                {groupItems.map((item) => (
                  <Item key={item.path} item={item} collapsed={collapsed} label={t(item.label)} />
                ))}
              </div>
            </div>
          );
        })}
      </nav>
      <button
        onClick={toggle}
        className="sv-side-foot flex items-center gap-2 border-t border-line px-4 py-3 text-[12px] text-sidebar-muted hover:text-sidebar-ink"
        aria-label={collapsed ? t("nav.expand") : t("nav.collapse")}
        title="Ctrl+B"
      >
        {collapsed ? <PanelLeftOpen size={16} className="sv-flip" /> : <PanelLeftClose size={16} className="sv-flip" />}
        {!collapsed && t("nav.collapse")}
      </button>
    </aside>
  );
}

function Item({ item, collapsed, label }: { item: NavItem; collapsed: boolean; label: string }) {
  const Icon = item.icon;
  return (
    <NavLink
      to={item.path}
      end={item.path === "/" || item.path === "/pos" || item.path === "/stock" || item.path === "/finance"}
      title={collapsed ? label : undefined}
      className={({ isActive }) =>
        cn(
          "sv-side-item group flex items-center gap-2.5 rounded-[var(--sv-radius)] px-2.5 py-[6px] text-[13px] text-sidebar-muted hover:bg-raised hover:text-sidebar-ink",
          isActive && "sv-active bg-sidebar-active font-medium text-accent hover:bg-sidebar-active hover:text-accent",
        )
      }
    >
      <Icon size={16} className="shrink-0 opacity-90" />
      {!collapsed && <span className="truncate">{label}</span>}
    </NavLink>
  );
}
