import { expect, test, vi } from "vitest";
import { utils, write } from "xlsx";
import {
  analyzeSheet,
  loadImportSource,
  loadImportSheet,
  parseImportMoney,
  readCsv,
} from "./transactionImport";
import { planImport, suggestImportAccount } from "./importPlan";
import { layoutSample } from "./layoutSample";

function workbook(rows: unknown[][]) {
  const book = utils.book_new();
  utils.book_append_sheet(
    book,
    utils.aoa_to_sheet([["Private cover"], ["Total", 99999]]),
    "Secret budget",
  );
  const ws = utils.aoa_to_sheet(rows);
  utils.book_append_sheet(book, ws, "Private history");
  return {
    ws,
    file: () =>
      new File(
        [write(book, { type: "array", bookType: "xlsx" }) as ArrayBuffer],
        "Private file.xlsx",
      ),
  };
}
const fixtures = [
  [
    "Chase Sapphire",
    "Trans. Date,Vendor,Amount ($)\n1/2/21,Coffee,-$50.00\n1/3/21,Tea,50.00-\n1/4/21,Refund,+$5.00",
    true,
    [5000, 5000, -500],
  ],
  [
    "Amex Gold",
    "Post Date,Store,Cost\nJanuary 2 2021,Coffee,USD 50.00\n2-Jan-2021,Tea,12.340000000000001",
    false,
    [5000, 1234],
  ],
  [
    "Schwab",
    "Posting Date\tPayee/Description\tWithdrawal\tDeposit\n02 Jan 2021\tTea\t7\t—\n2021/01/03\tInterest\tN/A\t8",
    false,
    [700, -800],
  ],
  [
    "E*TRADE",
    "Date,Description,Amt,Dr/Cr\n2.1.2021,Tea,7,Debit\n01/03/2021 14:30:00,Payroll,80,Credit\n01/04/2021 2:30 PM,Coffee,5,Debit",
    false,
    [700, -8000, 500],
  ],
  [
    "Citi Double Cash",
    'Date,Description,Amount (USD),Type\n"Jan. 2, 2021",Tea,12,Expense\n"Sept 3, 2021",Payroll,80,Income',
    false,
    [1200, -8000],
  ],
  [
    "Freedom",
    "Date,Description,Price\n1/2/21,Tea,50.00 DR\n1/3/21,Refund,50.00 CR",
    false,
    [5000, -5000],
  ],
] as const;
test.each(fixtures)(
  "%s maps every purchase and deposit",
  async (name, text, negative, expected) => {
    const source = await loadImportSource(
      new File([text], text.includes("\t") ? "data.tsv" : "data.csv"),
    );
    const sheet = await loadImportSheet(source, source.sheets[0]);
    const analysis = analyzeSheet(sheet.rows);
    expect(analysis).toMatchObject({
      headerRow: 1,
      negativeExpenses: negative,
      mapping: { date: 0, description: 1 },
    });
    const result = plan(sheet.rows, name);
    expect(result.newAccounts[0].kind).toBe(
      ["Schwab", "E*TRADE"].includes(name) ? "investment" : "credit",
    );
    expect(result.preview?.rejected).toEqual([]);
    expect(result.preview?.valid.map((r) => r.amountCents)).toEqual(expected);
    expect(result.preview?.valid[0].date).toBe("2021-01-02");
  },
);
function plan(rows: ReturnType<typeof readCsv>, name: string) {
  return planImport(
    { rows, date1904: false },
    {
      ...analyzeSheet(rows),
      dateOrder: "mdy",
      fallbackYear: "2021",
      newAccount: name,
      accountId: "",
      accountMap: {},
      categoryMap: {},
      categoryId: "other",
    },
    [],
    [{ name: "Other", _id: "other" }],
    { accounts: {}, categories: {} },
  );
}
test("cover, title, day numbers, repeated purchases and totals", async () => {
  const purchase = ["Jan", 2, 12.5, "Lunch", "Cafe"];
  const source = await loadImportSource(
    workbook([
      ["Title"],
      ["Month", "Date", "Amount", "Category", "Notes"],
      purchase,
      purchase,
      ["Jan", 3, 25, "Total for January"],
      ["Grand Total"],
      ["Feb", 30, 5, "Food"],
    ]).file(),
  );
  expect(source.preferred).toBe("Private history");
  const sheet = await loadImportSheet(source, source.preferred!);
  expect(analyzeSheet(sheet.rows)).toMatchObject({
    headerRow: 2,
    format: "expense-sheet",
  });
  const result = plan(sheet.rows, "Checking").preview!;
  expect(result.valid.map((r) => [r.date, r.amountCents])).toEqual([
    ["2021-01-02", 1250],
    ["2021-01-02", 1250],
  ]);
  expect(result.summaries).toBe(2);
  expect(result.rejected.map((r) => r.rowNumber)).toEqual([7]);
  const other = plan(
    [
      ["Date", "Description", "Amount"],
      [12, "Cafe", 1],
      ["2021/01/03", "Ending Balance", 900],
    ],
    "Amex",
  ).preview!;
  expect(other.valid).toHaveLength(0);
  expect(other.rejected).toHaveLength(1);
  expect(other.summaries).toBe(1);
  expect(suggestImportAccount("Schwab Checking").kind).toBe("cash");
  expect(() => parseImportMoney("12.341")).toThrow();
});
test("the sample never serializes source text, amounts, dates, custom formats or formula literals", async () => {
  const { ws, file } = workbook([
    ["Date", "Merchant", "Amount", "Notes", "Account", "Secret column"],
    [
      "2021-03-14",
      "Private Cafe",
      87654.32,
      "Private note",
      "Private card",
      "Secret data",
    ],
    ["2021-03-16", "Private Cafe", 4321.12],
    ["", "Subtotal", 91975.44],
  ]);
  ws.C2.z = '"Private format"0.00';
  ws.C4.f = 'SUM(C2:C3)+IF("Private literal"="x",0,0)';
  ws["!merges"] = [utils.decode_range("E3:F3")];
  const rng = vi
    .spyOn(crypto, "getRandomValues")
    .mockReturnValue(new Uint32Array([123456789]));
  const json = await layoutSample(file()).finally(() => rng.mockRestore());
  expect(json).not.toMatch(
    /private|secret|87654|4321\.12|91975|2021-03|C2:C3/i,
  );
  expect(json).toContain("SUM");
  expect(json).toContain("E3:F3");
  const rows = JSON.parse(json).sheets[1].sample;
  expect(rows[3].cells[2].value).toBeCloseTo(
    rows[1].cells[2].value + rows[2].cells[2].value,
  );
  expect(rows[1].cells[1].value).toBe("Merchant_01");
  expect(
    Date.parse(rows[2].cells[0].date) - Date.parse(rows[1].cells[0].date),
  ).toBe(2 * 86400000);
});
