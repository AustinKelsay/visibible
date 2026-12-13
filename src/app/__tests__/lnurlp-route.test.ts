import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/.well-known/lnurlp/[username]/route";

function callRoute(url: string, username: string) {
  return GET(new Request(url), { params: Promise.resolve({ username }) });
}

describe("GET /.well-known/lnurlp/[username]", () => {
  beforeEach(() => {
    vi.stubEnv("LNURL_PAY_URL", "https://payments.example.test/lnurlp/pay");
    vi.stubEnv("LNURLP_FALLBACK_URL", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it.each(["", "http://insecure.test", "invalid"])("makes no request without a configured HTTPS payment origin (%s)", async origin => {
    vi.stubEnv("LNURL_PAY_URL", origin);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect((await callRoute("https://example.test/.well-known/lnurlp/pay", "pay")).status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("forwards the username and query string and returns the upstream JSON uncached", async () => {
    const body = JSON.stringify({ tag: "payRequest", callback: "https://visibible.com/lnurlp/pay" });
    const fetchMock = vi.fn().mockResolvedValue(new Response(body, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await callRoute("https://visibible.com/.well-known/lnurlp/pay?nostr=1", "pay");

    expect(fetchMock.mock.calls[0][0]).toBe(
      "https://payments.example.test/.well-known/lnurlp/pay?nostr=1"
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(await response.text()).toBe(body);
  });

  it("propagates upstream error statuses and bodies", async () => {
    const body = JSON.stringify({ status: "ERROR", reason: "unknown user" });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(body, { status: 404 })));

    const response = await callRoute("https://visibible.com/.well-known/lnurlp/nobody", "nobody");

    expect(response.status).toBe(404);
    expect(await response.text()).toBe(body);
  });

  it("encodes the username so it cannot change the upstream path", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await callRoute("https://visibible.com/.well-known/lnurlp/x", "../admin");

    expect(fetchMock.mock.calls[0][0]).toBe(
      "https://payments.example.test/.well-known/lnurlp/..%2Fadmin"
    );
  });

  it("returns an LNURL error with 502 when the upstream is unreachable or returns a bodyless status", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce(new Response(null, { status: 204 })));

    const unreachable = await callRoute("https://visibible.com/.well-known/lnurlp/pay", "pay");
    expect(unreachable.status).toBe(502);
    expect(unreachable.headers.get("cache-control")).toBe("no-store");
    expect(unreachable.headers.get("access-control-allow-origin")).toBe("*");
    expect(await unreachable.json()).toEqual({ status: "ERROR", reason: "Lightning service unavailable" });

    const bodyless = await callRoute("https://visibible.com/.well-known/lnurlp/pay", "pay");
    expect(bodyless.status).toBe(502);
    expect(await bodyless.json()).toEqual({ status: "ERROR", reason: "Lightning service unavailable" });
  });

  describe("LNURLP_FALLBACK_URL", () => {
    const FALLBACK = "https://strike.me/.well-known/lnurlp/owner";
    const FALLBACK_BODY = JSON.stringify({
      tag: "payRequest",
      callback: "https://api.strike.me/v1/lnurlp/callback/owner",
      allowsNostr: true,
    });

    beforeEach(() => {
      vi.stubEnv("LNURLP_FALLBACK_URL", ` ${FALLBACK} \n`);
    });

    it("falls back for pay when tower is unreachable, using the shorter 3s primary timeout", async () => {
      const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
      const fetchMock = vi.fn()
        .mockRejectedValueOnce(new TypeError("fetch failed"))
        .mockResolvedValueOnce(new Response(FALLBACK_BODY, { status: 200 }));
      vi.stubGlobal("fetch", fetchMock);

      try {
        const response = await callRoute("https://visibible.com/.well-known/lnurlp/pay?nostr=1&tag=a&tag=b", "pay");

        expect(response.status).toBe(200);
        expect(response.headers.get("cache-control")).toBe("no-store");
        expect(response.headers.get("access-control-allow-origin")).toBe("*");
        expect(await response.text()).toBe(FALLBACK_BODY);
        expect(fetchMock.mock.calls[1][0]).toBe(`${FALLBACK}?nostr=1&tag=a&tag=b`);
        expect(timeoutSpy.mock.calls.map(([ms]) => ms)).toEqual([3_000, 5_000]);
      } finally {
        timeoutSpy.mockRestore();
      }
    });

    it("falls back for pay when tower returns 5xx", async () => {
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(new Response("<html>502</html>", { status: 502 }))
        .mockResolvedValueOnce(new Response(FALLBACK_BODY, { status: 200 }));
      vi.stubGlobal("fetch", fetchMock);

      const response = await callRoute("https://visibible.com/.well-known/lnurlp/PAY", "PAY");

      expect(response.status).toBe(200);
      expect(await response.text()).toBe(FALLBACK_BODY);
    });

    it("does not call the fallback while tower returns 200 or 4xx", async () => {
      const towerBody = JSON.stringify({ tag: "payRequest", callback: "https://visibible.com/lnurlp/pay" });
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(new Response(towerBody, { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ status: "ERROR", reason: "bad request" }), { status: 400 }));
      vi.stubGlobal("fetch", fetchMock);

      const ok = await callRoute("https://visibible.com/.well-known/lnurlp/pay", "pay");
      expect(ok.status).toBe(200);
      expect(await ok.text()).toBe(towerBody);

      const clientErr = await callRoute("https://visibible.com/.well-known/lnurlp/pay", "pay");
      expect(clientErr.status).toBe(400);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("never falls back for usernames other than pay", async () => {
      const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
      const fetchMock = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
      vi.stubGlobal("fetch", fetchMock);

      try {
        const response = await callRoute("https://visibible.com/.well-known/lnurlp/nobody", "nobody");

        expect(response.status).toBe(502);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(timeoutSpy).toHaveBeenCalledWith(10_000);
      } finally {
        timeoutSpy.mockRestore();
      }
    });

    it("returns 502 (or tower's 5xx) when the fallback also fails or returns non-2xx", async () => {
      const fetchMock = vi.fn()
        .mockRejectedValueOnce(new TypeError("fetch failed"))
        .mockResolvedValueOnce(new Response("Not Found", { status: 404 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ status: "ERROR", reason: "down" }), { status: 503 }))
        .mockRejectedValueOnce(new TypeError("fallback failed"));
      vi.stubGlobal("fetch", fetchMock);

      const fromUnreachable = await callRoute("https://visibible.com/.well-known/lnurlp/pay", "pay");
      expect(fromUnreachable.status).toBe(502);
      expect(await fromUnreachable.json()).toEqual({ status: "ERROR", reason: "Lightning service unavailable" });

      const from503 = await callRoute("https://visibible.com/.well-known/lnurlp/pay", "pay");
      expect(from503.status).toBe(503);
      expect(await from503.json()).toEqual({ status: "ERROR", reason: "down" });
    });

    it("ignores non-https or malformed LNURLP_FALLBACK_URL values", async () => {
      for (const bad of ["http://strike.me/.well-known/lnurlp/owner", "not-a-url"]) {
        vi.stubEnv("LNURLP_FALLBACK_URL", bad);
        const fetchMock = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
        vi.stubGlobal("fetch", fetchMock);

        const response = await callRoute("https://visibible.com/.well-known/lnurlp/pay", "pay");
        expect(response.status).toBe(502);
        expect(fetchMock).toHaveBeenCalledTimes(1);
      }
    });
  });
});
