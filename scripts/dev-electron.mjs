// Dev helper: rebuild main/preload, wait for the Vite dev server, launch Electron.
import { spawn, spawnSync } from "node:child_process";
import net from "node:net";

function build() {
  spawnSync("npm", ["run", "build:main"], { stdio: "inherit" });
  spawnSync("npm", ["run", "build:preload"], { stdio: "inherit" });
}

function waitForPort(port, cb, tries = 0) {
  const sock = net.connect(port, "localhost");
  sock.on("connect", () => {
    sock.destroy();
    cb();
  });
  sock.on("error", () => {
    sock.destroy();
    if (tries > 100) return cb();
    setTimeout(() => waitForPort(port, cb, tries + 1), 200);
  });
}

build();
waitForPort(5173, () => {
  const env = { ...process.env, GROK_DEV: "1" };
  const child = spawn("electron", ["."], { stdio: "inherit", env });
  child.on("exit", (code) => process.exit(code ?? 0));
});
