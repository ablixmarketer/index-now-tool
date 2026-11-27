import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { brotliDecompressSync, gunzipSync, inflateSync } from "node:zlib";

type ResolvedAddress = { address: string; family: number };

const MAX_AUTOMATION_RESPONSE_BYTES = 50 * 1024 * 1024;

export function normalizeHost(hostname: string): string {
  return hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "").replace(/^www\./, "");
}

export function getConfiguredAutomationDomain(): string {
  const configured = process.env.INDEXNOW_KEY_LOCATION?.trim();
  if (!configured) throw new Error("INDEXNOW_KEY_LOCATION must define the approved automation domain.");

  let hostname: string;
  try {
    const configuredUrl = new URL(configured);
    if (configuredUrl.protocol !== "http:" && configuredUrl.protocol !== "https:") throw new Error("Invalid protocol");
    hostname = configuredUrl.hostname;
  } catch {
    throw new Error("INDEXNOW_KEY_LOCATION is not a valid URL.");
  }

  return normalizeHost(hostname);
}

function isPrivateIpv4(address: string): boolean {
  const octets = address.split(".").map(Number);
  if (octets.length !== 4 || octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
  const [a, b, c] = octets;
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 0 || b === 168 || (b === 88 && c === 99))) ||
    (a === 192 && b === 0 && c === 2) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113);
}

function isPrivateAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) return isPrivateIpv4(address);
  if (version !== 6) return true;

  const normalized = address.toLowerCase();
  const mapped = normalized.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateIpv4(mapped[1]);

  // Only globally routable unicast IPv6 is allowed; reject unspecified, loopback,
  // unique-local, link-local, multicast, and special-purpose ranges.
  const firstHextet = Number.parseInt(normalized.split(":")[0] || "0", 16);
  return firstHextet < 0x2000 || firstHextet > 0x3fff ||
    normalized.startsWith("2001:db8:") || normalized.startsWith("2001:10:") || normalized.startsWith("2001:20:");
}

function hostnameForLookup(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, "");
}

async function resolveApprovedPublicAddress(url: URL): Promise<ResolvedAddress> {
  const hostname = hostnameForLookup(url);
  const version = isIP(hostname);
  if (version) {
    if (isPrivateAddress(hostname)) throw new Error("Private IP addresses are not allowed.");
    return { address: hostname, family: version };
  }

  const addresses = await lookup(hostname, { all: true, verbatim: true });
  if (addresses.length === 0 || addresses.some(({ address }) => isPrivateAddress(address))) {
    throw new Error("The URL resolves to a private or reserved IP address.");
  }
  return { address: addresses[0].address, family: addresses[0].family };
}

async function validateAutomationTarget(urlValue: string, allowedDomain: string): Promise<{ url: URL; address: ResolvedAddress }> {
  let url: URL;
  try {
    url = new URL(urlValue);
  } catch {
    throw new Error("The URL is invalid.");
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("Only HTTP and HTTPS URLs can be monitored.");
  }
  if (url.username || url.password) throw new Error("URLs containing embedded credentials are not allowed.");
  if (url.port && ((url.protocol === "https:" && url.port !== "443") || (url.protocol === "http:" && url.port !== "80"))) {
    throw new Error("Only standard HTTP and HTTPS ports are allowed.");
  }

  const hostname = normalizeHost(url.hostname);
  if (!hostname || hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local") || hostname.endsWith(".internal")) {
    throw new Error("Private or local hostnames are not allowed.");
  }
  if (hostname !== normalizeHost(allowedDomain)) {
    throw new Error(`URL host ${hostname} is outside the approved domain.`);
  }

  return { url, address: await resolveApprovedPublicAddress(url) };
}

export async function assertSafeAutomationUrl(urlValue: string, allowedDomain: string): Promise<URL> {
  return (await validateAutomationTarget(urlValue, allowedDomain)).url;
}

function fetchPinnedAddress(url: URL, address: ResolvedAddress, timeoutMs: number): Promise<Response> {
  return new Promise((resolve, reject) => {
    const requestFactory = url.protocol === "https:" ? httpsRequest : httpRequest;
    const request = requestFactory(url, {
      method: "GET",
      headers: {
        "User-Agent": "IndexNow-Automation/1.0",
        Accept: "application/xml,text/xml,text/html,*/*;q=0.8",
        "Accept-Encoding": "identity",
      },
      lookup: (_hostname, options, callback) => {
        if (options.all) callback(null, [{ address: address.address, family: address.family }]);
        else callback(null, address.address, address.family);
      },
    });
    let settled = false;
    let receivedBytes = 0;
    const chunks: Buffer[] = [];
    const timer = setTimeout(() => request.destroy(new Error("The URL fetch timed out.")), timeoutMs);

    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    };

    request.on("error", fail);
    request.on("response", (response) => {
      response.on("data", (chunk: Buffer | string) => {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        receivedBytes += buffer.length;
        if (receivedBytes > MAX_AUTOMATION_RESPONSE_BYTES) {
          request.destroy(new Error("The fetched resource exceeded the 50 MB automation limit."));
          return;
        }
        chunks.push(buffer);
      });
      response.on("error", fail);
      response.on("end", () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const status = response.statusCode || 502;
        const headers = new Headers();
        for (const [name, value] of Object.entries(response.headers)) {
          if (value === undefined) continue;
          if (Array.isArray(value)) value.forEach((item) => headers.append(name, item));
          else headers.set(name, value);
        }
        let body: Buffer<ArrayBufferLike> | null = status === 204 || status === 304 ? null : Buffer.concat(chunks);
        const encoding = headers.get("content-encoding")?.toLowerCase().trim();
        if (body && encoding) {
          try {
            if (encoding === "gzip" || encoding === "x-gzip") body = gunzipSync(body, { maxOutputLength: MAX_AUTOMATION_RESPONSE_BYTES });
            else if (encoding === "deflate") body = inflateSync(body, { maxOutputLength: MAX_AUTOMATION_RESPONSE_BYTES });
            else if (encoding === "br") body = brotliDecompressSync(body, { maxOutputLength: MAX_AUTOMATION_RESPONSE_BYTES });
            else throw new Error(`Unsupported content encoding: ${encoding}`);
          } catch (error) {
            reject(error instanceof Error ? error : new Error("Unable to decompress automation response."));
            return;
          }
          headers.delete("content-encoding");
          headers.delete("content-length");
        }
        resolve(new Response(body ? new Uint8Array(body) : null, { status, statusText: response.statusMessage, headers }));
      });
    });

    request.end();
  });
}

export async function fetchAutomationResource(
  initialUrl: string,
  allowedDomain: string,
  timeoutMs = 15000,
): Promise<Response> {
  let current = initialUrl;

  for (let redirectCount = 0; redirectCount <= 5; redirectCount += 1) {
    const { url: safeUrl, address } = await validateAutomationTarget(current, allowedDomain);
    const response = await fetchPinnedAddress(safeUrl, address, timeoutMs);

    if (response.status < 300 || response.status >= 400) return response;
    const location = response.headers.get("location");
    if (!location) return response;
    if (redirectCount === 5) throw new Error("The URL exceeded the maximum redirect count.");
    current = new URL(location, safeUrl).toString();
  }

  throw new Error("Unable to fetch the requested resource safely.");
}
