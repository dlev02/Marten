export type SearchDestination = {
  id: string;
  title: string;
  section: string;
  path: string;
  keywords?: string;
};

// Add destinations here whenever a new screen or preference is introduced.
export const searchDestinations: SearchDestination[] = [
  {
    id: "hide-amounts",
    title: "Hide amounts",
    section: "Preferences",
    path: "/settings/preferences#privacy",
    keywords:
      "privacy private mask balances values numbers cost basis screen sharing presentation hide money",
  },
  {
    id: "dashboard",
    title: "Dashboard",
    section: "Pages",
    path: "/dashboard",
    keywords:
      "home overview widgets customize net worth investments credit score cash flow",
  },
  {
    id: "accounts",
    title: "Accounts",
    section: "Pages",
    path: "/accounts",
    keywords:
      "net worth balance history assets liabilities manual bank brokerage retirement ira stop resume syncing merge duplicate account",
  },
  {
    id: "transactions",
    title: "Transactions",
    section: "Pages",
    path: "/transactions",
    keywords: "purchases spending split notes edit bulk export",
  },
  {
    id: "record-cash",
    title: "Record a cash purchase",
    section: "Transactions",
    path: "/transactions?new=cash",
    keywords:
      "cash wallet paid with cash manual purchase spending bill ATM",
  },
  {
    id: "receipts",
    title: "Receipts & attachments",
    section: "Transactions",
    path: "/transactions?tab=receipts",
    keywords: "receipt attach upload photo pdf file",
  },
  {
    id: "import",
    title: "Import a spreadsheet",
    section: "Transactions",
    path: "/transactions?import=true",
    keywords:
      "import data google sheets bank statement old transactions history tsv excel xlsx csv upload columns merchant amount debit credit date notes duplicate monarch money migrate tags reviewed template format headers",
  },
  {
    id: "layout-sample",
    title: "Export private layout sample",
    section: "Transactions",
    path: "/transactions?import=sample",
    keywords:
      "redact share spreadsheet structure safely anonymous json excel google sheets csv tsv",
  },
  {
    id: "import-balances",
    title: "Import balance history",
    section: "Accounts",
    path: "/transactions?import=true",
    keywords:
      "monarch money balance history net worth csv export migrate accounts past",
  },
  {
    id: "cashflow",
    title: "Cash Flow",
    section: "Pages",
    path: "/cash-flow",
    keywords:
      "income expenses savings monthly quarterly yearly money flow sankey",
  },
  {
    id: "reports",
    title: "Reports",
    section: "Pages",
    path: "/reports",
    keywords: "analysis spending income filters charts save export",
  },
  {
    id: "recurring",
    title: "Recurring",
    section: "Pages",
    path: "/recurring",
    keywords:
      "bills payday subscriptions calendar upcoming payment statement due",
  },
  {
    id: "investments",
    title: "Investments",
    section: "Pages",
    path: "/investments",
    keywords:
      "portfolio holdings stocks bonds funds securities allocation brokerage ira cost basis unrealized gains returns activity",
  },
  {
    id: "forecast",
    title: "Forecast · retirement & travel",
    section: "Pages",
    path: "/forecast?view=long-term",
    keywords:
      "forecasting projection planning scenarios compare retire age annual returns inflation trips vacation saving savings invest each month contributions 401k ira compounding money lasts future",
  },
  {
    id: "runway",
    title: "Near-term forecast",
    section: "Forecast",
    path: "/forecast?view=near-term",
    keywords:
      "forecasting cash runway checking balance upcoming bills payday lowest balance daily spending buffer next month",
  },
  {
    id: "credit-scores",
    title: "Credit score history",
    section: "Pages",
    path: "/credit-scores",
    keywords:
      "credit score fico vantage bureau experian equifax transunion report statement pdf import manual history",
  },
  {
    id: "categories",
    title: "Categories & groups",
    section: "Settings",
    path: "/settings/categories",
    keywords:
      "settings category groups reorder rename income expense transfer disable icon library artwork gaming transit starter categories pharmacy accommodation hotels eSIM ferries video games",
  },
  {
    id: "changelog",
    title: "Changelog",
    section: "Help",
    path: "/changelog",
    keywords: "changelog release notes updates whats new version history",
  },
  {
    id: "support",
    title: "Support Marten",
    section: "Pages",
    path: "/support",
    keywords:
      "donate donation ko-fi kofi sponsor tip coffee thank you help the project",
  },
  {
    id: "feedback",
    title: "Send feedback",
    section: "Help",
    path: "/support?feedback=1",
    keywords:
      "bug report issue problem broken idea feature request suggestion question github contact",
  },
  {
    id: "merchants",
    title: "Merchants",
    section: "Settings",
    path: "/settings/merchants",
    keywords: "settings merchant logo merge rename stores",
  },
  {
    id: "rules",
    title: "Rules",
    section: "Settings",
    path: "/settings/rules",
    keywords:
      "settings automation automatically categorize conditions actions preview order",
  },
  {
    id: "tags",
    title: "Tags",
    section: "Settings",
    path: "/settings/tags",
    keywords: "settings labels colors reorder organize",
  },
  {
    id: "institutions",
    title: "Bank connections",
    section: "Settings",
    path: "/settings/institutions",
    keywords:
      "settings institutions plaid simplefin lunchflow lunch flow bridge chase amex schwab sync refresh reconnect disconnect",
  },
  {
    id: "simplefin",
    title: "SimpleFIN Bridge · connect banks",
    section: "Settings",
    path: "/settings/institutions#simplefin",
    keywords:
      "simplefin simple fin bridge setup token bank provider connect import accounts subscription",
  },
  {
    id: "lunchflow",
    title: "Lunch Flow · connect banks",
    section: "Settings",
    path: "/settings/institutions#lunchflow",
    keywords:
      "lunchflow lunch flow api key bank provider finicity mx snaptrade import accounts",
  },
  {
    id: "chart-defaults",
    title: "Default charts · reports and cash flow",
    section: "Preferences",
    path: "/settings/preferences#chart-defaults",
    keywords:
      "preferred chart visual spending income cashflow pie donut trend bars treemap sankey default",
  },
  {
    id: "agents",
    title: "AI connections · browser & MCP",
    section: "Settings",
    path: "/settings/agents",
    keywords:
      "assistant agent ai webmcp mcp chatgpt claude aside permissions read edit revoke connection subscription model",
  },
  {
    id: "agent-remote",
    title: "Connect ChatGPT, Claude or Grok · MCP",
    section: "AI connections",
    path: "/settings/agents#remote-mcp",
    keywords:
      "mcp server remote connector oauth chatgpt claude grok xai scheduled tasks automation cowork server address client id",
  },
  {
    id: "agent-connected",
    title: "Connected assistants · disconnect",
    section: "AI connections",
    path: "/settings/agents#connected-assistants",
    keywords:
      "connected assistants apps disconnect revoke access last used expires unverified app grants",
  },
  {
    id: "agent-access-keys",
    title: "Access keys · API keys for assistants",
    section: "AI connections",
    path: "/settings/agents#access-keys",
    keywords:
      "access key api key token personal access token bearer mrtn meta muse custom connector mcp create revoke",
  },
  {
    id: "agent-activity",
    title: "AI connection activity · what assistants changed",
    section: "AI connections",
    path: "/settings/agents#agent-activity",
    keywords:
      "activity audit log history changes edits made by assistant chatgpt claude before after snapshot balances credit score",
  },
  {
    id: "preferences",
    title: "Preferences",
    section: "Settings",
    path: "/settings/preferences",
    keywords: "settings personalize",
  },
  {
    id: "profile",
    title: "Name & profile picture",
    section: "Preferences",
    path: "/settings/preferences#profile",
    keywords: "settings profile name avatar initials picture photo crop upload",
  },
  {
    id: "appearance",
    title: "Appearance · light & dark mode",
    section: "Preferences",
    path: "/settings/preferences#appearance",
    keywords:
      "settings preferences appearance theme dark mode light mode match system automatic",
  },
  {
    id: "font",
    title: "Interface font",
    section: "Preferences",
    path: "/settings/preferences#appearance",
    keywords:
      "settings preferences font typeface typography dm sans system text",
  },
  {
    id: "navigation",
    title: "Navigation · customize sidebar & tabs",
    section: "Preferences",
    path: "/settings/preferences#navigation",
    keywords:
      "navigation tabs sidebar hide show pages reorder menu bottom bar simplify",
  },
  {
    id: "sidebar-labels",
    title: "Collapsed sidebar labels",
    section: "Preferences",
    path: "/settings/preferences#navigation",
    keywords: "sidebar collapsed labels tooltips hover navigation preferences",
  },
  {
    id: "category-icons",
    title: "Category icons · illustrated or emoji",
    section: "Preferences",
    path: "/settings/preferences#appearance",
    keywords:
      "category icons emoji illustration custom marten woodland system appearance",
  },
  {
    id: "review",
    title: "Review new transactions",
    section: "Preferences",
    path: "/settings/preferences#transaction-preferences",
    keywords:
      "settings preferences review new transactions unreviewed check categories",
  },
  {
    id: "pending",
    title: "Show pending transactions",
    section: "Preferences",
    path: "/settings/preferences#transaction-preferences",
    keywords: "settings preferences pending transactions authorization posted",
  },
  {
    id: "reminders",
    title: "Reminders & notifications",
    section: "Preferences",
    path: "/settings/preferences#reminders",
    keywords:
      "settings recurring bills due date browser email notifications time zone delivery reminder",
  },
  {
    id: "sample",
    title: "Sample workspace",
    section: "Preferences",
    path: "/settings/preferences#sample-workspace",
    keywords: "settings demo sample fictional clear delete reset workspace",
  },
  {
    id: "faq",
    title: "Help & FAQ",
    section: "Settings",
    path: "/settings/faq",
    keywords:
      "settings help faq questions password reset bank history 730 days syncing importing statements transfers refunds appearance",
  },
  {
    id: "delete-account",
    title: "Delete account",
    section: "Settings",
    path: "/settings/preferences#delete-account",
    keywords: "delete account remove data close erase privacy",
  },
  {
    id: "clear-data",
    title: "Clear all data",
    section: "Settings",
    path: "/settings/preferences#clear-data",
    keywords:
      "clear all data start fresh start over reset workspace erase everything wipe transactions accounts categories merchants rules tags import again",
  },
  {
    id: "investment-activity",
    title: "Investment account activity",
    section: "Preferences",
    path: "/settings/preferences#transaction-preferences",
    keywords:
      "settings preferences investment brokerage retirement trades stock purchases dividends sweeps transactions exclude cash flow merchants",
  },
];

export function searchMatches(items: SearchDestination[], query: string) {
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return items;
  return items
    .filter((item) =>
      words.every((word) =>
        `${item.title} ${item.section} ${item.keywords ?? ""}`
          .toLocaleLowerCase()
          .includes(word),
      ),
    )
    .sort(
      (a, b) =>
        Number(
          b.title
            .toLocaleLowerCase()
            .includes(query.trim().toLocaleLowerCase()),
        ) -
        Number(
          a.title
            .toLocaleLowerCase()
            .includes(query.trim().toLocaleLowerCase()),
        ),
    );
}
