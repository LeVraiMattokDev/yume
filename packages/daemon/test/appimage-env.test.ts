import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { cleanAppImageEnv } from "../src/appimage-env.ts";
import { connect, TOKEN, until } from "./fixtures/daemon.ts";

const app = "/tmp/.mount_Yume.ANewAA";
const replaced = "/tmp/.mount_Yume.AOldBB";

/** What the AppImage launch scripts leave, for an app restarted by its updater. */
const fromAppImage = {
  APPDIR: app,
  APPIMAGE: "/home/me/apps/Yume.AppImage",
  ARGV0: "./Yume.AppImage",
  OWD: "/home/me/apps",
  PYTHONHOME: `${app}/usr/`,
  PYTHONPATH: `${app}/usr/share/pyshared/:${replaced}/usr/share/pyshared/:`,
  PYTHONDONTWRITEBYTECODE: "1",
  PERLLIB: `${app}/usr/share/perl5/:${app}/usr/lib/perl5/:`,
  LD_LIBRARY_PATH: `${app}/usr/lib/:${app}/usr/lib64/:${replaced}/usr/lib/:`,
  GTK_PATH: `${app}//usr/lib/gtk-3.0`,
  GTK_THEME: "Adwaita:light",
};

it("removes what the AppImage added and keeps what the user had", () => {
  const user = { HOME: "/home/me", LANG: "fr_CH.UTF-8", DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus", EMPTY: "" };
  const env: NodeJS.ProcessEnv = {
    ...user,
    ...fromAppImage,
    PATH: `${app}/usr/bin/:${app}/sbin/:${replaced}/usr/bin/:/home/me/.local/bin:/usr/bin`,
    XDG_DATA_DIRS: `${app}/usr/share/:/usr/share:`,
    LD_LIBRARY_PATH: `${fromAppImage.LD_LIBRARY_PATH}/opt/cuda/lib`,
  };
  cleanAppImageEnv(env, "linux");
  expect(env).toEqual({ ...user, PATH: "/home/me/.local/bin:/usr/bin", XDG_DATA_DIRS: "/usr/share", LD_LIBRARY_PATH: "/opt/cuda/lib" });
});

it("recognizes an extracted AppImage by APPDIR, not a folder next to it", () => {
  const env: NodeJS.ProcessEnv = { APPDIR: "/opt/yume", PATH: "/opt/yume/usr/bin:/opt/yume-tools/bin:/usr/bin" };
  cleanAppImageEnv(env, "linux");
  expect(env).toEqual({ PATH: "/opt/yume-tools/bin:/usr/bin" });
});

it("keeps user values that contain ':' or a folder named like a mount", () => {
  const user = {
    DOCKER_HOST: "unix:///home/me/.mount_docker/docker.sock",
    API_URL: "https://example.org/.mount_cache/v1",
    HTTPS_PROXY: "http://[::1]:8080",
    NO_PROXY: "::1,localhost",
    PYTHONHOME: "/opt/python",
  };
  const env: NodeJS.ProcessEnv = { APPDIR: app, ...user, PATH: `/opt/.mount_tools/bin:${app}/usr/bin:/usr/bin` };
  cleanAppImageEnv(env, "linux");
  expect(env).toEqual({ ...user, PATH: "/opt/.mount_tools/bin:/usr/bin" });
});

it("changes nothing outside an AppImage, on another system, or with an unusable APPDIR", () => {
  const own = { PYTHONHOME: "/opt/python", PYTHONPATH: "/src:", LD_LIBRARY_PATH: "/opt/lib:", GTK_THEME: "Nord", PATH: "/usr/bin" };
  for (const [extra, platform] of [
    [{}, "linux"],
    [{ APPDIR: "C:\\Yume", Path: "C:\\Yume\\bin;C:\\Windows" }, "win32"],
    [{ APPDIR: "/Applications/Yume" }, "darwin"],
    [{ APPDIR: "/" }, "linux"],
    [{ APPDIR: "relative" }, "linux"],
  ] as const) {
    const env: NodeJS.ProcessEnv = { ...own, ...extra };
    cleanAppImageEnv(env, platform);
    expect(env).toEqual({ ...own, ...extra });
  }
});

it.skipIf(process.platform !== "linux")("starts agents without the environment of the AppImage", async () => {
  const dir = mkdtempSync(join(tmpdir(), "yume-appimage-"));
  const seen = join(dir, "seen");
  // Stands in for Claude Code: writes down the environment it was given.
  writeFileSync(join(dir, "claude"), `#!/bin/sh\nenv > "${seen}.tmp" && mv "${seen}.tmp" "${seen}"\necho "2.1.0 (Claude Code)"\n`, { mode: 0o755 });
  // Picks a free port, starts the daemon on it, and tries again if another process took the port meanwhile.
  let port = 0;
  let daemon!: ReturnType<typeof spawn>;
  for (let attempt = 1; ; attempt++) {
    const free = createServer().listen(0, "127.0.0.1");
    await once(free, "listening");
    port = (free.address() as AddressInfo).port;
    free.close();
    await once(free, "close");
    daemon = spawn(process.execPath, ["--import", "tsx", "src/main.ts", "--port", String(port), "--data-dir", dir], {
      stdio: "ignore",
      env: { ...process.env, ...fromAppImage, HOME: dir, YUME_TOKEN: TOKEN, YUME_NO_PRICE_FEED: "1", PATH: `${app}/usr/bin/:${dir}:${process.env.PATH}` },
    });
    const exited = once(daemon, "exit").then(() => "exited");
    const ready = until("the daemon", () => existsSync(join(dir, "daemon.json"))).then(() => "ready");
    const outcome = await Promise.race([exited, ready]).catch(() => "failed");
    if (outcome === "ready") break;
    if (attempt >= 5) throw new Error("the daemon did not start");
  }
  try {
    await until("the daemon", () => existsSync(join(dir, "daemon.json")));
    const client = await connect(port);
    void client.call("providers.list", { refresh: true }).catch(() => {});
    await until("the agent", () => existsSync(seen));
    client.ws.close();
    const env = readFileSync(seen, "utf8");
    expect(env).not.toContain(app);
    expect(env).not.toContain(replaced);
    expect(env).not.toMatch(/^(APPDIR|APPIMAGE|PYTHONHOME|PYTHONPATH|PERLLIB|LD_LIBRARY_PATH)=/m);
    expect(env).toContain(`${dir}:`);
  } finally {
    const gone = once(daemon, "exit");
    daemon.kill();
    await gone;
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}, 30_000);
