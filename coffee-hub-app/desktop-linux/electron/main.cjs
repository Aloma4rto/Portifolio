const { app, BrowserWindow, Menu, shell } = require("electron");
const path = require("path");

function createWindow() {
  const win = new BrowserWindow({
    width: 1120,
    height: 760,
    minWidth: 380,
    minHeight: 560,
    title: "Coffee Hub",
    icon: path.join(__dirname, "..", "..", "resources", "icon.png"),
    autoHideMenuBar: true,
    backgroundColor: "#140d08", // mesmo fundo do tema escuro padrão: sem flash branco
    webPreferences: { contextIsolation: true, nodeIntegration: false }
  });
  Menu.setApplicationMenu(null);
  win.loadFile(path.join(__dirname, "..", "..", "frontend", "index.html"));
  // Links externos (se um dia existirem) abrem no navegador padrão, não dentro do app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });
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
