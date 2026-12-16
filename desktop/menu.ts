import { BrowserWindow, dialog, Menu, type MenuItemConstructorOptions } from "electron";

import type { DataActions, DataStart } from "./data.js";

const WARNINGS: Record<DataStart, { button: string; message: string; detail: string }> = {
  sample: {
    button: "Start again from the sample data",
    message: "Start again from the sample data?",
    detail: "Everything you entered is replaced with the made-up sample data. This can't be undone.",
  },
  empty: {
    button: "Start empty",
    message: "Start empty?",
    detail: "Every record is removed, so you can type in your own. This can't be undone.",
  },
};

/** Warns first, and changes nothing unless the person confirms. Reloads the window to show the result. */
export async function restart(kind: DataStart, actions: DataActions, window?: BrowserWindow): Promise<void> {
  const { button, message, detail } = WARNINGS[kind];
  const options = { type: "warning" as const, message, detail, buttons: [button, "Cancel"], defaultId: 1, cancelId: 1 };
  const { response } = window ? await dialog.showMessageBox(window, options) : await dialog.showMessageBox(options);
  if (response !== 0) return;
  try {
    await actions[kind]();
    window?.webContents.reload();
  } catch (error) {
    dialog.showErrorBox("Couldn't change the data", error instanceof Error ? error.message : String(error));
  }
}

export function buildMenu(actions: DataActions): Menu {
  const focused = () => BrowserWindow.getFocusedWindow() ?? undefined;
  const isMac = process.platform === "darwin";
  const template: MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: "appMenu" as const }] : []),
    {
      label: "File",
      submenu: [
        { label: "Start again from sample data…", click: () => void restart("sample", actions, focused()) },
        { label: "Start empty…", click: () => void restart("empty", actions, focused()) },
        { type: "separator" },
        isMac ? { role: "close" } : { role: "quit" },
      ],
    },
    { role: "editMenu" },
    { role: "viewMenu" },
    { role: "windowMenu" },
  ];
  return Menu.buildFromTemplate(template);
}
