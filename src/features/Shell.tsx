import { lazy, Suspense, useEffect, useState, type ReactElement } from "react";
import { NavLink, Route, Routes, useLocation } from "react-router-dom";
import { useAuthActions } from "@convex-dev/auth/react";
import { useTheme } from "next-themes";
import { useAmountsHidden, setAmountsHidden } from "../lib/amountVisibility";
import {
  ChevronDown,
  LogOut,
  MoreHorizontal,
  PanelLeft,
  CircleHelp,
  Moon,
  Search,
  Settings2,
  Sparkles,
  Sun,
  ExternalLink,
  Heart,
  MessageSquare,
  Eye,
  EyeOff,
} from "lucide-react";
import * as Tooltip from "@radix-ui/react-tooltip";
import { useSidebarLabels } from "../lib/sidebarLabels";
import * as Popover from "@radix-ui/react-popover";
import { profileAvatarUrl } from "../lib/profileAvatar";
import { useData } from "../lib/data";
import { resolveNavigation, type ResolvedNavItem } from "../lib/navigation";
import {
  Avatar,
  Loading,
  IconButton,
  Modal,
  useTask,
} from "../components/folio/ui";
import { Brand } from "./Auth";
import { GlobalSearch } from "./search/GlobalSearch";
import { DemoBanner } from "./Demo";
import { ReminderDispatcher } from "./ReminderDispatcher";
import { ImportJobStatus } from "./transactions/ImportJobStatus";
import { exitDemo, isDemoSession } from "../lib/demo";
import { RouteErrorBoundary } from "../components/folio/RouteErrorBoundary";
import { FeedbackDialog } from "./Feedback";
import { getConnectionIssues } from "./accounts/connectionIssues";
const loadDashboard = () => import("./Dashboard");
const loadAccounts = () => import("./Accounts");
const loadTransactions = () => import("./Transactions");
const loadReports = () => import("./Reports");
const loadRecurring = () => import("./Recurring");
const Dashboard = lazy(() =>
  loadDashboard().then((module) => ({ default: module.Dashboard })),
);
const Accounts = lazy(() =>
  loadAccounts().then((module) => ({ default: module.Accounts })),
);
const Transactions = lazy(() =>
  loadTransactions().then((module) => ({ default: module.Transactions })),
);
const CashFlow = lazy(() =>
  loadReports().then((module) => ({ default: module.CashFlow })),
);
const Reports = lazy(() =>
  loadReports().then((module) => ({ default: module.Reports })),
);
const Recurring = lazy(() =>
  loadRecurring().then((module) => ({ default: module.Recurring })),
);
const Investments = lazy(() =>
  import("./Investments").then((module) => ({ default: module.Investments })),
);
const Forecast = lazy(() =>
  import("./Forecast").then((module) => ({ default: module.Forecast })),
);
const CreditScores = lazy(() =>
  import("./CreditScores").then((module) => ({ default: module.CreditScores })),
);
const Settings = lazy(() =>
  import("./Settings").then((module) => ({ default: module.Settings })),
);
const Support = lazy(() =>
  import("./Support").then((module) => ({ default: module.Support })),
);
import { AddAccount } from "./accounts/AddAccount";
import { PlaidLinkFlow } from "./accounts/PlaidLinkFlow";

export function Shell() {
  const location = useLocation();
  const data = useData();
  const visibleNav = resolveNavigation(data.profile?.navigation).filter(
    (item) => item.visible,
  );
  const firstPath = visibleNav[0]?.path ?? "/dashboard";
  const phoneTabs = visibleNav.slice(0, 4);
  const overflowNav = visibleNav.slice(4);
  const hasReconnectIssue = getConnectionIssues(data).some(
    (issue) => issue.attention === "reconnect",
  );
  const accountsHidden = !visibleNav.some((item) => item.id === "accounts");
  const accountsInPhoneBar = phoneTabs.some((item) => item.id === "accounts");
  const moreActive = !phoneTabs.some((item) => location.pathname === item.path);

  const [moreOpen, setMoreOpen] = useState(false),
    [search, setSearch] = useState(false),
    [account, setAccount] = useState(false),
    [feedback, setFeedback] = useState(false),
    [collapsed, setCollapsed] = useState(() => {
      try {
        return localStorage.getItem("folio-sidebar-collapsed") === "true";
      } catch {
        return false;
      }
    });
  useEffect(() => {
    try {
      localStorage.setItem("folio-sidebar-collapsed", String(collapsed));
    } catch {
      /* The sidebar still works when storage is unavailable. */
    }
  }, [collapsed]);
  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 761px)");
    const closeSheet = () => {
      if (desktop.matches) setMoreOpen(false);
    };
    desktop.addEventListener("change", closeSheet);
    return () => desktop.removeEventListener("change", closeSheet);
  }, []);
  useEffect(() => {
    setMoreOpen(false);
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [location.pathname]);
  // Search and the support page can deep-link straight into the feedback dialog.
  useEffect(() => {
    if (new URLSearchParams(location.search).get("feedback") === "1")
      setFeedback(true);
  }, [location.search]);
  // Warm the primary lazy route bundles once the initial screen is settled so
  // switching pages on laptop and iPad does not wait on a chunk download.
  useEffect(() => {
    const connection = (
      navigator as Navigator & { connection?: { saveData?: boolean } }
    ).connection;
    if (connection?.saveData) return;
    const prefetch = () => {
      void loadDashboard();
      void loadAccounts();
      void loadTransactions();
      void loadReports();
      void loadRecurring();
    };
    const requestIdle = window.requestIdleCallback as
      | ((cb: () => void, opts?: { timeout: number }) => number)
      | undefined;
    if (typeof requestIdle === "function") {
      const id = requestIdle(prefetch, { timeout: 2500 });
      return () => window.cancelIdleCallback(id);
    }
    const timer = globalThis.setTimeout(prefetch, 1200);
    return () => globalThis.clearTimeout(timer);
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setMoreOpen(false);
        setSearch((s) => !s);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  return (
    <div className={`app-shell ${collapsed ? "sidebar-collapsed" : ""}`}>
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>
      {isDemoSession() && <DemoBanner />}
      <aside className="sidebar desktop-sidebar" id="desktop-navigation">
        <SidebarContent
          navItems={visibleNav}
          firstPath={firstPath}
          accountsAttention={hasReconnectIssue}
          settingsAttention={hasReconnectIssue && accountsHidden}
          collapsed={collapsed}
          onToggle={() => setCollapsed((value) => !value)}
          onClose={() => setMoreOpen(false)}
          onSearch={() => setSearch(true)}
          onFeedback={() => setFeedback(true)}
        />
      </aside>
      <div className="main-area">
        <div className="mobile-bar">
          <NavLink to={firstPath} aria-label="Marten home">
            <Brand />
          </NavLink>
          <IconButton
            label="Search"
            tooltip={false}
            onClick={() => setSearch(true)}
          >
            <Search size={20} />
          </IconButton>
        </div>
        <main className="page-content" id="main-content">
          <Suspense
            fallback={
              <div className="route-loading">
                <Loading text="Loading your workspace…" />
              </div>
            }
          >
            <RouteErrorBoundary resetKey={location.pathname}>
              <div
                className="route-content"
                key={location.pathname.split("/")[1] || "dashboard"}
              >
                <Routes>
                  <Route
                    path="/dashboard"
                    element={
                      <Dashboard onAddAccount={() => setAccount(true)} />
                    }
                  />
                  <Route
                    path="/accounts"
                    element={<Accounts onAddAccount={() => setAccount(true)} />}
                  />
                  <Route path="/transactions" element={<Transactions />} />
                  <Route path="/cash-flow" element={<CashFlow />} />
                  <Route path="/reports" element={<Reports />} />
                  <Route path="/recurring" element={<Recurring />} />
                  <Route
                    path="/investments"
                    element={
                      <Investments onAddAccount={() => setAccount(true)} />
                    }
                  />
                  <Route
                    path="/forecast"
                    element={<Forecast onAddAccount={() => setAccount(true)} />}
                  />
                  <Route path="/credit-scores" element={<CreditScores />} />
                  <Route
                    path="/settings/*"
                    element={<Settings onAddAccount={() => setAccount(true)} />}
                  />
                  <Route path="/support" element={<Support />} />
                  <Route
                    path="*"
                    element={
                      <Dashboard onAddAccount={() => setAccount(true)} />
                    }
                  />
                </Routes>
              </div>
            </RouteErrorBoundary>
          </Suspense>
        </main>
        <nav className="tab-bar" aria-label="Primary navigation">
          {phoneTabs.map((item) => {
            const active = location.pathname === item.path;
            return (
              <NavLink
                key={item.id}
                to={item.path}
                className={`tab-bar-item ${active ? "active" : ""}`}
                aria-current={active ? "page" : undefined}
              >
                <span className="tab-bar-pill">
                  <item.icon size={21} strokeWidth={1.7} />
                  {item.id === "accounts" && hasReconnectIssue && (
                    <span className="nav-attention-dot" aria-hidden="true" />
                  )}
                </span>
                <span>{item.shortLabel}</span>
              </NavLink>
            );
          })}
          <button
            type="button"
            className={`tab-bar-item ${moreActive || moreOpen ? "active" : ""}`}
            aria-expanded={moreOpen}
            aria-label="More navigation and settings"
            onClick={() => setMoreOpen(true)}
          >
            <span className="tab-bar-pill">
              <MoreHorizontal size={21} strokeWidth={1.7} />
              {hasReconnectIssue && !accountsInPhoneBar && (
                <span className="nav-attention-dot" aria-hidden="true" />
              )}
            </span>
            <span>More</span>
          </button>
        </nav>
      </div>
      <MobileMoreSheet
        open={moreOpen}
        overflowNav={overflowNav}
        hasReconnectIssue={hasReconnectIssue}
        onClose={() => setMoreOpen(false)}
        onSearch={() => {
          setMoreOpen(false);
          setSearch(true);
        }}
        onFeedback={() => {
          setMoreOpen(false);
          setFeedback(true);
        }}
      />
      <PlaidLinkFlow />
      <ReminderDispatcher />
      <ImportJobStatus />
      <GlobalSearch open={search} onClose={() => setSearch(false)} />
      <AddAccount open={account} onClose={() => setAccount(false)} />
      <FeedbackDialog open={feedback} onClose={() => setFeedback(false)} />
    </div>
  );
}

/**
 * Mobile bottom sheet opened by the More tab: remaining visible pages, utility
 * links, privacy/theme controls, and the same account links as the profile menu.
 */
function MobileMoreSheet({
  open,
  overflowNav,
  hasReconnectIssue,
  onClose,
  onSearch,
  onFeedback,
}: {
  open: boolean;
  overflowNav: ResolvedNavItem[];
  hasReconnectIssue: boolean;
  onClose: () => void;
  onSearch: () => void;
  onFeedback: () => void;
}) {
  const { pathname } = useLocation();
  const hideAmounts = useAmountsHidden();
  const data = useData(),
    { signOut } = useAuthActions(),
    task = useTask(),
    { resolvedTheme, setTheme } = useTheme();
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="More"
      className="nav-sheet"
    >
      <div className="nav-sheet-content">
        {overflowNav.length > 0 && (
          <div className="nav-sheet-group">
            {overflowNav.map((item) => (
              <NavLink
                key={item.id}
                to={item.path}
                onClick={onClose}
                className={`nav-sheet-row ${pathname === item.path ? "selected" : ""}`}
              >
                <item.icon size={20} strokeWidth={1.7} />
                <span>{item.label}</span>
                {item.id === "accounts" && hasReconnectIssue && (
                  <span className="nav-attention-dot inline" aria-hidden="true" />
                )}
              </NavLink>
            ))}
          </div>
        )}
        <div className="nav-sheet-group">
          <button type="button" className="nav-sheet-row" onClick={onSearch}>
            <Search size={20} strokeWidth={1.7} />
            <span>Search</span>
          </button>
          <NavLink
            to="/settings"
            onClick={onClose}
            className={`nav-sheet-row ${pathname.startsWith("/settings") ? "selected" : ""}`}
          >
            <Settings2 size={20} strokeWidth={1.7} />
            <span>Settings</span>
            {hasReconnectIssue && (
              <span className="nav-attention-dot inline" aria-hidden="true" />
            )}
          </NavLink>
          <NavLink
            to="/support"
            onClick={onClose}
            className={`nav-sheet-row ${pathname.startsWith("/support") ? "selected" : ""}`}
          >
            <Heart size={20} strokeWidth={1.7} />
            <span>Support Marten</span>
          </NavLink>
        </div>
        <div className="nav-sheet-group">
          <button
            type="button"
            className="nav-sheet-row"
            onClick={() => {
              setAmountsHidden(!hideAmounts);
              onClose();
            }}
          >
            {hideAmounts ? <Eye size={20} strokeWidth={1.7} /> : <EyeOff size={20} strokeWidth={1.7} />}
            <span>{hideAmounts ? "Show amounts" : "Hide amounts"}</span>
          </button>
          <button
            type="button"
            className="nav-sheet-row"
            onClick={() =>
              setTheme(resolvedTheme === "dark" ? "light" : "dark")
            }
          >
            {resolvedTheme === "dark" ? (
              <Sun size={20} strokeWidth={1.7} />
            ) : (
              <Moon size={20} strokeWidth={1.7} />
            )}
            <span>
              {resolvedTheme === "dark" ? "Light appearance" : "Dark appearance"}
            </span>
          </button>
        </div>
        <div className="nav-sheet-group">
          <NavLink
            to="/settings/preferences"
            onClick={onClose}
            className="nav-sheet-row"
          >
            <Avatar
              name={data.profile?.name ?? "You"}
              logo={profileAvatarUrl(data.profile)}
              size="small"
            />
            <span>{data.profile?.name ?? "Preferences"}</span>
          </NavLink>
          <NavLink
            to="/settings/faq"
            onClick={onClose}
            className="nav-sheet-row"
          >
            <CircleHelp size={20} strokeWidth={1.7} />
            <span>Help & FAQ</span>
          </NavLink>
          <NavLink to="/changelog" onClick={onClose} className="nav-sheet-row">
            <Sparkles size={20} strokeWidth={1.7} />
            <span>What’s new</span>
          </NavLink>
          <button type="button" className="nav-sheet-row" onClick={onFeedback}>
            <MessageSquare size={20} strokeWidth={1.7} />
            <span>Send feedback</span>
          </button>
          {!isDemoSession() && (
            <a
              href="/demo"
              target="_blank"
              rel="noopener noreferrer"
              onClick={onClose}
              className="nav-sheet-row"
            >
              <ExternalLink size={20} strokeWidth={1.7} />
              <span>Open demo</span>
            </a>
          )}
          <button
            type="button"
            className="nav-sheet-row nav-sheet-danger"
            onClick={() =>
              void task.run(() =>
                isDemoSession()
                  ? exitDemo(signOut)
                  : signOut().then(() => window.location.assign("/")),
              )
            }
          >
            <LogOut size={20} strokeWidth={1.7} />
            <span>{isDemoSession() ? "Exit demo" : "Sign out"}</span>
          </button>
        </div>
      </div>
    </Modal>
  );
}

/**
 * Expanded: brand link plus a collapse control. Collapsed: the mark itself is
 * the expand control (hover or focus swaps in the panel icon), so the brand
 * never disappears. The toggle keeps its tree position across states so focus
 * stays on it after a keyboard toggle.
 */
function SidebarBrandRow({
  firstPath,
  collapsed,
  onToggle,
  onClose,
}: {
  firstPath: string;
  collapsed: boolean;
  onToggle: () => void;
  onClose: () => void;
}) {
  return (
    <div className="sidebar-top">
      {!collapsed && (
        <NavLink to={firstPath} aria-label="Marten home" onClick={onClose}>
          <Brand />
        </NavLink>
      )}
      <IconButton
        label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        tooltip={false}
        className={`sidebar-collapse ${collapsed ? "sidebar-expand" : ""}`}
        aria-expanded={!collapsed}
        aria-controls="desktop-navigation"
        onClick={onToggle}
      >
        {collapsed && <Brand markOnly />}
        <PanelLeft size={19} strokeWidth={1.7} />
      </IconButton>
    </div>
  );
}
function SidebarHint({
  label,
  enabled,
  children,
}: {
  label: string;
  enabled: boolean;
  children: ReactElement;
}) {
  if (!enabled) return children;
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content className="tooltip" side="right" sideOffset={10}>
          {label}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
function SidebarContent({
  navItems,
  firstPath,
  accountsAttention,
  settingsAttention,
  collapsed,
  onToggle,
  onClose,
  onSearch,
  onFeedback,
}: {
  navItems: ResolvedNavItem[];
  firstPath: string;
  accountsAttention: boolean;
  settingsAttention: boolean;
  collapsed: boolean;
  onToggle: () => void;
  onClose: () => void;
  onSearch: () => void;
  onFeedback: () => void;
}) {
  const { pathname } = useLocation();
  const labels = useSidebarLabels();
  const hideAmounts = useAmountsHidden();
  const showLabels = collapsed && labels;
  const data = useData(),
    { signOut } = useAuthActions(),
    task = useTask(),
    { resolvedTheme, setTheme } = useTheme();
  return (
    <>
      <SidebarBrandRow
        firstPath={firstPath}
        collapsed={collapsed}
        onToggle={onToggle}
        onClose={onClose}
      />
      <nav>
        {navItems.map((item) => (
          <SidebarHint key={item.path} label={item.label} enabled={showLabels}>
            <NavLink
              end={item.path === "/"}
              to={item.path}
              onClick={onClose}
              aria-label={item.label}
              className={`nav-item ${pathname === item.path ? "selected" : ""}`}
            >
              <item.icon size={21} strokeWidth={1.7} />
              <span>{item.label}</span>
              {item.id === "accounts" && accountsAttention && (
                <span
                  className="nav-attention-dot inline"
                  title="A bank connection needs attention"
                />
              )}
            </NavLink>
          </SidebarHint>
        ))}
      </nav>
      <div className="sidebar-utils">
        <SidebarHint label="Search" enabled={showLabels}>
          <button
            type="button"
            className="nav-item"
            aria-label="Search"
            onClick={onSearch}
          >
            <Search size={21} strokeWidth={1.7} />
            <span>Search</span>
            <kbd>⌘ K</kbd>
          </button>
        </SidebarHint>
        <SidebarHint label="Settings" enabled={showLabels}>
          <NavLink
            to="/settings"
            onClick={onClose}
            aria-label="Settings"
            className={`nav-item ${pathname.startsWith("/settings") ? "selected" : ""}`}
          >
            <Settings2 size={21} strokeWidth={1.7} />
            <span>Settings</span>
            {settingsAttention && (
              <span
                className="nav-attention-dot inline"
                title="A bank connection needs attention"
              />
            )}
          </NavLink>
        </SidebarHint>
        <SidebarHint label="Support Marten" enabled={showLabels}>
          <NavLink
            to="/support"
            onClick={onClose}
            aria-label="Support Marten"
            className={`nav-item nav-support ${pathname.startsWith("/support") ? "selected" : ""}`}
          >
            <Heart size={21} strokeWidth={1.7} />
            <span>Support Marten</span>
          </NavLink>
        </SidebarHint>
      </div>
      <div className="sidebar-spacer" />
      {data.profile?.demo && (
        <div className="sample-indicator" title="Sample data">
          <i />
          <span>Sample data</span>
        </div>
      )}
      <div className="sidebar-bottom">
        <Popover.Root>
          <Popover.Trigger asChild>
            <button
              type="button"
              className="profile-button"
              aria-label="Profile and preferences"
            >
              <Avatar
                name={data.profile?.name ?? "You"}
                logo={profileAvatarUrl(data.profile)}
              />
              <span>{data.profile?.name}</span>
              <ChevronDown size={15} />
            </button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              className="profile-menu"
              align="start"
              side="top"
              sideOffset={12}
            >
              <Popover.Close asChild>
                <NavLink to="/settings/preferences" onClick={onClose}>
                  <Settings2 size={16} />
                  Preferences
                </NavLink>
              </Popover.Close>
              <Popover.Close asChild>
                <button
                  type="button"
                  onClick={() => {
                    setAmountsHidden(!hideAmounts);
                    onClose();
                  }}
                >
                  {hideAmounts ? <Eye size={16} /> : <EyeOff size={16} />}
                  {hideAmounts ? "Show amounts" : "Hide amounts"}
                </button>
              </Popover.Close>
              <Popover.Close asChild>
                <NavLink to="/settings/faq" onClick={onClose}>
                  <CircleHelp size={16} />
                  Help & FAQ
                </NavLink>
              </Popover.Close>
              <Popover.Close asChild>
                <NavLink to="/changelog" onClick={onClose}>
                  <Sparkles size={16} />
                  What’s new
                </NavLink>
              </Popover.Close>
              <Popover.Close asChild>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onFeedback();
                  }}
                >
                  <MessageSquare size={16} />
                  Send feedback
                </button>
              </Popover.Close>
              {!isDemoSession() && (
                <Popover.Close asChild>
                  <a href="/demo" target="_blank" rel="noopener noreferrer">
                    <ExternalLink size={16} />
                    Open demo
                  </a>
                </Popover.Close>
              )}
              <div className="profile-menu-divider" role="separator" />
              <button
                type="button"
                className="profile-menu-danger"
                onClick={() =>
                  void task.run(() =>
                    isDemoSession()
                      ? exitDemo(signOut)
                      : signOut().then(() => window.location.assign("/")),
                  )
                }
              >
                <LogOut size={16} />
                {isDemoSession() ? "Exit demo" : "Sign out"}
              </button>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
        <IconButton
          label={
            resolvedTheme === "dark"
              ? "Use light appearance"
              : "Use dark appearance"
          }
          tooltip={false}
          onClick={() =>
            setTheme(resolvedTheme === "dark" ? "light" : "dark")
          }
        >
          {resolvedTheme === "dark" ? <Sun size={20} /> : <Moon size={20} />}
        </IconButton>
      </div>
    </>
  );
}
