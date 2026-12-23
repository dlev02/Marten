import { cleanMerchantName } from "../../convex/lib/merchantNames";
export type ImportCell = string | number | null;
export type ImportSource = {
  name: string;
  sheets: string[];
  preferred?: string;
  bytes?: ArrayBuffer;
  rows?: ImportCell[][];
};
export type ImportSheet = { rows: ImportCell[][]; date1904: boolean };
export type ImportMapping = Record<
  | "date"
  | "month"
  | "year"
  | "description"
  | "type"
  | "amount"
  | "debit"
  | "credit"
  | "merchant"
  | "category"
  | "account"
  | "notes"
  | "tags"
  | "reviewed"
  | "id",
  number
>;
export type ImportOptions = {
  headerRow: number;
  mapping: ImportMapping;
  amountMode: "signed" | "separate";
  negativeExpenses: boolean;
  dateOrder: "mdy" | "dmy";
  /** Explicit year for day-only expense dates; never inferred from today. */
  fallbackYear?: string;
  accountId: string;
  newAccount?: string;
  categoryId: string;
  keepDuplicates: boolean;
  /** Account name in the file → Marten account id chosen in the preview. */
  accountMap: Record<string, string>;
  /** Category name in the file → Marten category id ("" keeps the default). */
  categoryMap: Record<string, string>;
};
export type ImportLookup = {
  _id: string;
  name: string;
  mask?: string;
  importName?: string;
  kind?: string;
};
export type ReadyImportRow = {
  rowNumber: number;
  accountId: string;
  categoryId: string;
  /** True when the file named a category that maps to a Marten category. */
  categoryMatched: boolean;
  merchantName: string;
  date: string;
  amountCents: number;
  originalName: string;
  notes: string;
  tags: string[];
  reviewed: boolean;
  fingerprint: string;
  descriptionInferred?: boolean;
  warning?: string;
};
/** A distinct account or category name seen in the file and where it lands. */
export type ImportNameMatch = {
  name: string;
  id: string;
  rows: number;
  automatic: boolean;
};
export const MAX_IMPORT_ROWS = 50_000;
const MAX_SHEET_ROWS = MAX_IMPORT_ROWS + 51;
const normalized = (value: string) =>
  value.trim().toLowerCase().replace(/\s+/g, " ");
const cellText = (value: ImportCell | undefined) => String(value ?? "").trim();

export function readCsv(contents: string, tab = false): ImportCell[][] {
  const text = contents.replace(/^\uFEFF/, "");
  const sample = text.slice(0, 65536).split(/\r?\n/).slice(0, 12).join("\n");
  const delimiters = [",", "\t", ";"].map((value) => ({ value, count: 0 }));
  let inQuotes = false;
  for (const char of sample) {
    if (char === '"') inQuotes = !inQuotes;
    else if (!inQuotes) {
      const candidate = delimiters.find((item) => item.value === char);
      if (candidate) candidate.count++;
    }
  }
  const delimiter = tab
    ? "\t"
    : delimiters.sort((a, b) => b.count - a.count)[0].value;
  const rows: ImportCell[][] = [];
  let row: string[] = [],
    value = "",
    quoted = false,
    closed = false;
  function finishCell() {
    row.push(value);
    value = "";
    closed = false;
    if (row.length > 100)
      throw new Error("Use a file with at most 100 columns.");
  }
  function finishRow() {
    finishCell();
    rows.push(row);
    row = [];
    if (rows.length > MAX_SHEET_ROWS)
      throw new Error("Import at most 50,000 rows per file.");
  }
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        value += '"';
        i++;
      } else if (char === '"') {
        quoted = false;
        closed = true;
      } else value += char;
    } else if (char === '"' && !value && !closed) quoted = true;
    else if (char === delimiter) finishCell();
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i++;
      finishRow();
    } else if (closed && !/\s/.test(char))
      throw new Error(
        `Row ${rows.length + 1}: unexpected text after a closing quote.`,
      );
    else if (!closed) value += char;
  }
  if (quoted)
    throw new Error(
      "The CSV has an unclosed quoted field. Export it again and retry.",
    );
  if (value || row.length || closed) finishRow();
  return rows;
}

export async function loadImportSource(file: File): Promise<ImportSource> {
  if (file.size > 25 * 1024 * 1024)
    throw new Error("Choose a file up to 25 MB.");
  if (/\.(csv|tsv)$/i.test(file.name))
    return {
      name: file.name,
      sheets: ["CSV"],
      rows: readCsv(await file.text(), /\.tsv$/i.test(file.name)),
    };
  if (!/\.xlsx$/i.test(file.name))
    throw new Error(
      "Choose Excel, CSV or TSV. For .numbers or older .xls files, save a copy as .xlsx first.",
    );
  const bytes = await file.arrayBuffer();
  const { read } = await import("xlsx");
  const workbook = read(bytes, {
    bookSheets: true,
    cellHTML: false,
    cellFormula: false,
  });
  if (!workbook.SheetNames.length)
    throw new Error("This workbook does not contain a worksheet.");
  const sheets = workbook.SheetNames;
  let preferred = sheets[0];
  if (sheets.length > 1) {
    const { utils } = await import("xlsx");
    const sample = read(bytes, {
      sheetRows: 80,
      cellHTML: false,
      cellFormula: false,
      cellText: false,
    });
    let best = -1;
    for (const name of sheets) {
      const ws = sample.Sheets[name];
      if (!ws?.["!ref"] || utils.decode_range(ws["!ref"]).e.c >= 100) continue;
      const { score } = analyzeSheet(
        utils.sheet_to_json<ImportCell[]>(ws, {
          header: 1,
          range: 0,
          defval: null,
        }),
      );
      if (score > best) {
        preferred = name;
        best = score;
      }
    }
  }
  return { name: file.name, sheets, preferred, bytes };
}

export async function loadImportSheet(
  source: ImportSource,
  sheet: string,
): Promise<ImportSheet> {
  if (source.rows) return { rows: source.rows, date1904: false };
  const { read, utils } = await import("xlsx");
  const workbook = read(source.bytes, {
    sheets: sheet,
    sheetRows: MAX_SHEET_ROWS,
    dense: true,
    cellHTML: false,
    cellFormula: false,
    cellText: false,
    cellDates: false,
  });
  const worksheet = workbook.Sheets[sheet];
  if (!worksheet) throw new Error("That worksheet is unavailable.");
  const range = utils.decode_range(
    worksheet["!fullref"] ?? worksheet["!ref"] ?? "A1",
  );
  if (range.e.r >= MAX_SHEET_ROWS)
    throw new Error(
      "Use a worksheet with at most 50,000 rows and 50 header rows.",
    );
  if (range.e.c >= 100)
    throw new Error("Use a worksheet with at most 100 columns.");
  const rows = utils.sheet_to_json<ImportCell[]>(worksheet, {
    header: 1,
    raw: true,
    defval: null,
    blankrows: true,
    range: 0,
  });
  return { rows, date1904: !!workbook.Workbook?.WBProps?.date1904 };
}

/**
 * A small CSV showing every column the importer understands, in Marten's
 * default convention (expenses positive, income negative). Offered as a
 * download beside the format guide in the import dialog.
 */
export function importTemplateCsv() {
  const rows = [
    [
      "Date",
      "Description",
      "Amount",
      "Merchant",
      "Category",
      "Account",
      "Notes",
      "Tags",
      "Reviewed",
      "Transaction ID",
    ],
    [
      "2026-09-01",
      "TRADER JOE S #723",
      "86.27",
      "Trader Joe's",
      "Groceries",
      "Everyday Checking",
      "Weekly groceries",
      "",
      "Reviewed",
      "",
    ],
    [
      "2026-09-03",
      "PAYROLL ACME INC",
      "-2500.00",
      "Acme Inc",
      "Paycheck",
      "Everyday Checking",
      "",
      "Income",
      "",
      "",
    ],
    [
      "2026-09-04",
      "AMAZON MKTPL*1A2B3C",
      "32.79",
      "Amazon",
      "Shopping",
      "Travel Card",
      "Gift for a friend",
      "Gifts, Family",
      "",
      "order-1A2B3C",
    ],
  ];
  return (
    rows
      .map((row) =>
        row
          .map((cell) =>
            /[",\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell,
          )
          .join(","),
      )
      .join("\r\n") + "\r\n"
  );
}
export type ExportFormat =
  | "monarch"
  | "monarch-balances"
  | "expense-sheet"
  | null;
function headerKey(header: ImportCell) {
  return normalized(
    cellText(header)
      .replace(/\((?:usd|\$|us\$)\)/gi, "")
      .replace(/[._/:-]+/g, " "),
  );
}
/**
 * Recognizes exports from other apps so their conventions apply automatically.
 * Monarch Money's transaction CSV has Date, Merchant, Category, Account,
 * Original Statement, Notes, Amount, Tags, Owner, Reviewed, Id, with expenses
 * as negative amounts. Its balance CSV has Date, Balance, Account with one row
 * per account per day and debts as negative balances.
 */
export function detectExportFormat(headers: ImportCell[]): ExportFormat {
  const keys = new Set(headers.map(headerKey));
  const monarch = [
    "date",
    "merchant",
    "category",
    "account",
    "original statement",
    "amount",
  ];
  if (monarch.every((key) => keys.has(key))) return "monarch";
  if (
    ["month", "date", "amount", "category", "notes"].every((key) =>
      keys.has(key),
    )
  )
    return "expense-sheet";
  if (
    ["date", "balance", "account"].every((key) => keys.has(key)) &&
    !hasTransactionAmounts(headers)
  )
    return "monarch-balances";
  return null;
}
/**
 * Finds the Marten account a file's account label refers to. Labels such as
 * "Venture X (...2480)" match by name first, then by name without the suffix,
 * then by the last digits against the account mask. Ambiguous labels return "".
 */
export function matchAccount(label: string, accounts: ImportLookup[]): string {
  const full = normalized(label);
  if (!full) return "";
  const unique = (matches: ImportLookup[]) =>
    matches.length === 1 ? matches[0]._id : "";
  const exact = unique(
    accounts.filter(
      (a) => normalized(a.name) === full || a.importName === full,
    ),
  );
  if (exact) return exact;
  const suffix = /^(.*?)\s*\(\s*(?:\.{3}|…)?\s*[x*#•]*(\d{2,})\s*\)$/i.exec(
    label.trim(),
  );
  if (!suffix) return "";
  const base = normalized(suffix[1]),
    digits = suffix[2].slice(-4);
  const byName = unique(accounts.filter((a) => normalized(a.name) === base));
  if (byName) return byName;
  const byMask = accounts.filter(
    (a) => a.mask && a.mask.replace(/\D/g, "").slice(-4) === digits,
  );
  if (byMask.length === 1) return byMask[0]._id;
  return unique(
    byMask.filter((a) => {
      const name = normalized(a.name);
      return name.includes(base) || base.includes(name);
    }),
  );
}
export function matchCategory(
  label: string,
  categories: ImportLookup[],
): string {
  const matches = categories.filter(
    (item) =>
      normalized(item.name) === normalized(label) ||
      item.importName === normalized(label),
  );
  return matches.length === 1 ? matches[0]._id : "";
}
/** Splits a tag cell such as "Travel, Reimbursable" into distinct names. */
export function parseImportTags(value: ImportCell | undefined): string[] {
  const names: string[] = [];
  for (const part of cellText(value).split(/[,;|]/)) {
    const name = part.trim().replace(/\s+/g, " ");
    if (!name || names.some((n) => n.toLowerCase() === name.toLowerCase()))
      continue;
    if (name.length > 60)
      throw new Error("Tag names need at most 60 characters.");
    names.push(name);
  }
  if (names.length > 30) throw new Error("Use at most 30 tags per row.");
  return names;
}
export function parseImportReviewed(value: ImportCell | undefined): boolean {
  return /^(reviewed|yes|true|y|1|x|✓)$/i.test(cellText(value));
}
export function suggestMapping(headers: ImportCell[]): ImportMapping {
  const keys = headers.map(headerKey);
  // Names are listed in priority order, so "description" wins over "merchant"
  // when a file (such as a Monarch export) has both.
  const find = (...names: string[]) => {
    for (const name of names) {
      const index = keys.indexOf(name);
      if (index >= 0) return index;
    }
    return -1;
  };
  return {
    month: find("month"),
    year: find("year"),
    date: find(
      "date",
      "transaction date",
      "posted date",
      "post date",
      "trade date",
      "posting date",
      "trans date",
      "day",
    ),
    description: find(
      "description",
      "original statement",
      "original description",
      "payee",
      "vendor",
      "store",
      "payee description",
      "name",
      "merchant",
      "transaction description",
      "memo",
    ),
    type: find("type", "transaction type", "dr cr", "debit credit"),
    amount: find(
      "amount",
      "transaction amount",
      "amt",
      "cost",
      "price",
      "net amount",
      "total",
    ),
    debit: find(
      "debit",
      "debits",
      "withdrawal",
      "withdrawals",
      "money out",
      "paid out",
      "outflow",
      "expense",
    ),
    credit: find(
      "credit",
      "credits",
      "deposit",
      "deposits",
      "money in",
      "paid in",
      "inflow",
      "income",
    ),
    merchant: find("merchant", "payee", "merchant name"),
    category: find("category", "category name"),
    account: find("account", "account name"),
    notes: find("notes", "note", "memo"),
    tags: find("tags", "tag", "labels"),
    reviewed: find("reviewed", "review status"),
    id: find("id", "transaction id", "external id", "reference"),
  };
}

function hasTransactionAmounts(headers: ImportCell[]) {
  const { amount, debit, credit } = suggestMapping(headers);
  return amount >= 0 || debit >= 0 || credit >= 0;
}

/** Ignore blank/title rows, but leave the user in control of the selected header. */
export function suggestHeaderRow(rows: ImportCell[][]): number {
  let bestRow = 1,
    bestScore = 0;
  rows.slice(0, 50).forEach((row, index) => {
    const mapping = suggestMapping(row);
    const format = detectExportFormat(row);
    if (
      mapping.date < 0 ||
      (mapping.amount < 0 && mapping.debit < 0 && format !== "monarch-balances")
    )
      return;
    const score =
      Object.values(mapping).filter((column) => column >= 0).length +
      (format ? 10 : 0);
    if (score > bestScore) {
      bestScore = score;
      bestRow = index + 1;
    }
  });
  return bestRow;
}

/** Full dates retain their own year; a day number needs an explicit month and year. */
export function parseImportRowDate(
  row: ImportCell[],
  options: ImportOptions,
  date1904 = false,
): string {
  const { mapping } = options;
  const value = row[mapping.date];
  const dayText = cellText(value);
  if (
    mapping.month >= 0 &&
    typeof value === "number" &&
    value >= 0 &&
    value < 100 &&
    !Number.isInteger(value)
  )
    throw new Error("Use a whole day number with Month, or a full date.");
  if (
    mapping.month < 0 &&
    (/^\d{1,2}$/.test(dayText) || (typeof value === "number" && value < 32))
  )
    throw new Error("Map Month for day numbers or use a full date.");
  if (!/^\d{1,2}$/.test(dayText) || mapping.month < 0)
    return parseImportDate(value, options.dateOrder, date1904);
  const text = cellText(row[mapping.month]).toLowerCase().replace(/\.$/, "");
  const names = [
    "january",
    "february",
    "march",
    "april",
    "may",
    "june",
    "july",
    "august",
    "september",
    "october",
    "november",
    "december",
  ];
  const withYear = /^(\d{4})[-/](\d{1,2})$/.exec(text);
  const parts = /^(\d{1,2}|[a-z]+)\.?(?:[\s,/-]+(\d{4}))?$/.exec(text);
  const monthText = withYear?.[2] ?? parts?.[1] ?? "";
  const namedMonth = names.findIndex(
    (name) =>
      name === monthText ||
      name.slice(0, 3) === monthText ||
      (name === "september" && monthText === "sept"),
  );
  const month = /^\d{1,2}$/.test(monthText)
    ? Number(monthText)
    : namedMonth + 1;
  if (month < 1 || month > 12)
    throw new Error(
      "Choose a Month column containing a month name or number (1–12).",
    );
  const monthYear = withYear?.[1] ?? parts?.[2] ?? "";
  const rowYear = cellText(row[mapping.year]);
  if (monthYear && rowYear && monthYear !== rowYear)
    throw new Error("Month and Year contain different years.");
  const year = rowYear || monthYear || options.fallbackYear?.trim();
  if (!year || !/^\d{4}$/.test(year))
    throw new Error(
      "Enter the year for day-only dates, or include a four-digit year in Month or Year.",
    );
  return parseImportDate(`${year}-${month}-${dayText}`, options.dateOrder);
}

export function parseImportMoney(value: ImportCell | undefined): number {
  if (typeof value === "number") {
    const cents = Math.round(value * 100);
    if (
      !Number.isFinite(value) ||
      Math.abs(value * 100 - cents) > 0.000001 ||
      Math.abs(cents) > 1e13
    )
      throw new Error("Amount must have no more than two decimal places.");
    return cents;
  }
  let text = cellText(value).replace(/\u2212/g, "-");
  if (!text) throw new Error("Amount is missing.");
  const parentheses = /^\(.*\)$/.test(text);
  if (parentheses) text = text.slice(1, -1).trim();
  const parts =
    /^([+-]?)(?:USD\s+|\$\s*)?([+-]?)(\d+|\d{1,3}(?:,\d{3})+)(?:\.(\d+))?\s*(CR|DR|-)?$/i.exec(
      text,
    );
  if (
    !parts ||
    [parentheses, parts[1], parts[2], parts[5]].filter(Boolean).length > 1
  )
    throw new Error("Use a number such as 42.50, $1,234.56, or (42.50).");
  const negative =
    parentheses ||
    parts[1] === "-" ||
    parts[2] === "-" ||
    /^(CR|-)$/i.test(parts[5] ?? "");
  const result =
    parseImportMoney(
      Number(parts[3].replace(/,/g, "") + "." + (parts[4] ?? "")),
    ) * (negative ? -1 : 1);
  if (!Number.isSafeInteger(result) || Math.abs(result) > 1e13)
    throw new Error("Amount is too large.");
  return result;
}

export function parseImportDate(
  value: ImportCell | undefined,
  order: "mdy" | "dmy",
  date1904 = false,
): string {
  if (typeof value === "number") {
    const serial = Math.floor(value);
    if (
      !Number.isFinite(value) ||
      serial < 0 ||
      (!date1904 && serial === 60) ||
      serial > 2958465
    )
      throw new Error("Invalid Excel date.");
    const base = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 31);
    const result = new Date(
      base + (serial - (!date1904 && serial > 60 ? 1 : 0)) * 86400000,
    )
      .toISOString()
      .slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(result) || result < "1900-01-01")
      throw new Error("Invalid Excel date.");
    return result;
  }
  const text = cellText(value).replace(
    / (?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?:\s*[AP]M)?$/i,
    "",
  );
  let year: number, month: number, day: number;
  const iso =
    /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(
      text,
    );
  const slash = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})$/.exec(text);
  const dot = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(text);
  const named =
    /^(?:([a-z]+\.?)[ -](\d{1,2})|([0-9]{1,2})[ -]([a-z]+\.?)),?[ -](\d{4})$/i.exec(
      text,
    );
  if (iso) [, year, month, day] = iso.map(Number);
  else if (dot) [, day, month, year] = dot.map(Number);
  else if (named) {
    const label = (named[1] || named[4]).toLowerCase().replace(/\.$/, "");
    month =
      "january february march april may june july august september october november december"
        .split(" ")
        .findIndex(
          (m) =>
            m === label ||
            m.slice(0, 3) === label ||
            (m === "september" && label === "sept"),
        ) + 1;
    day = Number(named[2] || named[3]);
    year = Number(named[5]);
  } else if (slash) {
    year = Number(slash[3]);
    if (slash[3].length === 2) year += year < 70 ? 2000 : 1900;
    month = Number(slash[order === "mdy" ? 1 : 2]);
    day = Number(slash[order === "mdy" ? 2 : 1]);
  } else
    throw new Error(
      "Use a full date such as 2021-01-02, or check the date order.",
    );
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    year < 1900 ||
    year > 9999 ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  )
    throw new Error("Date does not exist.");
  return date.toISOString().slice(0, 10);
}

export function isSummary(row: ImportCell[], mapping: ImportMapping) {
  return [
    row.find((c) => cellText(c)),
    row[mapping.description],
    row[mapping.merchant],
    row[mapping.category],
  ].some((c) =>
    /^(?:(?:grand |sub ?)?total(?: for .+)?|balance forward|ending balance|beginning balance|opening balance)\s*:?$/i.test(
      cellText(c),
    ),
  );
}
function direction(value: string) {
  if (
    /^(debit|dr|d|expense|withdrawal|outflow|sale|purchase|fee)$/i.test(value)
  )
    return 1;
  if (/^(credit|cr|c|income|deposit|inflow|refund|return)$/i.test(value))
    return -1;
  return 0;
}
export function analyzeSheet(
  rows: ImportCell[][],
  headerRow = suggestHeaderRow(rows),
) {
  const headers = rows[headerRow - 1] ?? [],
    mapping = suggestMapping(headers),
    format = detectExportFormat(headers);
  const amountMode: ImportOptions["amountMode"] =
    mapping.debit >= 0 && mapping.credit >= 0 ? "separate" : "signed";
  let votes = 0,
    typed = false,
    examples = 0;
  for (let i = headerRow; i < rows.length; i++) {
    const row = rows[i];
    if (!cellText(row[mapping.date]) || isSummary(row, mapping)) continue;
    if (direction(cellText(row[mapping.type]))) typed = true;
    try {
      const cents = parseImportMoney(
        amountMode === "signed"
          ? row[mapping.amount]
          : cellText(row[mapping.debit]) || row[mapping.credit],
      );
      examples++;
      if (!/(cr|dr)$/i.test(cellText(row[mapping.amount])))
        votes += Math.sign(cents);
    } catch {
      continue;
    }
  }
  // Many banks use Type for unrelated codes such as ACH or POS.
  if (
    !typed &&
    !/^(dr.cr|debit.credit)$/i.test(cellText(headers[mapping.type]))
  )
    mapping.type = -1;
  const complete =
    mapping.date >= 0 &&
    (mapping.description >= 0 || format === "expense-sheet") &&
    (mapping.amount >= 0 || amountMode === "separate");
  const score = complete
    ? 100 +
      Math.min(30, examples) +
      Object.values(mapping).filter((i) => i >= 0).length
    : format === "monarch-balances"
      ? 70
      : 0;
  return {
    score,
    headerRow,
    mapping,
    format,
    amountMode,
    negativeExpenses:
      amountMode === "signed" &&
      mapping.type < 0 &&
      (format === "monarch" || votes < 0),
    keepDuplicates: format === "expense-sheet",
  };
}
const blankAmount = (cell: ImportCell | undefined) =>
  /^(?:-|—|n\/a)?$/i.test(cellText(cell));

export function previewImport(
  sheet: ImportSheet,
  options: ImportOptions,
  accounts: ImportLookup[],
  categories: ImportLookup[],
) {
  const valid: ReadyImportRow[] = [],
    rejected: { rowNumber: number; description: string; reason: string }[] = [];
  const accountNames = new Map<string, ImportNameMatch>(),
    categoryNames = new Map<string, ImportNameMatch>();
  let duplicates = 0,
    summaries = 0;
  const seen = new Map<string, number>();
  const { mapping } = options;
  const expenseSheet =
    detectExportFormat(sheet.rows[options.headerRow - 1] ?? []) ===
    "expense-sheet";
  const sourceRows = sheet.rows.slice(options.headerRow);
  const count = sourceRows.filter((row) =>
    row.some((cell) => cellText(cell)),
  ).length;
  const summary = () => ({
    summaries,
    accountNames: [...accountNames.values()],
    categoryNames: [...categoryNames.values()],
  });
  if (count > MAX_IMPORT_ROWS)
    return {
      valid,
      rejected,
      duplicates,
      ...summary(),
      error: "Import at most 50,000 rows per file.",
    };
  if (
    mapping.date < 0 ||
    (mapping.description < 0 && !expenseSheet) ||
    (options.amountMode === "signed"
      ? mapping.amount < 0
      : mapping.debit < 0 || mapping.credit < 0)
  )
    return {
      valid,
      rejected,
      duplicates,
      ...summary(),
      error: "Map the date, description, and amount columns to see a preview.",
    };
  if (options.amountMode === "separate" && mapping.debit === mapping.credit)
    return {
      valid,
      rejected,
      duplicates,
      ...summary(),
      error: "Choose different columns for money out and money in.",
    };
  // Each distinct account or category label resolves once: the preview's
  // explicit choice wins, otherwise the automatic name match.
  function resolveAccount(label: string) {
    const known = accountNames.get(label);
    if (known) {
      known.rows++;
      return known.id;
    }
    const chosen = Object.prototype.hasOwnProperty.call(
      options.accountMap,
      label,
    )
      ? options.accountMap[label]
      : undefined;
    const automatic = chosen === undefined;
    const id = automatic ? matchAccount(label, accounts) : chosen;
    accountNames.set(label, { name: label, id, rows: 1, automatic });
    return id;
  }
  function resolveCategory(label: string) {
    const known = categoryNames.get(label);
    if (known) {
      known.rows++;
      return known.id;
    }
    const chosen = Object.prototype.hasOwnProperty.call(
      options.categoryMap,
      label,
    )
      ? options.categoryMap[label]
      : undefined;
    const automatic = chosen === undefined;
    const id = automatic ? matchCategory(label, categories) : chosen;
    categoryNames.set(label, { name: label, id, rows: 1, automatic });
    return id;
  }
  sourceRows.forEach((row, index) => {
    if (!row.some((cell) => cellText(cell))) return;
    const rowNumber = index + options.headerRow + 1;
    if (isSummary(row, mapping)) {
      summaries++;
      return;
    }
    const originalName =
      cellText(row[mapping.description]) ||
      cellText(row[mapping.merchant]) ||
      (expenseSheet
        ? cellText(row[mapping.category]) || "Imported expense"
        : "");
    try {
      if (!originalName || originalName.length > 500)
        throw new Error("Description needs 1–500 characters.");
      const descriptionInferred =
        expenseSheet &&
        !cellText(row[mapping.description]) &&
        !cellText(row[mapping.merchant]);
      const merchantName = descriptionInferred
        ? ""
        : cellText(row[mapping.merchant]) ||
          cleanMerchantName(originalName) ||
          originalName;
      if (merchantName.length > 120)
        throw new Error(
          "Merchant needs at most 120 characters. Map a shorter merchant column.",
        );
      const date = parseImportRowDate(row, options, sheet.date1904);
      let amountCents: number;
      if (options.amountMode === "signed") {
        const raw = row[mapping.amount],
          cents = parseImportMoney(raw);
        const suffix = /(cr|dr)$/i.exec(cellText(raw));
        if (mapping.type >= 0) {
          const sign = direction(cellText(row[mapping.type]));
          if (!sign || (suffix && direction(suffix[1]) !== sign))
            throw new Error(
              "Check Debit or Credit in Type, or unmap Type to use signed amounts.",
            );
          amountCents = Math.abs(cents) * sign;
        } else
          amountCents = cents * (options.negativeExpenses && !suffix ? -1 : 1);
      } else {
        const debit = blankAmount(row[mapping.debit])
          ? 0
          : parseImportMoney(row[mapping.debit]);
        const credit = blankAmount(row[mapping.credit])
          ? 0
          : parseImportMoney(row[mapping.credit]);
        if (debit < 0 || credit < 0)
          throw new Error(
            "Money out and money in must be positive; use a signed amount column for negative values.",
          );
        if (debit && credit)
          throw new Error("Both money out and money in contain an amount.");
        if (blankAmount(row[mapping.debit]) && blankAmount(row[mapping.credit]))
          throw new Error("Amount is missing.");
        amountCents = debit - credit;
      }
      // Category names resolve before the account check so every category in
      // the file is listed even while some rows still need an account.
      const categoryName = cellText(row[mapping.category]);
      const matchedCategory = categoryName ? resolveCategory(categoryName) : "";
      const accountName = cellText(row[mapping.account]);
      const accountId = accountName
        ? resolveAccount(accountName)
        : options.accountId;
      if (!accountId || !accounts.some((a) => a._id === accountId))
        throw new Error(
          accountName
            ? `Choose the Marten account for “${accountName}” under Accounts in this file, or unmap Account to use the default.`
            : "Choose a default account.",
        );
      const categoryMatched =
        !!matchedCategory && categories.some((c) => c._id === matchedCategory);
      const categoryId = categoryMatched ? matchedCategory : options.categoryId;
      if (!categoryId || !categories.some((c) => c._id === categoryId))
        throw new Error("Choose a default category.");
      const notes = cellText(row[mapping.notes]);
      if (notes.length > 10000)
        throw new Error("Notes exceed 10,000 characters.");
      const tags = parseImportTags(row[mapping.tags]);
      const reviewed = parseImportReviewed(row[mapping.reviewed]);
      // A source transaction ID (such as Monarch's) identifies the row on its
      // own, so two identical purchases with different IDs both import.
      const externalId = cellText(row[mapping.id]);
      if (externalId.length > 120)
        throw new Error("Transaction ID needs at most 120 characters.");
      const base = externalId
        ? JSON.stringify(["id", externalId])
        : JSON.stringify([
            accountId,
            date,
            normalized(originalName),
            amountCents,
            ...(descriptionInferred ? [normalized(categoryName), notes] : []),
          ]);
      const occurrence = seen.get(base) ?? 0;
      seen.set(base, occurrence + 1);
      if (occurrence && (externalId || !options.keepDuplicates)) {
        duplicates++;
        return;
      }
      valid.push({
        rowNumber,
        accountId,
        categoryId,
        categoryMatched,
        date,
        amountCents,
        originalName,
        merchantName,
        notes,
        tags,
        reviewed,
        fingerprint: `${base}:${occurrence}`,
        ...(descriptionInferred ? { descriptionInferred: true } : {}),
        warning:
          categoryName && !categoryMatched
            ? `“${categoryName}” uses the default category.`
            : undefined,
      });
    } catch (error) {
      rejected.push({
        rowNumber,
        description: originalName,
        reason: error instanceof Error ? error.message : "Invalid row.",
      });
    }
  });
  return {
    valid,
    rejected,
    duplicates,
    ...summary(),
    error: count
      ? ""
      : "This worksheet has column headers but no expense rows. Choose a filled-in spreadsheet to import.",
  };
}
export type BalanceImportRow = {
  rowNumber: number;
  accountId: string;
  date: string;
  balanceCents: number;
};
/**
 * Previews a balance-history file with Date, Balance, and Account columns,
 * such as Monarch Money's balance export. Monarch lists credit cards and loans
 * as negative balances; Marten stores the amount owed, so those are inverted.
 */
export function previewBalanceImport(
  sheet: ImportSheet,
  options: {
    headerRow: number;
    dateOrder: "mdy" | "dmy";
    accountMap: Record<string, string>;
    invertDebts: boolean;
  },
  accounts: ImportLookup[],
) {
  const headers = sheet.rows[options.headerRow - 1] ?? [];
  const keys = headers.map(headerKey);
  const columns = {
    date: keys.indexOf("date"),
    balance: keys.indexOf("balance"),
    account: keys.indexOf("account"),
  };
  const valid: BalanceImportRow[] = [],
    rejected: { rowNumber: number; description: string; reason: string }[] = [];
  const accountNames = new Map<string, ImportNameMatch>();
  const latest = new Map<string, number>();
  let skipped = 0;
  const sourceRows = sheet.rows.slice(options.headerRow);
  if (columns.date < 0 || columns.balance < 0 || columns.account < 0)
    return {
      valid,
      rejected,
      skipped,
      accountNames: [],
      error: "Use columns named Date, Balance, and Account.",
    };
  if (sourceRows.length > MAX_IMPORT_ROWS)
    return {
      valid,
      rejected,
      skipped,
      accountNames: [],
      error: "Import at most 50,000 balance rows per file.",
    };
  sourceRows.forEach((row, index) => {
    if (!row.some((cell) => cellText(cell))) return;
    const rowNumber = index + options.headerRow + 1;
    const label = cellText(row[columns.account]);
    try {
      if (!label) throw new Error("Account is missing.");
      let match = accountNames.get(label);
      if (!match) {
        const chosen = Object.prototype.hasOwnProperty.call(
          options.accountMap,
          label,
        )
          ? options.accountMap[label]
          : undefined;
        match = {
          name: label,
          id: chosen === undefined ? matchAccount(label, accounts) : chosen,
          rows: 0,
          automatic: chosen === undefined,
        };
        accountNames.set(label, match);
      }
      match.rows++;
      const chosenId = match.id;
      const account = accounts.find((a) => a._id === chosenId);
      if (/^\d{1,2}$/.test(cellText(row[columns.date])))
        throw new Error("Use a full date.");
      const date = parseImportDate(
        row[columns.date],
        options.dateOrder,
        sheet.date1904,
      );
      let balanceCents = parseImportMoney(row[columns.balance]);
      if (!account) {
        skipped++;
        return;
      }
      if (
        options.invertDebts &&
        (account.kind === "credit" || account.kind === "loan")
      )
        balanceCents = -balanceCents;
      // One balance per account per day: a later row for the same day wins.
      const key = `${account._id}:${date}`;
      const existing = latest.get(key);
      if (existing !== undefined) {
        valid[existing].balanceCents = balanceCents;
        return;
      }
      latest.set(key, valid.length);
      valid.push({ rowNumber, accountId: account._id, date, balanceCents });
    } catch (error) {
      rejected.push({
        rowNumber,
        description: label,
        reason: error instanceof Error ? error.message : "Invalid row.",
      });
    }
  });
  return {
    valid,
    rejected,
    skipped,
    accountNames: [...accountNames.values()],
    error: "",
  };
}

export async function importRowKey(row: ReadyImportRow) {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(row.fingerprint),
  );
  return Array.from(new Uint8Array(hash), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
