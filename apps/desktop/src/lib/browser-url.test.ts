import { describe, expect, it } from "vitest";
import { displayUrl, isLoopback, normalizeUrl } from "./browser-url.ts";

describe("normalizeUrl", () => {
  it("turns a bare port into localhost", () => {
    expect(normalizeUrl("5173")).toBe("http://localhost:5173/");
    expect(normalizeUrl(":3000/docs")).toBe("http://localhost:3000/docs");
  });

  it("opens local hosts over http", () => {
    expect(normalizeUrl("localhost:8080")).toBe("http://localhost:8080/");
    expect(normalizeUrl("127.0.0.1:4321/a?b=1")).toBe("http://127.0.0.1:4321/a?b=1");
    expect(normalizeUrl("192.168.1.20:8000")).toBe("http://192.168.1.20:8000/");
    expect(normalizeUrl("[::1]:5000")).toBe("http://[::1]:5000/");
    expect(normalizeUrl("app.localhost")).toBe("http://app.localhost/");
  });

  it("goes to localhost for a server that listens everywhere", () => {
    expect(normalizeUrl("0.0.0.0:8000")).toBe("http://localhost:8000/");
    expect(normalizeUrl("http://[::]:8000/a")).toBe("http://localhost:8000/a");
  });

  it("opens web hosts over https", () => {
    expect(normalizeUrl("example.com")).toBe("https://example.com/");
    expect(normalizeUrl("developer.mozilla.org/en-US/")).toBe("https://developer.mozilla.org/en-US/");
  });

  it("keeps an explicit http or https scheme", () => {
    expect(normalizeUrl("  http://example.com/x  ")).toBe("http://example.com/x");
    expect(normalizeUrl("HTTPS://Example.com")).toBe("https://example.com/");
  });

  it("refuses everything else", () => {
    for (const bad of ["", "   ", "javascript:alert(1)", "file:///etc/passwd", "data:text/html,hi", "mailto:a@b.c", "ftp://example.com", "hello world", "react", "http://"]) {
      expect(normalizeUrl(bad), bad).toBeNull();
    }
  });
});

describe("displayUrl", () => {
  it("drops the slash of a bare host only", () => {
    expect(displayUrl("http://localhost:5173/")).toBe("http://localhost:5173");
    expect(displayUrl("https://example.com/a/")).toBe("https://example.com/a/");
    expect(displayUrl("https://example.com/?q=1")).toBe("https://example.com/?q=1");
  });
});

describe("isLoopback", () => {
  it("knows this machine", () => {
    for (const url of ["http://localhost:5173/", "http://127.0.0.1:8080", "http://[::1]:3000/", "http://[::]:8000/", "http://app.localhost/"]) expect(isLoopback(url), url).toBe(true);
    for (const url of ["https://example.com/", "http://192.168.1.20/", "not a url"]) expect(isLoopback(url), url).toBe(false);
  });
});
