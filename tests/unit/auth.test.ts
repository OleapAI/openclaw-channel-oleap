import { describe, it, expect } from "vitest";
import { buildAuthHeaders, buildWsUrl, buildHttpBaseUrl } from "../../src/auth";
import type { OleapConfig } from "../../src/types";

describe("buildAuthHeaders", () => {
  it("should build Bearer token headers", () => {
    const config = { token: "test-token-123" } as OleapConfig;
    const headers = buildAuthHeaders(config);
    expect(headers.Authorization).toBe("Bearer test-token-123");
    expect(headers["Content-Type"]).toBe("application/json");
  });
});

describe("buildWsUrl", () => {
  it("should build secure WebSocket URL by default", () => {
    const config = {
      host: "oleap.example.com",
      userId: "user-123",
      token: "tok-abc",
    } as OleapConfig;

    const url = buildWsUrl(config);
    expect(url).toBe("wss://oleap.example.com/ws/channel?userId=user-123&token=tok-abc");
  });

  it("should build insecure WebSocket URL when secure=false", () => {
    const config = {
      host: "localhost:8080",
      userId: "user-123",
      token: "tok-abc",
      secure: false,
    } as OleapConfig;

    const url = buildWsUrl(config);
    expect(url).toBe("ws://localhost:8080/ws/channel?userId=user-123&token=tok-abc");
  });

  it("should URL-encode special characters", () => {
    const config = {
      host: "oleap.example.com",
      userId: "user with spaces",
      token: "tok=special&chars",
    } as OleapConfig;

    const url = buildWsUrl(config);
    expect(url).toContain("userId=user%20with%20spaces");
    expect(url).toContain("token=tok%3Dspecial%26chars");
  });
});

describe("buildHttpBaseUrl", () => {
  it("should build HTTPS URL by default", () => {
    const config = { host: "oleap.example.com" } as OleapConfig;
    expect(buildHttpBaseUrl(config)).toBe("https://oleap.example.com");
  });

  it("should build HTTP URL when secure=false", () => {
    const config = { host: "localhost:8080", secure: false } as OleapConfig;
    expect(buildHttpBaseUrl(config)).toBe("http://localhost:8080");
  });
});
