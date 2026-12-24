// "An agent needs you": a terminal rang its bell, an agent sent a
// notification (OSC 9 / OSC 777), or an agent that was busy has gone quiet,
// most likely waiting for an answer or done. While you are looking at that
// terminal nothing happens; otherwise its project tab and its terminal tab get a dot, the Dock
// icon bounces once, and macOS shows a notification. The project in front stays in front: the
// user opens the one with the dot when it suits them.
import { getCurrentWindow, UserAttentionType } from "@tauri-apps/api/window";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { SvelteSet } from "svelte/reactivity";
import { settings } from "./settings.svelte";
import { ipc } from "./ipc";

/** Project roots with a terminal waiting for the user (the project tab's dot). */
export const attention = new SvelteSet<string>();
/** Project roots with an agent asking something, for the phone (KlikVibe Remote; see asksPhone). */
export const phoneAttention = new SvelteSet<string>();

/** Not more than one notification per terminal in this long. */
export const QUIET_BETWEEN = 30_000;
const last = new Map<string, number>();

let permission: Promise<boolean> | null = null;
function allowed(): Promise<boolean> {
  permission ??= isPermissionGranted()
    .then((ok) => ok || requestPermission().then((p) => p === "granted"))
    .catch(() => false);
  return permission;
}

/**
 * A terminal (`key`, unique per shell) in project `root` needs the user.
 * `seen`: the user is looking at it right now, so nothing is shown.
 * True when the user is told here (so the terminal's tab gets its dot too).
 */
export function needsYou(key: string, root: string, title: string, body: string, seen: boolean): boolean {
  if (seen || !settings.notifyAgents) return false;
  const now = Date.now();
  if (now - (last.get(key) ?? 0) < QUIET_BETWEEN) return false;
  last.set(key, now);
  attention.add(root);
  getCurrentWindow()
    .requestUserAttention(UserAttentionType.Informational)
    .catch(() => {});
  allowed().then((ok) => ok && sendNotification({ title, body }));
  return true;
}

/**
 * The phone (KlikVibe Remote; a push with Pro) is told only when an agent asks for a yes, a no or
 * a choice (question.ts), not each time it finishes a reply; even with desktop notifications off.
 * `session`: the terminal's session id, so the phone can open it. Nothing happens while Remote is off.
 */
export function asksPhone(root: string, session: string, title: string, body: string) {
  phoneAttention.add(root);
  // "message" is what the server words as "Needs you"; its "waiting" says "or done".
  ipc.remoteAttention(root, session, title, body, "message").catch(() => {});
}

/** The user looked: the project's dot goes away. */
export function seen(root: string) {
  attention.delete(root);
  phoneAttention.delete(root);
}
