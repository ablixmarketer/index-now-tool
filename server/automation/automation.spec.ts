import { describe, expect, it, vi } from "vitest";
import { normalizeAutomationUrl } from "./scanner";
import { assertSafeAutomationUrl } from "./url-safety";
import { classifyProviderStatus, isRetryableProviderStatus } from "./job-processor";
import { hashPassword, hashSessionToken, verifyPassword } from "../auth/security";

describe("automation URL normalization", () => {
  it("normalizes www, fragments, trailing slash, and query ordering without lowercasing paths", () => {
    const result = normalizeAutomationUrl(new URL("https://www.example.com/CaseSensitive/?z=2&a=1#section"));
    expect(result).toBe("https://example.com/CaseSensitive?a=1&z=2");
  });

  it("rejects local and out-of-domain automation targets", async () => {
    await expect(assertSafeAutomationUrl("http://localhost/sitemap.xml", "example.com")).rejects.toThrow("Private or local hostnames");
    await expect(assertSafeAutomationUrl("https://outside.example/sitemap.xml", "example.com")).rejects.toThrow("outside the approved domain");
    await expect(assertSafeAutomationUrl("https://www.example.com:8443/sitemap.xml", "example.com")).rejects.toThrow("standard HTTP and HTTPS ports");
  });
});

describe("automation provider response classification", () => {
  it("distinguishes processed, accepted, skipped, and failed provider outcomes", () => {
    expect(classifyProviderStatus(200)).toBe("success");
    expect(classifyProviderStatus(202)).toBe("accepted");
    expect(classifyProviderStatus(204)).toBe("success");
    expect(classifyProviderStatus(304)).toBe("skipped");
    expect(classifyProviderStatus(422)).toBe("failed");
  });

  it("retries temporary responses but not permanent client errors", () => {
    expect(isRetryableProviderStatus(0)).toBe(true);
    expect(isRetryableProviderStatus(429)).toBe(true);
    expect(isRetryableProviderStatus(503)).toBe(true);
    expect(isRetryableProviderStatus(400)).toBe(false);
    expect(isRetryableProviderStatus(422)).toBe(false);
  });
});

describe("admin credential primitives", () => {
  it("hashes and verifies passwords without storing the original text", async () => {
    const password = "correct horse battery staple 42";
    const hash = await hashPassword(password);
    expect(hash).not.toContain(password);
    expect(await verifyPassword(password, hash)).toBe(true);
    expect(await verifyPassword("incorrect password", hash)).toBe(false);
  });

  it("hashes session tokens with the server secret", () => {
    vi.stubEnv("ADMIN_SESSION_SECRET", "test-only-session-secret-which-is-long-enough-123456");
    const tokenHash = hashSessionToken("opaque-session-token");
    expect(tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(tokenHash).not.toContain("opaque-session-token");
    vi.unstubAllEnvs();
  });
});
