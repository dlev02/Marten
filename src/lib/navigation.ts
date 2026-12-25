import {
  BarChart3,
  CalendarDays,
  ChartNoAxesCombined,
  Gauge,
  Home,
  List,
  PieChart,
  TrendingUp,
  WalletCards,
  type LucideIcon,
} from "lucide-react";
import type { NavPageId } from "../../convex/lib/navigation";

export type NavItemDef = {
  id: NavPageId;
  path: string;
  label: string;
  shortLabel: string;
  icon: LucideIcon;
};

export type ResolvedNavItem = NavItemDef & { visible: boolean };

export const NAV_ITEMS: readonly NavItemDef[] = [
  {
    id: "dashboard",
    path: "/dashboard",
    label: "Dashboard",
    shortLabel: "Dashboard",
    icon: Home,
  },
  {
    id: "accounts",
    path: "/accounts",
    label: "Accounts",
    shortLabel: "Accounts",
    icon: WalletCards,
  },
  {
    id: "transactions",
    path: "/transactions",
    label: "Transactions",
    shortLabel: "Transactions",
    icon: List,
  },
  {
    id: "cash-flow",
    path: "/cash-flow",
    label: "Cash Flow",
    shortLabel: "Cash Flow",
    icon: BarChart3,
  },
  {
    id: "reports",
    path: "/reports",
    label: "Reports",
    shortLabel: "Reports",
    icon: PieChart,
  },
  {
    id: "recurring",
    path: "/recurring",
    label: "Recurring",
    shortLabel: "Recurring",
    icon: CalendarDays,
  },
  {
    id: "investments",
    path: "/investments",
    label: "Investments",
    shortLabel: "Investing",
    icon: ChartNoAxesCombined,
  },
  {
    id: "forecast",
    path: "/forecast",
    label: "Forecast",
    shortLabel: "Forecast",
    icon: TrendingUp,
  },
  {
    id: "credit-scores",
    path: "/credit-scores",
    label: "Credit scores",
    shortLabel: "Credit",
    icon: Gauge,
  },
];

const byId = new Map<string, NavItemDef>(
  NAV_ITEMS.map((item) => [item.id, item]),
);

export function defaultNavigation(): { id: NavPageId; visible: boolean }[] {
  return NAV_ITEMS.map((item) => ({ id: item.id, visible: true }));
}

/**
 * Resolves saved profile navigation preferences into a complete ordered list.
 * Unknown IDs are dropped, newly added app pages are appended as visible, and
 * at least one page is guaranteed to stay visible.
 */
export function resolveNavigation(
  saved?: { id: string; visible: boolean }[] | null,
): ResolvedNavItem[] {
  if (!saved?.length)
    return NAV_ITEMS.map((item) => ({ ...item, visible: true }));
  const seen = new Set<string>();
  const resolved: ResolvedNavItem[] = [];
  for (const entry of saved) {
    const def = byId.get(entry.id);
    if (!def || seen.has(def.id)) continue;
    seen.add(def.id);
    resolved.push({ ...def, visible: entry.visible });
  }
  for (const def of NAV_ITEMS) {
    if (!seen.has(def.id)) resolved.push({ ...def, visible: true });
  }
  if (!resolved.some((item) => item.visible) && resolved.length) {
    resolved[0] = { ...resolved[0], visible: true };
  }
  return resolved;
}

export function isCustomNavigation(
  saved?: { id: string; visible: boolean }[] | null,
): boolean {
  if (!saved?.length) return false;
  const resolved = resolveNavigation(saved);
  return resolved.some(
    (item, index) => !item.visible || item.id !== NAV_ITEMS[index]?.id,
  );
}
