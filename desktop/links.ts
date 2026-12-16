import { shell } from "electron";

/** Only web and mail links leave the app, and the system's browser or mail app opens them. */
export function openOutside(url: string): void {
  if (/^(https?|mailto):/i.test(url)) void shell.openExternal(url);
}
