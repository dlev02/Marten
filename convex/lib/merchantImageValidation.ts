import { ConvexError } from "convex/values";

const MAX_IMAGE = 2 * 1024 * 1024;
const hostError = "Enter a public website hostname, such as costco.com.";

/** Normalize pasted website addresses, but never accept credentials, ports or IP hosts. */
export function validateHostname(input: string): string {
  const value = input.trim();
  if (!value || value.length > 2048 || /[\\\s@%]/.test(value))
    throw new ConvexError(hostError);
  let url: URL;
  try {
    url = new URL(value.includes("://") ? value : `https://${value}`);
  } catch {
    throw new ConvexError(hostError);
  }
  const host = url.hostname.toLowerCase();
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.port ||
    host.length > 253 ||
    !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host) ||
    host
      .split(".")
      .some(
        (label) =>
          label.length > 63 || label.startsWith("-") || label.endsWith("-"),
      ) ||
    !/\.[a-z]{2,63}$/.test(host) ||
    /(?:^|\.)(?:localhost|local|internal|lan|home|test|invalid|example|onion)$/.test(
      host,
    )
  )
    throw new ConvexError(hostError);
  return host;
}

function decodeSvgValues(svg: string): string {
  const xmlDecoded = svg.replace(
    /&#(?:x([0-9a-f]+)|(\d+));/gi,
    (match, hex: string | undefined, dec: string | undefined) => {
      const code = hex ? parseInt(hex, 16) : parseInt(dec ?? "", 10);
      if (code === 0) return "";
      return Number.isFinite(code) && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    },
  );
  return xmlDecoded
    .replace(
      /\\([0-9a-f]{1,6})(?:\r\n|[ \t\r\n\f])?/gi,
      (match, hex: string) => {
        const code = parseInt(hex, 16);
        if (code === 0) return "";
        return Number.isFinite(code) && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : match;
      },
    )
    .replace(/\\([^\n\r\f0-9a-f])/gi, "$1");
}

function isSafeSvg(bytes: Uint8Array): boolean {
  let raw: string;
  try {
    raw = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return false;
  }
  for (let index = 0; index < raw.length; index++) {
    const code = raw.charCodeAt(index);
    if (code < 0x20 && code !== 9 && code !== 10 && code !== 13) return false;
  }
  let svg = raw.trim();
  const declaration = /^<\?xml\s+([^?>]*)\?>\s*/i.exec(svg);
  if (declaration) {
    const encoding = /\bencoding\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(
      declaration[1],
    );
    if (encoding) {
      const name = (encoding[1] ?? encoding[2] ?? "").trim().toLowerCase();
      if (!["utf-8", "utf8", "us-ascii", "ascii"].includes(name)) return false;
    }
    svg = svg.slice(declaration[0].length);
  }
  // Reject xml-stylesheet and any other processing instruction after the declaration.
  if (svg.includes("<?")) return false;
  if (
    !/^(?:<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(svg) ||
    !/<\/svg>\s*$/i.test(svg)
  )
    return false;
  if (
    /<(?:[^\s<>"'/=:]+:)?(?:script|foreignObject|iframe|object|embed|image|use|style|animate\w*|set|handler|meta|link|base|form|input|button|textarea|select|audio|video|source|img|feImage)\b|\bon\w+\s*=|<!ENTITY|<!DOCTYPE|[\s:](?:href|src|srcset|action|formaction|poster|ping)\s*=/i.test(
      svg,
    )
  )
    return false;
  const activeValue =
    /url\s*\(|@import|javascript:|vbscript:|1999\/xhtml|1998\/math\/mathml/i;
  return !activeValue.test(svg) && !activeValue.test(decodeSvgValues(svg));
}

/** Content-Type is untrusted. SVGs must also be self-contained passive images. */
export function sniffImage(bytes: Uint8Array): string | null {
  const starts = (...signature: number[]) =>
    signature.every((byte, index) => bytes[index] === byte);
  if (bytes.length < 12 || bytes.length > MAX_IMAGE) return null;
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))
    return "image/png";
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  const ascii = (start: number, end: number) =>
    String.fromCharCode(...bytes.slice(start, end));
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (starts(0, 0, 1, 0) && (bytes[4] || bytes[5])) return "image/x-icon";
  if (isSafeSvg(bytes)) return "image/svg+xml";
  return null;
}
