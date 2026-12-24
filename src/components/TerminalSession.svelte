<script lang="ts">
  // One shell in the project folder. The user drives everything typed into it.
  import { onDestroy, onMount } from "svelte";
  import { Terminal, type ILink } from "@xterm/xterm";
  import { FitAddon } from "@xterm/addon-fit";
  import { SerializeAddon } from "@xterm/addon-serialize";
  import { SearchAddon, type ISearchOptions } from "@xterm/addon-search";
  import "@xterm/xterm/css/xterm.css";
  import { errorText, ipc } from "../lib/ipc";
  import { openUrl } from "@tauri-apps/plugin-opener";
  import { useProject } from "../lib/project.svelte";
  import { findLinks, projectPath, type TermLink } from "../lib/termLinks";
  import { asksPhone, needsYou, QUIET_BETWEEN } from "../lib/attention.svelte";
  import { questionOn } from "../lib/question";
  import { agentById, agentIn, isIdleShell, terminalName, titleState } from "../lib/agents";
  import { devServerUrl } from "../lib/scripts";
  import { join, relative, shellQuote } from "../lib/paths";
  import { DROP_ATTR, PATHS_EVENT } from "../lib/fileDrop";
  import { isMac, isWindows, toast } from "../lib/ui.svelte";
  import { t } from "../lib/i18n/index.svelte";
  import { settings } from "../lib/settings.svelte";
  import { findColors, terminalTheme } from "../lib/theme.svelte";
  import Icon from "./Icon.svelte";

  let {
    cwd,
    visible,
    focused = true,
    onexit,
    onname,
    onurl,
    onwaiting,
    run,
    prefill,
    history,
  }: {
    cwd: string;
    visible: boolean;
    /** The one that takes the keyboard when shown (of two side by side, the one last chosen). */
    focused?: boolean;
    onexit: (code: number | null) => void;
    onname: (name: string | null) => void;
    /** A dev server's address showed up in the output. */
    onurl: (url: string) => void;
    /** It needs the user (an agent waits, the bell, an agent's own notification) and they were told. */
    onwaiting?: () => void;
    /** A command to run once the shell has started (a script from the Scripts menu). */
    run?: string;
    /** Typed at the prompt once the shell has started, without Enter. */
    prefill?: string;
    /** Output from before KlikVibe was last closed, shown dimmed above the new shell. */
    history?: string;
  } = $props();

  // Output is scanned for a dev server's address; the tail of the last chunk joins the next, as an address can be split.
  const scan = new TextDecoder();
  let scanTail = "";
  let lastUrl = "";
  async function scanForUrl(bytes: Uint8Array) {
    const text = scanTail + scan.decode(bytes, { stream: true });
    scanTail = text.slice(-120);
    const url = devServerUrl(text);
    if (url && url !== lastUrl) {
      lastUrl = url;
      // An agent prints local addresses that aren't a dev server to preview (its plugins' own
      // servers, such as claude-mem's at localhost:37777, or one it mentions), so not from an agent.
      if (agentIn(session ? await ipc.terminalForeground(session).catch(() => null) : null)) return;
      onurl(url);
    }
  }
  const project = useProject();

  // ---- an agent waiting for the user ----

  /** Output after this much silence starts a new burst of work. */
  const QUIET = 6000;
  /** A burst shorter than this (a command's output, typing) isn't an agent at work. */
  const BUSY = 3000;
  const CLAUDE = agentById("claude").label;
  const key = `${project.root}#${Math.random().toString(36).slice(2)}`;
  let lastInput = 0;
  let lastOutput = 0;
  let burstStart = 0;
  let burstNotified = true;
  let burstNamed = true;
  /**
   * Claude Code says in its title whether it works (titleState): then that, not the output, tells
   * when it is done. Its screen keeps drawing while it waits (a status line with a clock redraws
   * every second), and a pause in that output (the Mac idle, the window in the background) looked
   * like a new burst of work ending, so it was announced again and again.
   */
  let titled = false;
  let titleBusy = false;

  /** Names the terminal after what runs in front of it (the shell itself gives no name). */
  async function refreshName() {
    if (!session) return;
    onname(terminalName(await ipc.terminalForeground(session).catch(() => null)));
  }

  function noteOutput() {
    const now = Date.now();
    // The echo of what the user types isn't the agent working.
    if (now - lastInput < 1000) return;
    if (now - lastOutput > QUIET) {
      burstStart = now;
      burstNotified = false;
      burstNamed = false;
    }
    lastOutput = now;
  }

  const lookedAt = () => visible && document.hasFocus();
  const agentHere = async () => agentIn(session ? await ipc.terminalForeground(session).catch(() => null) : null);

  async function tell(agent: string | null, message: string) {
    const name = agent ?? (await agentHere()) ?? t("terminal.title");
    if (needsYou(key, project.root, `${name} · ${project.current.name}`, message, lookedAt())) onwaiting?.();
  }

  /** The question on the screen at the last look, and the one the phone was told about (or the user saw here). */
  let asked: string | null = null;
  let toldAsked: string | null = null;
  let phoneTold = 0;

  /**
   * Tells the phone about a new question that takes a yes, a no or a choice. It has to be there
   * two looks in a row: not half drawn, nor answered at once.
   */
  async function lookForQuestion(xterm: Terminal) {
    const b = xterm.buffer.active;
    const rows = Array.from({ length: xterm.rows }, (_, i) => b.getLine(b.baseY + i)?.translateToString(true) ?? "");
    const question = questionOn(rows);
    const steady = question === asked;
    asked = question;
    if (!question) toldAsked = null;
    if (!question || !steady || question === toldAsked || !session) return;
    if (lookedAt()) {
      toldAsked = question;
      return;
    }
    // Too soon after the last one: told later, if it is still there.
    if (Date.now() - phoneTold < QUIET_BETWEEN) return;
    toldAsked = question;
    const agent = await agentHere();
    if (!agent || !session) return;
    phoneTold = Date.now();
    asksPhone(project.root, session, `${agent} · ${project.current.name}`, t("notify.asks"));
  }

  /**
   * The bell, agents' own notifications (OSC 9 and 777), Claude Code's title going from working to
   * done, and another agent going quiet after working.
   */
  function watchForAgent(xterm: Terminal) {
    const bell = xterm.onBell(() => tell(null, t("notify.bell")));
    const title = xterm.onTitleChange((text) => {
      const state = titleState(text);
      titled ||= state !== null;
      if (state === null) return;
      if (titleBusy && state === "idle") tell(null, t("notify.waiting"));
      titleBusy = state === "busy";
    });
    // OSC 9 "message" (iTerm2); "9;4;…" is a progress report, not a message.
    const osc9 = xterm.parser.registerOscHandler(9, (data) => {
      if (/^\d+;/.test(data)) return false;
      tell(null, data);
      return true;
    });
    // OSC 777 "notify;title;body".
    const osc777 = xterm.parser.registerOscHandler(777, (data) => {
      const [cmd, title, ...body] = data.split(";");
      if (cmd !== "notify") return false;
      tell(null, body.join(";") || title || t("notify.bell"));
      return true;
    });
    const timer = setInterval(async () => {
      lookForQuestion(xterm);
      const now = Date.now();
      if (!session || now - lastOutput < QUIET) return;
      // Whatever ran may have ended (or started) since: the name follows.
      if (!burstNamed) {
        burstNamed = true;
        refreshName();
      }
      if (burstNotified || lastOutput - burstStart < BUSY) return;
      burstNotified = true;
      const agent = agentIn(await ipc.terminalForeground(session).catch(() => null));
      // Claude Code with its title is told about above, when the title says it is done.
      if (agent && !(titled && agent === CLAUDE)) tell(agent, t("notify.waiting"));
    }, 2000);
    return () => {
      bell.dispose();
      title.dispose();
      osc9.dispose();
      osc777.dispose();
      clearInterval(timer);
    };
  }

  /**
   * Web addresses, and files and folders named in the output (only the ones
   * that exist), as links that open with ⌘-click (Ctrl+click): a project file in
   * the editor (at its line), a project folder in the file tree; from outside the
   * project, an image, video or PDF in its default app, anything else in Finder.
   * A line that wraps is read as one, so a long path still links.
   */
  /** Rows above a plain file name searched for the folder it is in. */
  const NEARBY_ROWS = 30;

  function links(xterm: Terminal) {
    const hint = t("term.openHint", { keys: isMac ? "⌘-click" : "Ctrl+click" });
    type Kind = "url" | "file" | "dir" | "outside";
    const open = (l: TermLink, kind: Kind, abs: string) => {
      if (kind === "url") openUrl(l.target).catch((e) => toast(errorText(e), "error"));
      else if (kind === "outside") ipc.openOutside(abs).catch((e) => toast(errorText(e), "error"));
      else if (kind === "dir") project.revealInTree(abs, true);
      else project.openFile(abs).then(() => l.line && project.revealLines(`file:${abs}`, l.line, l.line));
    };
    const absolute = (p: string) => p.startsWith("/") || p.startsWith("~/") || /^[A-Za-z]:[\\/]/.test(p);
    return xterm.registerLinkProvider({
      provideLinks(y, callback) {
        const b = xterm.buffer.active;
        /** The whole logical line around row `row` (0-based): a row that wraps continues the one above. */
        const lineAt = (row: number) => {
          let first = row;
          while (first > 0 && b.getLine(first)?.isWrapped) first--;
          let last = row;
          while (b.getLine(last + 1)?.isWrapped) last++;
          const starts: number[] = [];
          let text = "";
          for (let r = first; r <= last; r++) {
            starts.push(text.length);
            text += b.getLine(r)?.translateToString(r === last) ?? "";
          }
          return { first, last, starts, text };
        };
        const { first, last, starts, text } = lineAt(y - 1);
        /** Buffer position (1-based) of the character at index `i` of `text`. */
        const at = (i: number) => {
          let row = starts.length - 1;
          while (row > 0 && starts[row] > i) row--;
          return { x: i - starts[row] + 1, y: first + row + 1 };
        };
        const link = (l: TermLink, kind: Kind, abs = ""): ILink => ({
          range: { start: at(l.start), end: at(l.end - 1) },
          text: text.slice(l.start, l.end),
          decorations: { underline: true, pointerCursor: true },
          hover: () => (host.title = hint),
          leave: () => (host.title = ""),
          activate: (e) => {
            if (isMac ? e.metaKey : e.ctrlKey) open(l, kind, abs);
          },
        });
        // Only the links on row y (the others come when their rows are asked for).
        const onRow = (l: TermLink) => at(l.start).y <= y && at(l.end - 1).y >= y;
        const ready: ILink[] = [];
        const unsure: { l: TermLink; abs: string }[] = [];
        const outside: TermLink[] = [];
        for (const l of findLinks(text).filter(onRow)) {
          if (l.kind === "url") {
            ready.push(link(l, "url"));
            continue;
          }
          const rel = projectPath(l.target, project.root);
          if (!rel) {
            if (!l.loose && absolute(l.target)) outside.push(l);
            continue;
          }
          if (project.hasFile(rel)) {
            ready.push(link(l, "file", join(project.root, rel)));
            continue;
          }
          // "templates/header.html" printed from somewhere deeper: the one project file ending so.
          const deeper = l.loose ? [] : (project.allFiles?.filter((f) => f.endsWith(`/${rel}`)) ?? []);
          if (deeper.length === 1) ready.push(link(l, "file", join(project.root, deeper[0])));
          // Folders, and what .gitignore leaves out of the file list: asked of the disk.
          else unsure.push({ l, abs: join(project.root, rel) });
        }
        const done = () => callback(ready.length ? ready.sort((a, b) => a.range.start.y - b.range.start.y || a.range.start.x - b.range.start.x) : undefined);
        if (!unsure.length && !outside.length) return done();
        /** Absolute folders printed on this line or the rows above, newest first. */
        const nearbyFolders = () => {
          const found: string[] = [];
          for (let r = last; r >= Math.max(0, first - NEARBY_ROWS) && found.length < 5; ) {
            const line = r === last ? { first, text } : lineAt(r);
            r = line.first - 1;
            for (const l of findLinks(line.text).reverse()) {
              if (l.kind !== "path" || l.loose || !absolute(l.target)) continue;
              // A file's folder counts too: "/x/card/ios-card.png" then "sheet.png".
              const folder = /\.[A-Za-z0-9]+$/.test(l.target) ? l.target.replace(/\/[^/]*$/, "") : l.target;
              if (folder && !found.includes(folder)) found.push(folder);
            }
          }
          return found;
        };
        Promise.all([
          unsure.length
            ? ipc.pathKinds(unsure.map((u) => u.abs)).then((kinds) =>
                unsure.filter((u, i) => {
                  if (kinds[i]) ready.push(link(u.l, kinds[i]!, u.abs));
                  return !kinds[i];
                }),
              )
            : [],
          outside.length
            ? ipc.outsideKinds(outside.map((l) => l.target)).then((kinds) => outside.forEach((l, i) => kinds[i] && ready.push(link(l, "outside", l.target))))
            : null,
        ])
          // A plain file name not in the project ("sheet-ios-feed.png"): in a folder printed just above?
          .then(async ([missing]) => {
            const names = missing.filter((u) => !u.l.loose && !u.l.target.includes("/"));
            const folders = names.length ? nearbyFolders() : [];
            if (!folders.length) return;
            const tries = names.flatMap((u) => folders.map((f) => ({ l: u.l, path: `${f}/${u.l.target}` })));
            const kinds = await ipc.outsideKinds(tries.map((x) => x.path));
            const linked = new Set<TermLink>();
            tries.forEach((x, i) => {
              if (kinds[i] && kinds[i] !== "dir" && !linked.has(x.l)) {
                linked.add(x.l);
                ready.push(link(x.l, "outside", x.path));
              }
            });
          })
          .catch(() => {})
          .finally(done);
      },
    });
  }

  const decode = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

  let host: HTMLDivElement;
  let term: Terminal | null = null;
  let fit: FitAddon | null = null;
  let session: string | null = null;
  let serializer: SerializeAddon | null = null;
  let search: SearchAddon | null = null;
  /** Bytes of shell output written so far: the same count remote/hub.rs keeps for this terminal. */
  let received = 0;
  let exited = $state(false);
  let cleanup: (() => void) | null = null;

  const FONT = '"IBM Plex Mono", "SF Mono", Menlo, Consolas, monospace';

  onMount(() => {
    const xterm = new Terminal({
      fontFamily: FONT,
      fontSize: settings.terminalFontSize,
      cursorBlink: true,
      allowProposedApi: true,
      scrollback: 5000,
      theme: terminalTheme(),
    });
    const fitAddon = new FitAddon();
    xterm.loadAddon(fitAddon);
    serializer = new SerializeAddon();
    xterm.loadAddon(serializer);
    search = new SearchAddon();
    xterm.loadAddon(search);
    const results = search.onDidChangeResults((r) => (found = r.resultCount ? { index: r.resultIndex, count: r.resultCount } : { index: -1, count: 0 }));
    xterm.open(host);
    // Let the app shortcuts (Ctrl+`, Ctrl+Tab, Mod+1..9) through instead of sending them to the shell.
    xterm.attachCustomKeyEventHandler((e) => {
      const key = e.key.toLowerCase();
      // Find in the output: ⌘F, or Ctrl+Shift+F as in Windows Terminal (Ctrl+F is the shell's).
      if (key === "f" && !e.altKey && (isMac ? e.metaKey && !e.shiftKey : e.ctrlKey && e.shiftKey)) {
        if (e.type === "keydown") {
          e.preventDefault();
          // Not also the app's Mod+Shift+F (search the project).
          e.stopPropagation();
          openFind();
        }
        return false;
      }
      // Text size (App.svelte): not ^_ or ^0 for the shell.
      if ((isMac ? e.metaKey : e.ctrlKey) && !e.altKey && (key === "=" || key === "+" || key === "-" || key === "0")) return false;
      // The command palette and "reopen closed tab" (App.svelte), not ^P and ^T for the shell.
      if ((isMac ? e.metaKey : e.ctrlKey) && e.shiftKey && !e.altKey && (key === "p" || key === "t")) return false;
      // ⌘C on macOS: copy the selection here. Left to the Edit menu, its Copy finds no page selection
      // (xterm draws its own) and macOS beeps, although xterm's copy handler still fills the clipboard.
      if (isMac && e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === "c") {
        if (e.type === "keydown") {
          e.preventDefault();
          if (xterm.hasSelection()) ipc.setClipboardText(xterm.getSelection()).catch(() => {});
        }
        return false;
      }
      // Windows and Linux, as in Windows Terminal: Ctrl+C copies while text is selected (else it
      // interrupts), Ctrl+Shift+C always copies; Ctrl+Shift+V (and Ctrl+V on Windows) is left to the
      // browser's paste, which xterm takes as a paste. Before, Ctrl+C and Ctrl+V only reached the shell.
      if (!isMac && e.ctrlKey && !e.altKey && !e.metaKey) {
        const key = e.key.toLowerCase();
        if (key === "c" && (e.shiftKey || xterm.hasSelection())) {
          if (e.type === "keydown") {
            e.preventDefault();
            if (xterm.hasSelection()) ipc.setClipboardText(xterm.getSelection()).catch(() => {});
            if (!e.shiftKey) xterm.clearSelection();
          }
          return false;
        }
        if (key === "v" && (e.shiftKey || isWindows)) return false;
      }
      return !(e.ctrlKey && (e.key === "`" || e.key === "Tab")) && !((e.metaKey || e.ctrlKey) && /^[1-9]$/.test(e.key));
    });
    fitAddon.fit();
    term = xterm;
    fit = fitAddon;
    if (history) {
      const rule = `── ${t("terminal.restored")} ──`;
      xterm.write(`\x1b[2m${history.replace(/\r?\n/g, "\r\n")}\r\n${rule}\x1b[0m\r\n`);
    }

    let disposed = false;
    ipc
      .terminalOpen(cwd, xterm.cols, xterm.rows, (e) => {
        if (e.type === "data") {
          const bytes = decode(e.data);
          received += bytes.length;
          xterm.write(bytes);
          noteOutput();
          scanForUrl(bytes);
        }
        else {
          exited = true;
          onexit(e.code);
        }
      })
      .then((id) => {
        if (disposed) ipc.terminalClose(id);
        else {
          session = id;
          // The user picked this script to run: the shell runs it as if they had typed it.
          if (run) ipc.terminalWrite(id, `${run}\r`).catch(() => {});
          else if (prefill) ipc.terminalWrite(id, prefill).catch(() => {});
        }
      })
      .catch((e) => toast(errorText(e), "error"));
    const linkProvider = links(xterm);
    const waiting = watchForAgent(xterm);
    const input = xterm.onData((d) => {
      lastInput = Date.now();
      // Enter starts a command (or an agent): name the terminal after it once it is running.
      if (d.includes("\r")) setTimeout(refreshName, 700);
      if (session) ipc.terminalWrite(session, d).catch(() => {});
    });
    const resize = xterm.onResize(({ cols, rows }) => session && ipc.terminalResize(session, cols, rows).catch(() => {}));
    // Fit again when the space changes, and when xterm measures its cells again on its own (shown
    // after opening hidden, moved to a screen with another pixel ratio, the font below arrived):
    // the rows keep the old count and run past the bottom otherwise. Both change the screen's size.
    const observer = new ResizeObserver(() => host.offsetParent && fitAddon.fit());
    observer.observe(host);
    const screen = xterm.element?.querySelector(".xterm-screen");
    if (screen) observer.observe(screen);
    // On a first launch IBM Plex Mono may still be loading: xterm measured a fallback font and
    // never notices the real one, so make it measure again (a different fontFamily string does).
    const probe = `${settings.terminalFontSize}px "IBM Plex Mono"`;
    if (!document.fonts.check(probe))
      document.fonts
        .load(probe)
        .then(() => {
          if (!disposed) xterm.options.fontFamily = `${FONT}, monospace`;
        })
        .catch(() => {});

    cleanup = () => {
      disposed = true;
      observer.disconnect();
      input.dispose();
      linkProvider.dispose();
      results.dispose();
      waiting();
      resize.dispose();
      if (session) ipc.terminalClose(session);
      session = null;
      xterm.dispose();
    };
  });

  onDestroy(() => cleanup?.());

  // The size follows Mod+= / Mod+- (settings.zoom).
  $effect(() => {
    const size = settings.terminalFontSize;
    if (!term || term.options.fontSize === size) return;
    term.options.fontSize = size;
    if (host.offsetParent) fit?.fit();
  });

  // Dark or light (theme.svelte.ts).
  $effect(() => {
    const theme = terminalTheme();
    if (term) term.options.theme = theme;
  });

  // ---- files dropped from the tree, Finder or Explorer (fileDrop.ts) ----

  /** Types the paths (from the project folder, as the shell and the agent see them), without Enter. */
  function dropPaths(node: HTMLElement) {
    const typed = (e: Event) => {
      const paths = (e as CustomEvent<string[]>).detail;
      const shown = paths.map((p) => {
        const rel = relative(project.root, p);
        return shellQuote(rel === null ? p : rel || ".", isWindows);
      });
      paste(`${shown.join(" ")} `);
      term?.focus();
    };
    node.addEventListener(PATHS_EVENT, typed);
    return { destroy: () => node.removeEventListener(PATHS_EVENT, typed) };
  }

  // ---- find in the output ----

  let finding = $state(false);
  let needle = $state("");
  let found = $state<{ index: number; count: number } | null>(null);
  let findInput = $state<HTMLInputElement>();
  /** The highlight follows the theme (read at each find). */
  const findOptions = (): ISearchOptions => ({
    decorations: { ...findColors(), matchOverviewRuler: "#f0a83a", activeMatchColorOverviewRuler: "#f0a83a" },
  });

  /** Opens the find bar, with the selected text as what to look for. */
  export function openFind() {
    const selected = term?.getSelection().trim();
    if (selected && !selected.includes("\n")) needle = selected;
    finding = true;
    requestAnimationFrame(() => {
      findInput?.focus();
      findInput?.select();
      if (needle) find(1, true);
    });
  }

  /** The next (1) or previous (-1) match; `typing`: the text changed, so the match under the cursor counts. */
  function find(dir: 1 | -1, typing = false) {
    if (!search) return;
    if (!needle) {
      search.clearDecorations();
      found = null;
      return;
    }
    const opts = { ...findOptions(), incremental: typing };
    if (dir > 0) search.findNext(needle, opts);
    else search.findPrevious(needle, opts);
  }

  function closeFind() {
    finding = false;
    found = null;
    search?.clearDecorations();
    term?.focus();
  }

  function findKey(e: KeyboardEvent) {
    if (e.key === "Enter") {
      e.preventDefault();
      find(e.shiftKey ? -1 : 1);
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeFind();
    }
  }

  $effect(() => {
    if (!visible) return;
    const focus = focused;
    requestAnimationFrame(() => {
      fit?.fit();
      if (focus) term?.focus();
    });
  });

  /** Something was run or typed here (else closing it loses nothing). */
  export function used(): boolean {
    return lastInput > 0 || !!run || !!prefill || !!history;
  }

  /**
   * What closing this terminal would stop: its name ("Claude Code", "npm run dev"), "" when it
   * can't be told, or null for nothing.
   */
  export async function running(): Promise<string | null> {
    if (!session || exited) return null;
    const line = await ipc.terminalForeground(session).catch(() => null);
    if (!line) return lastInput > 0 || run ? "" : null;
    return isIdleShell(line) ? null : (terminalName(line) ?? "");
  }

  /** The shell's session id in Rust (terminal.rs), once it has started; KlikVibe Remote names terminals by it. */
  export function sessionId(): string | null {
    return session;
  }

  /** Types `text` at the prompt without pressing Enter. */
  export function type(text: string) {
    if (!session || exited) return;
    ipc.terminalWrite(session, text).catch((e) => toast(errorText(e), "error"));
    term?.focus();
  }

  /** Pastes `text` (as a paste, so a TUI agent takes it whole and nothing is sent); false when the shell has ended. */
  export function paste(text: string): boolean {
    if (!session || exited || !term) return false;
    term.paste(text);
    term.focus();
    return true;
  }

  /**
   * What the terminal shows, scrollback included, as text with its colors and cursor (for KlikVibe
   * Remote: a phone opening it sees the same history), and how many output bytes that covers.
   */
  export function snapshot(lines: number): Promise<{ data: string; offset: number } | null> {
    const xterm = term;
    if (!xterm || !serializer) return Promise.resolve(null);
    const offset = received;
    // After everything received so far has been parsed (later output is not in the snapshot).
    return new Promise((done) => xterm.write("", () => done({ data: serializer?.serialize({ scrollback: lines }) ?? "", offset })));
  }

  /** The last `n` lines of output as plain text (wrapped lines joined back), for the MCP tools. */
  export function tail(n: number): string {
    if (!term) return "";
    const b = term.buffer.active;
    let last = b.length - 1;
    while (last >= 0 && !b.getLine(last)?.translateToString(true).trim()) last--;
    const lines: string[] = [];
    for (let y = last; y >= 0 && lines.length < n; y--) {
      // A wrapped line continues the one above it: walk up to where it starts.
      let text = b.getLine(y)?.translateToString(true) ?? "";
      while (y > 0 && b.getLine(y)?.isWrapped) text = (b.getLine(--y)?.translateToString(true) ?? "") + text;
      lines.push(text);
    }
    return lines.reverse().join("\n");
  }

  export function refit() {
    fit?.fit();
  }
</script>

<div class="session" class:hidden={!visible} {...{ [DROP_ATTR]: "" }} use:dropPaths>
  <div class="host" bind:this={host}></div>
  {#if finding}
    <div class="find" role="search">
      <Icon name="search" size={12} />
      <input bind:this={findInput} bind:value={needle} oninput={() => find(1, true)} onkeydown={findKey} placeholder={t("terminal.find")} aria-label={t("terminal.find")} spellcheck="false" autocomplete="off" />
      {#if needle && found}
        <span class="count" class:none={!found.count}>{found.count ? (found.index >= 0 ? `${found.index + 1}/${found.count}` : `${found.count}+`) : t("terminal.noMatches")}</span>
      {/if}
      <button class="icon-btn" onclick={() => find(-1)} disabled={!found?.count} title={t("terminal.findPrevious")} aria-label={t("terminal.findPrevious")}><Icon name="up" size={13} /></button>
      <button class="icon-btn" onclick={() => find(1)} disabled={!found?.count} title={t("terminal.findNext")} aria-label={t("terminal.findNext")}><Icon name="down" size={13} /></button>
      <button class="icon-btn" onclick={closeFind} title={t("terminal.findClose")} aria-label={t("terminal.findClose")}><Icon name="close" size={12} /></button>
    </div>
  {/if}
  {#if exited}
    <div class="exited">{t("terminal.exited")}</div>
  {/if}
</div>

<style>
  .session {
    position: absolute;
    inset: 4px 8px 0;
  }
  .session:global(.drop-target) {
    outline: 2px dashed color-mix(in srgb, var(--accent) 60%, transparent);
    outline-offset: -2px;
    border-radius: 6px;
  }
  .session.hidden {
    visibility: hidden;
  }
  .host {
    width: 100%;
    height: 100%;
    -webkit-user-select: text;
    user-select: text;
  }
  .find {
    position: absolute;
    top: 4px;
    right: 14px;
    z-index: 5;
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 3px 4px 3px 9px;
    border: 1px solid var(--line);
    border-radius: 8px;
    background: var(--panel);
    box-shadow: 0 6px 20px rgb(0 0 0 / 0.35);
    color: var(--muted);
  }
  .find input {
    width: 180px;
    height: 24px;
    margin-left: 4px;
    border: none;
    outline: none;
    background: none;
    color: var(--text);
    font: 12px var(--mono);
    -webkit-user-select: text;
    user-select: text;
  }
  .find .icon-btn {
    width: 24px;
    height: 24px;
  }
  .count {
    padding: 0 4px;
    font: 11px var(--mono);
    white-space: nowrap;
  }
  .count.none {
    color: var(--danger);
  }
  .exited {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 8px;
    text-align: center;
    font-size: 11px;
    color: var(--muted);
  }
</style>
