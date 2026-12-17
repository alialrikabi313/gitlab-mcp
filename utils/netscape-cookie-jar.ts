import { isIP } from "node:net";
import { type Cookie, type CookieJar, parse as parseCookie } from "tough-cookie";

export interface CookieJarWarnLogger {
  warn: (obj: Record<string, unknown>, msg: string) => void;
}

/**
 * True when a Netscape cookie domain is an IPv4 or IPv6 address.
 * Accepts a leading `.` and IPv6 with or without wrapping brackets. IPv4 short
 * forms such as `127.1`, `0x7f000001`, `0177.0.0.1`, or `2130706433` are detected
 * too: the loader's `http://<domain>` URL normalizes them to a dotted quad. A
 * domain that is not a valid URL host counts as a hostname.
 */
export function isIpCookieDomain(domain: string): boolean {
  let host = domain.startsWith(".") ? domain.slice(1) : domain;
  if (host.startsWith("[") && host.endsWith("]")) {
    host = host.slice(1, -1);
  }
  if (isIP(host) !== 0) {
    return true;
  }
  try {
    return isIP(new URL(`http://${host}`).hostname) !== 0;
  } catch {
    // Not a valid URL host, so not an IP address.
    return false;
  }
}

/**
 * True when a Netscape cookie file entry is a host-only cookie: the "include
 * subdomains" column is `FALSE` and the domain has no leading `.`. curl and browser
 * cookie exporters write session cookies such as `_gitlab_session` this way.
 */
function isHostOnlyEntry(domain: string, includeSubdomains: string): boolean {
  return includeSubdomains === "FALSE" && !domain.startsWith(".");
}

/**
 * Load Netscape cookie file content into `jar`.
 *
 * A host-only entry (`FALSE` without a leading `.`) is set without a `Domain`
 * attribute, so it is sent to that host only. This works for hostnames,
 * single-label hosts such as `gitlab`, and IP addresses: an IPv6 address without
 * brackets is wrapped in them for the cookie URL.
 *
 * Every other entry is set with `Domain=<domain>`. For such an entry tough-cookie
 * throws on an IPv4 domain (public suffix, or for `127.1` a host mismatch because
 * the URL host is `127.0.0.1`) and on an IPv6 domain without brackets (the URL
 * `https://::1` is invalid), which stops the load. A bracketed IPv6 domain
 * (`[::1]`) is stored but never returned. Every such entry is logged as a warning
 * with the cookie name and domain (never the value) before any cookie is passed to
 * the jar, so an entry that stops the load does not hide later IP entries.
 */
export function loadNetscapeCookies(
  content: string,
  jar: CookieJar,
  log: CookieJarWarnLogger
): void {
  const entries: {
    domain: string;
    name: string;
    hostOnly: boolean;
    cookie: Cookie;
    url: string;
  }[] = [];
  for (let line of content.split("\n")) {
    // Handle #HttpOnly_ prefix
    if (line.startsWith("#HttpOnly_")) {
      line = line.slice(10);
    }
    // Skip comments and empty lines
    if (line.startsWith("#") || !line.trim()) {
      continue;
    }

    // Parse Netscape format: domain, flag, path, secure, expires, name, value
    const parts = line.split("\t");
    if (parts.length >= 7) {
      const [domain, includeSubdomains, cookiePath, secure, expires, name, value] = parts;
      const hostOnly = isHostOnlyEntry(domain, includeSubdomains);

      // Build cookie string in standard format
      const secureFlag = secure === "TRUE" ? "; Secure" : "";
      const expiresFlag =
        expires === "0"
          ? ""
          : `; Expires=${new Date(Number.parseInt(expires, 10) * 1000).toUTCString()}`;
      const domainAttribute = hostOnly ? "" : `; Domain=${domain}`;
      const cookieStr = `${name}=${value}${domainAttribute}; Path=${cookiePath}${secureFlag}${expiresFlag}`;

      // Use tough-cookie's parse function for robust parsing
      const cookie = parseCookie(cookieStr);
      if (cookie) {
        const host = domain.startsWith(".") ? domain.slice(1) : domain;
        // A host-only cookie takes its host from the URL, which needs brackets for IPv6.
        const urlHost = hostOnly && isIP(host) === 6 ? `[${host}]` : host;
        const url = `${secure === "TRUE" ? "https" : "http"}://${urlHost}`;
        entries.push({ domain, name, hostOnly, cookie, url });
      }
    }
  }

  for (const { domain, name, hostOnly } of entries) {
    if (!hostOnly && isIpCookieDomain(domain)) {
      log.warn(
        { cookieName: name, domain },
        "Cookie file entry uses an IP address as its domain with subdomains included (TRUE in the second column, or a leading dot), so this cookie will not be used. An IPv4 domain or an IPv6 domain without brackets makes the cookie file fail to load; a bracketed IPv6 domain is stored but never sent. Set the second column to FALSE and remove the leading dot to load it as a host-only cookie, or use a hostname instead."
      );
    }
  }

  for (const { cookie, url } of entries) {
    jar.setCookieSync(cookie, url);
  }
}
