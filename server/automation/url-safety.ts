import { isIP } from "node:net";
import { lookup } from "node:dns/promises";

export function normalizeHost(hostname: string): string {
  return hostname.toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
}

export function getConfiguredAutomationDomain(): string {
  const configured = process.env.INDEXNOW_KEY_LOCATION?.trim();
  if (!configured) throw new Error("INDEXNOW_KEY_LOCATION must define the approved automation domain.");

  let hostname: string;
  try {
    hostname = new URL(configured).hostname;
  } catch {
    throw new Error("INDEXNOW_KEY_LOCATION is not a valid URL.");
  }

  return normalizeHost(hostname);
}

function isPrivateIpv4(address: string): boolean {
  const octets = address.split(".").map(Number);
  if (octets.length !== 4 || octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
  const [a, b] = octets;
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 198 && (b === 18 || b === 19));
}

function isPrivateAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) return isPrivateIpv4(address);
  if (version !== 6) return true;
  const normalized = address.toLowerCase();
  if (normalized === "::" || normalized === "::1" || normalized.startsWith("fc") || normalized.startsWith("fd") || /^fe[89ab]/.test(normalized)) return true;
  const mapped = normalized.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  return mapped ? isPrivateIpv4(mapped[1]) : false;
}

const publicHostCache = new Map<string, number>();

export async function assertSafeAutomationUrl(urlValue: string, allowedDomain: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(urlValue);
  } catch {
    throw new Error("The URL is invalid.");
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("Only HTTP and HTTPS URLs can be monitored.");
  }

  const hostname = normalizeHost(url.hostname);
  if (!hostname || hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local") || hostname.endsWith(".internal")) {
    throw new Error("Private or local hostnames are not allowed.");
  }
  if (hostname !== normalizeHost(allowedDomain)) {
    throw new Error(`URL host ${hostname} is outside the approved domain.`);
  }

  const ipVersion = isIP(url.hostname);
  if (ipVersion) {
    if (isPrivateAddress(url.hostname)) throw new Error("Private IP addresses are not allowed.");
    return url;
  }

  const cachedUntil = publicHostCache.get(url.hostname);
  if (!cachedUntil || cachedUntil <= Date.now()) {
    const addresses = await lookup(url.hostname, { all: true, verbatim: true });
    if (addresses.length === 0 || addresses.some(({ address }) => isPrivateAddress(address))) {
      throw new Error("The URL resolves to a private or reserved IP address.");
    }
    publicHostCache.set(url.hostname, Date.now() + 60_000);
  }

  return url;
}

export async function fetchAutomationResource(
  initialUrl: string,
  allowedDomain: string,
  timeoutMs = 15000,
): Promise<Response> {
  let current = initialUrl;

  for (let redirectCount = 0; redirectCount <= 5; redirectCount++) {
    await assertSafeAutomationUrl(current, allowedDomain);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    let response: Response;
    try {
      response = await fetch(current, {
        redirect: "manual",
        signal: controller.signal,
        headers: { "User-Agent": "IndexNow-Automation/1.0", Accept: "application/xml,text/xml,text/html,*/*;q=0.8" },
      });
    } finally {
      clearTimeout(timeout);
    }

    if (response.status < 300 || response.status >= 400) return response;
    const location = response.headers.get("location");
    if (!location) return response;
    await response.body?.cancel().catch(() => undefined);
    if (redirectCount === 5) throw new Error("The URL exceeded the maximum redirect count.");
    current = new URL(location, current).toString();
  }

  throw new Error("Unable to fetch the requested resource safely.");
}
