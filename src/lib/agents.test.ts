import { describe, expect, test } from "bun:test";
import { AGENTS, agentById, agentIn, clientName, countNames, isIdleShell, terminalName, titleState } from "./agents";

const info = { url: "http://127.0.0.1:47825/mcp", token: "secret123" };

describe("agents", () => {
  test("ids are unique and every setup carries the URL and token", () => {
    expect(new Set(AGENTS.map((a) => a.id)).size).toBe(AGENTS.length);
    for (const a of AGENTS) {
      const s = a.mcp(info);
      if (s.kind === "none") continue;
      expect(s.text).toContain(info.url);
      expect(s.text).toContain("Bearer secret123");
      if (s.kind === "file" && s.file.endsWith(".json")) expect(() => JSON.parse(s.text)).not.toThrow();
    }
  });

  test("unknown ids fall back to the first agent", () => {
    expect(agentById("nope").id).toBe("claude");
  });

  test("client names read well", () => {
    expect(clientName("claude-code 2.1.0")).toBe("Claude Code");
    expect(clientName("codex-mcp-client 0.50.0")).toBe("Codex");
    expect(clientName("opencode 1.0")).toBe("OpenCode");
    expect(clientName(null)).toBe("MCP");
    expect(clientName("mystery-agent 1")).toBe("mystery-agent");
  });
});

test("finds the agent in a foreground command line", () => {
  expect(agentIn("claude")).toBe("Claude Code");
  expect(agentIn("node /usr/local/bin/claude --resume")).toBe("Claude Code");
  expect(agentIn("/Users/me/.cargo/bin/codex exec")).toBe("Codex");
  expect(agentIn("cursor-agent")).toBe("Cursor CLI");
  expect(agentIn("-zsh")).toBeNull();
  expect(agentIn("vim claude.md")).toBeNull();
  expect(agentIn(null)).toBeNull();
});

test("names a terminal after what runs in it", () => {
  expect(terminalName("node /usr/local/bin/claude")).toBe("Claude Code");
  expect(terminalName("npm run dev")).toBe("npm run dev");
  expect(terminalName("node /proj/node_modules/.bin/vite --port 3000")).toBe("vite --port 3000");
  expect(terminalName("/opt/homebrew/bin/cargo watch -x test")).toBe("cargo watch -x");
  expect(terminalName("python3 manage.py runserver")).toBe("manage.py runserver");
  expect(terminalName("-zsh")).toBeNull();
  expect(terminalName("/bin/bash")).toBeNull();
  // How KlikVibe starts it (terminal.rs).
  expect(terminalName("/bin/zsh -l")).toBeNull();
  expect(terminalName("bash deploy.sh")).toBe("bash deploy.sh");
  expect(terminalName(null)).toBeNull();
  expect(terminalName("some-really-long-command-name --with flags")!.length).toBeLessThanOrEqual(24);
});

test("Claude Code's title says whether it works", () => {
  expect(titleState("◐ Claude Code")).toBe("busy");
  expect(titleState("◑ Fix the login")).toBe("busy");
  expect(titleState("⠂ Fix the login")).toBe("busy");
  expect(titleState("✳ Fix the login")).toBe("idle");
  expect(titleState("✳ Claude Code")).toBe("idle");
  // A spinner Claude Code might use later.
  expect(titleState("✻ Fix the login")).toBe("busy");
  expect(titleState("· Fix the login")).toBe("busy");
  expect(titleState("✳️ Fix the login")).toBe("idle");
  // Shells and other programs.
  expect(titleState("user@host: ~")).toBeNull();
  expect(titleState("~ zsh")).toBeNull();
  expect(titleState("- zsh")).toBeNull();
  expect(titleState("/ path")).toBeNull();
  expect(titleState("1 file")).toBeNull();
  expect(titleState("vim notes.md")).toBeNull();
  expect(titleState("~/Projects/app")).toBeNull();
  expect(titleState("")).toBeNull();
});

test("a shell at its prompt is idle, a command in it isn't", () => {
  for (const c of ["-zsh", "zsh", "/bin/zsh -l", "/bin/bash --login", "fish -i"]) expect(isIdleShell(c)).toBe(true);
  for (const c of ["claude", "node /usr/local/bin/codex", "npm run dev", "bash deploy.sh", "sh -c sleep"]) expect(isIdleShell(c)).toBe(false);
});

test("agents are named with how many there are", () => {
  expect(countNames(["Claude Code", "Codex", "Claude Code"])).toBe("Claude Code (2), Codex");
  expect(countNames([])).toBe("");
});

test("Windows command lines", () => {
  const node = String.raw`"C:\Program Files\nodejs\node.exe"`;
  const npm = String.raw`C:\Users\me\AppData\Roaming\npm\node_modules`;
  expect(agentIn(String.raw`C:\Users\me\.local\bin\claude.exe --continue`)).toBe("Claude Code");
  expect(agentIn(String.raw`${node}  "${npm}\@anthropic-ai\claude-code\cli.js"`)).toBe("Claude Code");
  expect(agentIn(String.raw`${node} "${npm}\@openai\codex\bin\codex.js" resume`)).toBe("Codex");
  expect(agentIn(String.raw`${node} "${npm}\@google\gemini-cli\bundle\gemini.js"`)).toBe("Gemini CLI");
  // The Windows shell, not Command Code (which is "cmd").
  expect(agentIn(String.raw`C:\WINDOWS\system32\cmd.exe`)).toBeNull();
  expect(agentIn("cmd")).toBe("Command Code");
  expect(terminalName(String.raw`C:\WINDOWS\system32\cmd.exe`)).toBeNull();
  expect(terminalName(String.raw`"C:\Program Files\PowerShell\7\pwsh.exe" -NoLogo`)).toBeNull();
  expect(terminalName(String.raw`${node} "C:\Program Files\nodejs\node_modules\npm\bin\npm-cli.js" run dev`)).toBe("npm run dev");
  expect(terminalName("ping  -n 30 127.0.0.1")).toBe("ping -n 30");
  expect(isIdleShell(String.raw`C:\WINDOWS\system32\cmd.exe`)).toBe(true);
  expect(isIdleShell(String.raw`cmd.exe /c build.bat`)).toBe(false);
});
