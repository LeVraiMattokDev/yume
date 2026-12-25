import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterEach, describe, expect, it } from "vitest";
import { lastWords, siteFailure } from "../src/mcp/failure.ts";

describe("last words of an MCP server", () => {
  it("are the error of Node, without its trace", () => {
    const said = `node:internal/modules/cjs/loader:1228
  throw err;
  ^

Error: Cannot find module 'C:\\tools\\server.js'
    at Module._resolveFilename (node:internal/modules/cjs/loader:1225:15)
    at node:internal/main/run_main_module:28:49 {
  code: 'MODULE_NOT_FOUND',
  requireStack: []
}

Node.js v26.15.1
`;
    expect(lastWords(said)).toBe("Error: Cannot find module 'C:\\tools\\server.js'");
  });

  it("are what npm did not find, not where its log is", () => {
    const said = `npm warn deprecated old@1.0.0: no longer kept
npm error code E404
npm error 404 Not Found - GET https://registry.npmjs.org/@me%2fnothing - Not found
npm error 404
npm error 404  '@me/nothing@*' is not in this registry.
npm error 404
npm error 404 Note that you can also install from a
npm error 404 tarball, folder, http url, or git folder.
npm error A complete log of this run can be found in: C:\\npm\\_logs\\debug-0.log
`;
    expect(lastWords(said)).toBe(`npm error code E404
npm error 404 Not Found - GET https://registry.npmjs.org/@me%2fnothing - Not found
npm error 404  '@me/nothing@*' is not in this registry.`);
  });

  it("are the last error, not one it got over", () => {
    expect(lastWords("error: no answer, trying again\nconnected\nTraceback (most recent call last):\n  import foo\nModuleNotFoundError: No module named 'foo'\r\n")).toBe("ModuleNotFoundError: No module named 'foo'");
  });

  it("are its last lines when it names no error", () => {
    expect(lastWords("one\ntwo\n\nUsage: server <folder>\n  --port\n")).toBe("two\nUsage: server <folder>\n  --port");
    expect(lastWords("\n")).toBe("");
  });
});

describe("a site that does not connect", () => {
  let site: Server | undefined;
  afterEach(() => site?.close());
  const listen = async (answer: RequestListener) => {
    site = createServer(answer).listen(0, "127.0.0.1");
    await new Promise((r) => site!.once("listening", r));
    return `127.0.0.1:${(site.address() as AddressInfo).port}`;
  };
  const failure = async (url: string) => {
    const client = new Client({ name: "test", version: "0" });
    const err = await client.connect(new StreamableHTTPClientTransport(new URL(url))).then(() => "connected", (e: unknown) => e);
    return siteFailure(err, url);
  };

  it("tells its status and what it says about it", async () => {
    const host = await listen((_req, res) => res.writeHead(401).end('{"error":"token expired"}'));
    expect(await failure(`http://${host}/mcp`)).toBe('HTTP 401 Unauthorized\n{"error":"token expired"}');
  });

  it("does not repeat a status, nor show the code of a page", async () => {
    let body = "Not Found";
    const host = await listen((_req, res) => res.writeHead(404).end(body));
    expect(await failure(`http://${host}/mcp`)).toBe("HTTP 404 Not Found");
    body = "<!doctype html><title>Oops</title>";
    expect(await failure(`http://${host}/mcp`)).toBe("HTTP 404 Not Found");
  });

  it("tells an address where nothing answers from a wrong one", async () => {
    const host = await listen((_req, res) => res.end());
    expect(await failure(`https://${host}/mcp`)).toBe(`No HTTPS at ${host}`);
    await new Promise((r) => site!.close(r));
    expect(await failure(`http://${host}/mcp`)).toBe(`Nothing answers at ${host}`);
    expect(siteFailure(new TypeError("fetch failed", { cause: Object.assign(new Error(), { code: "ENOTFOUND" }) }), "https://nothing.invalid/mcp")).toBe("Unknown address: nothing.invalid");
  });
});
