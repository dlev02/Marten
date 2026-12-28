"use node";
import { ConvexError } from "convex/values";
import { validateHostname, sniffImage } from "./merchantImageValidation";
import { safeWebsiteRequest } from "./safeWebsiteRequest";
const MAX_IMAGE = 2 * 1024 * 1024;
const MAX_HTML = 512 * 1024;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const TWO_LABEL_PUBLIC_SUFFIXES = new Set([
  "co.uk",
  "org.uk",
  "gov.uk",
  "ac.uk",
  "net.uk",
  "me.uk",
  "com.au",
  "net.au",
  "org.au",
  "edu.au",
  "gov.au",
  "co.nz",
  "net.nz",
  "org.nz",
  "govt.nz",
  "ac.nz",
  "co.jp",
  "ne.jp",
  "or.jp",
  "ac.jp",
  "go.jp",
  "co.kr",
  "co.in",
  "org.in",
  "net.in",
  "gov.in",
  "ac.in",
  "com.br",
  "org.br",
  "net.br",
  "gov.br",
  "com.mx",
  "com.cn",
  "co.za",
  "com.sg",
  "com.hk",
  "com.tw",
  "com.tr",
  "com.ar",
  "co.il",
  "co.id",
  "co.th",
  "com.ph",
  "com.vn",
  "com.my",
  "com.eg",
  "com.ng",
  "com.pk",
  "com.ua",
  "com.pl",
  "com.ru",
  "com.co",
  "co.cc",
]);

function logoRootHost(host: string): string {
  if (!host.startsWith("www.")) return host;
  const stripped = host.slice(4);
  const labels = stripped.split(".");
  if (
    labels.length >= 3 ||
    (labels.length === 2 && !TWO_LABEL_PUBLIC_SUFFIXES.has(stripped))
  )
    return stripped;
  return host;
}

function websiteUrl(value: string, base: string, host: string): URL {
  const url = new URL(value.replace(/&amp;/g, "&"), base);
  if (
    url.href.length > 2048 ||
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port
  )
    throw new Error("Unsupported logo location");
  const target = validateHostname(url.hostname);
  // Keep requests on the merchant's own host/subdomains; never query logo services.
  const root = logoRootHost(host);
  if (target !== root && !target.endsWith(`.${root}`))
    throw new Error("Unsupported logo location");
  return url;
}

async function readWebsite(
  url: URL,
  host: string,
  limit: number,
  signal: AbortSignal,
) {
  for (let redirects = 0; redirects <= 3; redirects++) {
    const result = await safeWebsiteRequest(url, limit, signal);
    if (REDIRECT_STATUSES.has(result.status)) {
      if (!result.location || redirects === 3)
        throw new Error("Too many redirects");
      url = websiteUrl(result.location, url.href, host);
      continue;
    }
    if (
      result.status < 200 ||
      result.status >= 300 ||
      result.bytes.byteLength === 0 ||
      result.bytes.byteLength > limit
    )
      throw new Error("Website response unavailable");
    return { bytes: result.bytes, url: url.href };
  }
  throw new Error("Website unavailable");
}

function iconLinks(html: string): string[] {
  const apple: string[] = [],
    icons: string[] = [],
    images: string[] = [];
  // Ignore comments and scripts before reading the bounded document's metadata.
  const markup = html.replace(
    /<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script>/gi,
    "",
  );
  for (const tag of markup.match(/<(?:link|meta)\b[^>]*>/gi) ?? []) {
    const attrs: Record<string, string> = {};
    for (const match of tag.matchAll(
      /([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g,
    ))
      attrs[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4];
    const rel = (attrs.rel ?? "").toLowerCase().split(/\s+/);
    if (attrs.href && rel.some((value) => value.startsWith("apple-touch-icon")))
      apple.push(attrs.href);
    else if (attrs.href && rel.includes("icon")) icons.push(attrs.href);
    else if (
      (attrs.property ?? attrs.name)?.toLowerCase() === "og:image" &&
      attrs.content
    )
      images.push(attrs.content);
  }
  return [...apple, ...icons, ...images].slice(0, 8);
}

export async function fetchWebsiteLogo(
  hostname: string,
): Promise<{ bytes: Uint8Array<ArrayBuffer>; type: string }> {
  const host = validateHostname(hostname);
  const base = `https://${host}/`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    let candidates: string[] = [];
    let documentUrl = base;
    try {
      const page = await readWebsite(
        new URL(base),
        host,
        MAX_HTML,
        controller.signal,
      );
      documentUrl = page.url;
      candidates = iconLinks(new TextDecoder().decode(page.bytes));
    } catch {
      /* Sites without readable HTML may still provide standard icons. */
    }
    for (const path of [
      ...new Set([...candidates, "/apple-touch-icon.png", "/favicon.ico"]),
    ]) {
      try {
        const result = await readWebsite(
          websiteUrl(path, documentUrl, host),
          host,
          MAX_IMAGE,
          controller.signal,
        );
        const type = sniffImage(result.bytes);
        if (type) return { bytes: result.bytes, type };
      } catch {
        /* Try the next first-party candidate. */
      }
    }
  } finally {
    clearTimeout(timer);
  }
  throw new ConvexError(
    "We couldn’t find a supported logo on that website. Check the domain, choose a catalog logo, or upload an image.",
  );
}
