import { app, BrowserWindow, shell } from "electron";
import { homedir } from "node:os";
import { join } from "node:path";
import { setupBackend } from "./backend.js";

// Bundled to CommonJS by esbuild, so __dirname is the native CJS global
// (resolves to dist/electron/ at runtime).
declare const __dirname: string;
const DEV = process.env.GROK_DEV === "1";

function createWindow() {
  const win = new BrowserWindow({
    width: 1520,
    height: 940,
    minWidth: 1200,
    minHeight: 700,
    backgroundColor: "#050505",
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 16, y: 18 },
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // Open external links in the system browser, not the app window.
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: "deny" };
  });

  setupBackend(win, app.isPackaged ? homedir() : process.cwd());

  if (DEV) {
    void win.loadURL("http://localhost:5173");
    win.webContents.openDevTools({ mode: "detach" });
  } else {
    void win.loadFile(join(__dirname, "../renderer/index.html"));
  }
}

app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
