import {
  analyzeSheet,
  isSummary,
  loadImportSource,
  parseImportDate,
  parseImportMoney,
  type ImportCell,
} from "./transactionImport";
import type { CellObject } from "xlsx";

const safeFormats = new Set([
  "General",
  "0",
  "0.00",
  "#,##0",
  "#,##0.00",
  "$#,##0.00",
  "0%",
  "0.00%",
  "m/d/yy",
  "mm/dd/yyyy",
  "yyyy-mm-dd",
  "d-mmm-yy",
  "d-mmm",
  "mmm-yy",
  "m/d/yy h:mm",
]);
const generic = new Set(
  "date description merchant category account notes amount debit credit balance month year total subtotal payment day type expense income vendor store payee tags withdrawal deposit outflow inflow".split(
    " ",
  ),
);
const label = (role: string, index: number) =>
  role + "_" + String(index + 1).padStart(2, "0");
const random = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;

// Construct every output field explicitly. Even Excel format strings and function
// names can contain arbitrary private text.
export async function layoutSample(file: File) {
  const source = await loadImportSource(file);
  const { read, utils, SSF } = await import("xlsx");
  const book = source.bytes
    ? read(source.bytes, {
        cellFormula: true,
        cellNF: true,
        cellHTML: false,
        cellText: false,
        sheetRows: 50051,
        sheets: source.sheets.slice(0, 12),
      })
    : undefined;
  const date1904 = !!book?.Workbook?.WBProps?.date1904;
  const offset = 3653 + Math.floor(random() * 7300);
  const aliases = new Map<string, Map<string, string>>();
  function alias(role: string, text: string) {
    const map = aliases.get(role) ?? new Map<string, string>();
    aliases.set(role, map);
    if (!map.has(text)) map.set(text, label(role, map.size));
    return map.get(text);
  }
  function sanitize(value: ImportCell, role: string, cell?: CellObject) {
    const raw = String(value ?? "").trim();
    const fmt = String(cell?.z ?? "");
    const dateFormat = SSF.is_date(fmt);
    const meta = {
      type: cell?.t ?? (raw ? "s" : "blank"),
      numFmt: !fmt
        ? undefined
        : safeFormats.has(fmt)
          ? fmt
          : dateFormat
            ? "date"
            : "custom",
      hasFormula: !!cell?.f,
      functions: cell?.f
        ? [
            ...new Set(
              cell.f
                .replace(/"(?:""|[^"])*"|'(?:''|[^'])*'/g, "")
                .toUpperCase()
                .match(
                  /\b(?:SUM|AVERAGE|COUNT|IF|ROUND|MIN|MAX|SUBTOTAL|SUMIF|SUMIFS|IFERROR)(?=\s*\()/g,
                ) ?? [],
            ),
          ]
        : undefined,
    };
    if (!raw) return cell?.f ? meta : null;
    if (typeof value === "string" || role === "Date" || dateFormat) {
      try {
        const date = parseImportDate(value, "mdy", date1904);
        const shifted = new Date(Date.parse(date) + offset * 86400000)
          .toISOString()
          .split("T")[0];
        return {
          ...meta,
          date: shifted,
          style:
            typeof value === "number"
              ? "serial"
              : raw
                  .replace(/[a-z]+/gi, "Mon")
                  .replace(/\d/g, "#")
                  .slice(0, 30),
        };
      } catch {
        /* Unknown dates and free text get placeholders below. */
      }
    }
    if (
      ["Account", "Merchant", "Note", "Category", "Header", "Date"].includes(
        role,
      )
    ) {
      return {
        ...meta,
        value:
          role === "Header" && generic.has(raw.toLowerCase())
            ? raw.toLowerCase()
            : alias(role, raw),
      };
    }
    try {
      const actual = parseImportMoney(value) / 100;
      const decimals =
        typeof value === "number"
          ? (fmt.match(/\.([0#]+)/)?.[1].length ??
            String(actual).split(".")[1]?.length ??
            0)
          : (raw.match(/\.(\d+)/)?.[1].length ?? 0);
      const unit = 10 ** Math.floor(Math.log10(Math.abs(actual) || 1));
      const places = Math.min(15, decimals);
      let synthetic = Number(
        (Math.sign(actual) * unit * (1 + random() * 8)).toFixed(places),
      );
      if (actual && synthetic === actual)
        synthetic = Number((actual + Math.sign(actual) * unit).toFixed(places));
      return { ...meta, decimals, sign: Math.sign(actual), value: synthetic };
    } catch {
      return {
        ...meta,
        value:
          role === "Type" && generic.has(raw.toLowerCase())
            ? raw.toLowerCase()
            : alias(role, raw),
      };
    }
  }
  const sheets = source.sheets.slice(0, 12).map((name, index) => {
    const ws = book?.Sheets[name];
    const range = utils.decode_range(ws?.["!ref"] ?? "A1");
    range.s = { r: 0, c: 0 };
    range.e.c = Math.min(99, range.e.c);
    range.e.r = Math.min(50050, range.e.r);
    const rows =
      source.rows ??
      (ws
        ? utils.sheet_to_json<ImportCell[]>(ws, {
            header: 1,
            range,
            defval: null,
            blankrows: true,
          })
        : []);
    const analysis = analyzeSheet(rows),
      { mapping: m, headerRow } = analysis;
    const counts = new Map<string, number>();
    const sample = [];
    // Reconstruct a subtotal only when its complete group is represented.
    const sums = new Map<number, { original: number; synthetic: number }>();
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      let kind =
        i < headerRow - 1
          ? "preamble"
          : i === headerRow - 1
            ? "header"
            : !row.some((v) => String(v ?? "").trim())
              ? "blank"
              : isSummary(row, m)
                ? "subtotal"
                : "data";
      if (kind === "data") {
        try {
          parseImportDate(row[m.date], "mdy", date1904);
          if (m.amount >= 0) parseImportMoney(row[m.amount]);
        } catch {
          kind = "check";
        }
      }
      const count = counts.get(kind) ?? 0;
      if (count >= (kind === "data" ? 4 : 2)) {
        sums.clear();
        continue;
      }
      counts.set(kind, count + 1);
      const cells = row.slice(0, 32).map((value, c) => {
        const role =
          kind === "header"
            ? "Header"
            : c === m.date
              ? "Date"
              : c === m.account
                ? "Account"
                : c === m.category
                  ? "Category"
                  : c === m.notes
                    ? "Note"
                    : c === m.merchant || c === m.description
                      ? "Merchant"
                      : c === m.type
                        ? "Type"
                        : "Text";
        const safe = sanitize(
          value,
          role,
          ws?.[utils.encode_cell({ r: i, c })],
        );
        if (
          safe &&
          "value" in safe &&
          typeof safe.value === "number" &&
          [m.amount, m.debit, m.credit].includes(c)
        ) {
          const original = parseImportMoney(value);
          const sum = sums.get(c) ?? { original: 0, synthetic: 0 };
          if (kind === "subtotal") {
            if (
              sum.original === original &&
              sum.synthetic !== original &&
              Math.sign(sum.synthetic) === Math.sign(original)
            )
              safe.value = sum.synthetic / 100;
          } else if (kind === "data") {
            sums.set(c, {
              original: sum.original + original,
              synthetic: sum.synthetic + Math.round(safe.value * 100),
            });
          }
        }
        return safe;
      });
      if (kind === "subtotal") sums.clear();
      sample.push({ row: i + 1, kind, cells });
    }
    return {
      name: label("Sheet", index),
      analysis,
      merges: ws?.["!merges"]?.slice(0, 30).map((r) => utils.encode_range(r)),
      sample,
    };
  });
  return JSON.stringify(
    {
      sheetCount: source.sheets.length,
      dateSystem: date1904 ? 1904 : 1900,
      sheets,
    },
    null,
    2,
  );
}
