// The coding agents KlikVibe knows: the command the terminal's quick button
// types, and how to add KlikVibe's MCP server to each one.
import type { McpInfo } from "./ipc";

/** How an agent takes the MCP server: a command to run once, or a snippet for its config file. */
export type McpSetup = { kind: "command"; text: string } | { kind: "file"; file: string; text: string } | { kind: "none" };

export interface AgentDef {
  id: string;
  label: string;
  /** What starts it in a terminal. */
  command: string;
  mcp: (info: McpInfo) => McpSetup;
}

const NAME = "klikvibe";
const auth = (info: McpInfo) => `Bearer ${info.token}`;
const json = (value: unknown) => JSON.stringify(value, null, 2);
const cmd = (text: string): McpSetup => ({ kind: "command", text });
const file = (path: string, text: string): McpSetup => ({ kind: "file", file: path, text });

export const AGENTS: AgentDef[] = [
  {
    id: "claude",
    label: "Claude Code",
    command: "claude",
    mcp: (i) => cmd(`claude mcp add --transport http --scope user ${NAME} ${i.url} --header "Authorization: ${auth(i)}"`),
  },
  {
    id: "codex",
    label: "Codex",
    command: "codex",
    mcp: (i) => file("~/.codex/config.toml", `[mcp_servers.${NAME}]\nurl = "${i.url}"\nhttp_headers = { "Authorization" = "${auth(i)}" }`),
  },
  {
    id: "gemini",
    label: "Gemini CLI",
    command: "gemini",
    mcp: (i) => cmd(`gemini mcp add --transport http --scope user ${NAME} ${i.url} --header "Authorization: ${auth(i)}"`),
  },
  {
    id: "opencode",
    label: "OpenCode",
    command: "opencode",
    mcp: (i) =>
      file(
        "~/.config/opencode/opencode.json",
        json({ $schema: "https://opencode.ai/config.json", mcp: { [NAME]: { type: "remote", url: i.url, enabled: true, oauth: false, headers: { Authorization: auth(i) } } } }),
      ),
  },
  {
    id: "omp",
    label: "Oh My Pi",
    command: "omp",
    mcp: (i) => file("~/.omp/agent/mcp.json", json({ mcpServers: { [NAME]: { type: "http", url: i.url, headers: { Authorization: auth(i) } } } })),
  },
  {
    id: "commandcode",
    label: "Command Code",
    command: "cmd",
    mcp: (i) => cmd(`cmd mcp add --transport http --scope user --header "Authorization: ${auth(i)}" ${NAME} ${i.url}`),
  },
  {
    id: "amp",
    label: "Amp",
    command: "amp",
    mcp: (i) => cmd(`amp mcp add ${NAME} --header "Authorization=${auth(i)}" ${i.url}`),
  },
  {
    id: "qwen",
    label: "Qwen Code",
    command: "qwen",
    mcp: (i) => cmd(`qwen mcp add --transport http --scope user ${NAME} ${i.url} --header "Authorization: ${auth(i)}"`),
  },
  {
    id: "kimi",
    label: "Kimi CLI",
    command: "kimi",
    mcp: (i) => cmd(`kimi mcp add --transport http ${NAME} ${i.url} --header "Authorization: ${auth(i)}"`),
  },
  {
    id: "droid",
    label: "Droid",
    command: "droid",
    mcp: (i) => cmd(`droid mcp add ${NAME} ${i.url} --type http --header "Authorization: ${auth(i)}" --no-oauth`),
  },
  {
    id: "copilot",
    label: "Copilot CLI",
    command: "copilot",
    mcp: (i) => file("~/.copilot/mcp-config.json", json({ mcpServers: { [NAME]: { type: "http", url: i.url, headers: { Authorization: auth(i) }, tools: ["*"] } } })),
  },
  {
    id: "crush",
    label: "Crush",
    command: "crush",
    mcp: (i) => file("~/.config/crush/crush.json", json({ mcp: { [NAME]: { type: "http", url: i.url, headers: { Authorization: auth(i) } } } })),
  },
  {
    id: "cursor",
    label: "Cursor CLI",
    command: "cursor-agent",
    mcp: (i) => file("~/.cursor/mcp.json", json({ mcpServers: { [NAME]: { url: i.url, headers: { Authorization: auth(i) } } } })),
  },
  {
    id: "aider",
    label: "Aider",
    command: "aider",
    mcp: () => ({ kind: "none" }),
  },
];

export const agentById = (id: string) => AGENTS.find((a) => a.id === id) ?? AGENTS[0];

/** A readable name for the `clientInfo` an agent sent, e.g. "codex-mcp-client 0.50.0" → "Codex". */
export function clientName(client: string | null | undefined): string {
  const known: [RegExp, string][] = [
    [/claude/i, "Claude Code"],
    [/codex/i, "Codex"],
    [/gemini/i, "Gemini CLI"],
    [/opencode/i, "OpenCode"],
    [/oh-my-pi|\bomp\b|\bpi\b/i, "Oh My Pi"],
    [/command.?code/i, "Command Code"],
    [/\bamp\b/i, "Amp"],
    [/qwen/i, "Qwen Code"],
    [/kimi/i, "Kimi CLI"],
    [/droid|factory/i, "Droid"],
    [/copilot/i, "Copilot CLI"],
    [/crush/i, "Crush"],
    [/cursor/i, "Cursor"],
  ];
  if (!client) return "MCP";
  return known.find(([re]) => re.test(client))?.[1] ?? client.split(" ")[0];
}

/** A command line's words; a quoted one ("C:\\Program Files\\nodejs\\node.exe") is one word. */
const wordsOf = (line: string) => (line.match(/"[^"]*"|[^\s"]+/g) ?? []).map((w) => w.replace(/"/g, "")).filter(Boolean);

/** A program's name from its path, without Windows' ".exe" (but cmd.exe stays: "cmd" is Command Code). */
function programName(path: string): string {
  const name = path.split(/[\\/]/).pop() ?? path;
  return /^cmd\.exe$/i.test(name) ? "cmd.exe" : name.replace(/\.(exe|cmd|bat)$/i, "");
}

/** Agents installed with npm run on Windows as "node …\\node_modules\\<package>\\<some file>.js". */
const PACKAGES: Record<string, string> = {
  "@anthropic-ai/claude-code": "claude",
  "@openai/codex": "codex",
  "@google/gemini-cli": "gemini",
  "opencode-ai": "opencode",
  "@qwen-code/qwen-code": "qwen",
  "@github/copilot": "copilot",
  "@sourcegraph/amp": "amp",
  "@charmland/crush": "crush",
};

/** The agent running in a terminal, from its foreground command line ("node /usr/local/bin/claude --resume"). */
export function agentIn(commandLine: string | null): string | null {
  if (!commandLine) return null;
  for (const word of wordsOf(commandLine).slice(0, 3)) {
    const pkg = word.replace(/\\/g, "/").match(/.*\/node_modules\/((?:@[^/]+\/)?[^/]+)\//)?.[1];
    const name = (pkg && PACKAGES[pkg]) || programName(word).replace(/\.[cm]?js$/, "");
    const agent = AGENTS.find((a) => a.command === name);
    if (agent) return agent.label;
  }
  return null;
}

/**
 * What an agent's terminal title says about it. Claude Code puts a spinner in front of its title
 * while it works ("◐ Fix the login", braille dots in older versions) and "✳" once it is done or
 * waits for the user. Any other single symbol and a space counts as a spinner too, so a new one in
 * a later version doesn't leave its notifications silent. Null for any other title (a shell's
 * "~/app", "user@host: ~", "vim notes.md").
 */
export function titleState(title: string): "busy" | "idle" | null {
  if (/^✳\uFE0F?\s/u.test(title)) return "idle";
  if (/^[^\p{L}\p{N}\p{Z}\p{Cc}~/.\\:\-]\uFE0F?\s/u.test(title)) return "busy";
  return null;
}

const SHELLS = new Set(["zsh", "bash", "fish", "sh", "dash", "ksh", "tcsh", "nu", "pwsh", "powershell", "cmd.exe"]);
const RUNTIMES = new Set(["node", "bun", "deno", "python", "python3", "ruby", "php", "java"]);

/**
 * A short name for a terminal from what runs in front of it: the agent's
 * name, else the command ("npm run dev", "vite", "cargo watch"), or null
 * for the bare shell.
 */
export function terminalName(commandLine: string | null): string | null {
  if (!commandLine) return null;
  const agent = agentIn(commandLine);
  if (agent) return agent;
  if (isIdleShell(commandLine)) return null;
  const words = wordsOf(commandLine);
  if (!words.length) return null;
  // npm on Windows is "node …\\npm-cli.js run dev".
  const base = (w: string) => programName(w).replace(/^(np[mx])-cli\.js$/, "$1");
  const first = base(words[0]).replace(/^-/, "");
  // "node /…/bin/vite --port 3000" reads better as "vite --port 3000".
  const rest = RUNTIMES.has(first) && words[1] && !words[1].startsWith("-") ? [base(words[1]), ...words.slice(2)] : [first, ...words.slice(1)];
  const name = rest.slice(0, 3).join(" ");
  return name.length > 24 ? `${name.slice(0, 23)}…` : name;
}

/** The bare shell, waiting at its prompt ("-zsh", "/bin/zsh -l", "C:\\…\\cmd.exe"), rather than something run in it. */
export function isIdleShell(commandLine: string): boolean {
  const [first = "", ...args] = wordsOf(commandLine);
  const name = programName(first).replace(/^-/, "").toLowerCase();
  return SHELLS.has(name) && args.every((a) => /^(-l|-i|-il|-li|--login|--interactive|-nologo)$/i.test(a));
}

/** Names in a sentence, the same ones counted: "Claude Code (2), Codex". */
export function countNames(names: string[]): string {
  const counts = new Map<string, number>();
  for (const n of names) counts.set(n, (counts.get(n) ?? 0) + 1);
  return [...counts].map(([n, c]) => (c > 1 ? `${n} (${c})` : n)).join(", ");
}
