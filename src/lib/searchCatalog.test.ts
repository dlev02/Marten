import { describe, expect, test } from "vitest";
import { searchDestinations, searchMatches } from "./searchCatalog";

describe("search destinations", () => {
  test("finds appearance and individual settings from familiar words", () => {
    for (const [query, id] of [
      ["dark mode", "appearance"],
      ["light mode", "appearance"],
      ["system font", "font"],
      ["profile photo", "profile"],
      ["pending", "pending"],
      ["excel notes", "import"],
      ["receipt", "receipts"],
      ["reconnect", "institutions"],
      ["access key", "agent-access-keys"],
      ["API key", "agent-access-keys"],
      ["token", "agent-access-keys"],
      ["Muse", "agent-access-keys"],
      ["Grok", "agent-remote"],
      ["MCP", "agent-remote"],
      ["audit log", "agent-activity"],
      ["disconnect assistant", "agent-connected"],
    ]) {
      expect(
        searchMatches(searchDestinations, query).some((item) => item.id === id),
      ).toBe(true);
    }
  });
  test("matches every query word without depending on order or case", () => {
    expect(searchMatches(searchDestinations, "  MODE DARK ")[0].id).toBe(
      "appearance",
    );
    expect(searchMatches(searchDestinations, "dark refrigerator")).toEqual([]);
  });
  test("keeps unique destinations and valid internal links", () => {
    expect(new Set(searchDestinations.map((item) => item.id)).size).toBe(
      searchDestinations.length,
    );
    for (const { id, path, title } of searchDestinations) {
      expect(title.trim(), id).not.toBe("");
      expect(path, id).toMatch(
        /^\/[a-z-]+(?:\/[a-z-]+)*(?:[?#][a-z-]+(?:=[a-z0-9-]+)?)?$/,
      );
    }
    const routes = Object.fromEntries(
      searchDestinations.map(({ id, path }) => [id, path]),
    );
    expect(routes).toMatchObject({
      receipts: "/transactions?tab=receipts",
      import: "/transactions?import=true",
      "layout-sample": "/transactions?import=sample",
      appearance: "/settings/preferences#appearance",
      font: "/settings/preferences#appearance",
      "agent-access-keys": "/settings/agents#access-keys",
      "agent-remote": "/settings/agents#remote-mcp",
      "agent-connected": "/settings/agents#connected-assistants",
      "agent-activity": "/settings/agents#agent-activity",
    });
  });
});
