import { lazy, Suspense, useEffect } from "react";
import { NavLink, Route, Routes, useLocation } from "react-router-dom";
import {
  Building2,
  Shapes,
  Store,
  Tags,
  SlidersHorizontal,
  Workflow,
  CircleHelp,
  Plug,
} from "lucide-react";
import { PageHeader } from "../components/folio/PageHeader";
import { Loading } from "../components/folio/ui";
import { Categories } from "./settings/Categories";
import { Merchants, TagSettings } from "./settings/Organization";
import { Rules } from "./settings/Rules";
import { Preferences } from "./settings/Preferences";
import { Institutions } from "./accounts/Institutions";
import "./settings.css";
const FAQ = lazy(() => import("./settings/FAQ"));
const AgentSettings = lazy(() =>
  import("./settings/AgentSettings").then((module) => ({
    default: module.AgentSettings,
  })),
);
const sections = [
  { path: "categories", title: "Categories", icon: Shapes },
  { path: "merchants", title: "Merchants", icon: Store },
  { path: "rules", title: "Rules", icon: Workflow },
  { path: "tags", title: "Tags", icon: Tags },
  { path: "institutions", title: "Institutions", icon: Building2 },
  { path: "preferences", title: "Preferences", icon: SlidersHorizontal },
  { path: "agents", title: "AI connections", icon: Plug },
  { path: "faq", title: "Help & FAQ", icon: CircleHelp },
];
export function Settings({ onAddAccount }: { onAddAccount: () => void }) {
  const location = useLocation();
  useEffect(() => {
    if (!location.hash) return;
    const id = location.hash.slice(1);
    const focusTarget = () => {
      const target = document.getElementById(id);
      if (!target) return false;
      target.scrollIntoView({ block: "start", behavior: "instant" });
      target.focus({ preventScroll: true });
      return true;
    };
    let observer: MutationObserver | undefined;
    let timer: number | undefined;
    const frame = requestAnimationFrame(() => {
      if (focusTarget()) return;
      observer = new MutationObserver(() => {
        if (!focusTarget()) return;
        observer?.disconnect();
        if (timer !== undefined) clearTimeout(timer);
      });
      observer.observe(document.body, { childList: true, subtree: true });
      timer = window.setTimeout(() => observer?.disconnect(), 5000);
    });
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [location.pathname, location.hash]);
  return (
    <div className="settings-page">
      <div className="settings-layout">
        <div className="settings-rail">
          <PageHeader title="Settings" />
          <nav className="settings-nav" aria-label="Settings sections">
            {sections.map((s) => (
              <NavLink
                key={s.path}
                to={`/settings/${s.path}`}
                className={({ isActive }) =>
                  `settings-nav-item ${isActive || (location.pathname === "/settings" && s.path === "categories") ? "active" : ""}`
                }
              >
                <s.icon size={17} />
                {s.title}
              </NavLink>
            ))}
          </nav>
        </div>
        <div className="settings-content">
          <Suspense fallback={<Loading />}>
            <Routes>
              <Route index element={<Categories />} />
              <Route path="categories" element={<Categories />} />
              <Route path="merchants" element={<Merchants />} />
              <Route path="rules" element={<Rules />} />
              <Route path="tags" element={<TagSettings />} />
              <Route
                path="institutions"
                element={<Institutions onAddAccount={onAddAccount} />}
              />
              <Route path="preferences" element={<Preferences />} />
              <Route path="agents" element={<AgentSection />} />
              <Route path="faq" element={<FAQ />} />
              <Route path="*" element={<Categories />} />
            </Routes>
          </Suspense>
        </div>
      </div>
    </div>
  );
}

function AgentSection() {
  return (
    <>
      <div className="settings-section-header">
        <div>
          <h2>AI connections</h2>
          <p>Use an assistant you already have with your Marten workspace.</p>
        </div>
      </div>
      <Suspense fallback={<Loading />}>
        <AgentSettings />
      </Suspense>
    </>
  );
}
