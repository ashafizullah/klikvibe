import { describe, expect, test } from "bun:test";
import { questionOn } from "./question";

const on = (screen: string) => questionOn(screen.split("\n"));
const RULE = "─".repeat(60);

// Claude Code 2.1.358, as it draws them.
const permission = (command: string, marked = 1) => `❯ Run this
  ⎿  $ ${command}
${RULE}
 Bash command
 ${command}
 Do you want to proceed?
 ${marked === 1 ? "❯" : " "} 1. Yes
   2. Yes, and don’t ask again for: curl *
 ${marked === 3 ? "❯" : " "} 3. No
 tab to amend · ctrl+x r to report unwanted prompt · esc to cancel
`;
const ask = `❯ Ask me which color I like.
${RULE}
  Ask · Color
  Which color do you like?
  ❯ 1. Red
       Red
    2. Green
       Green
    3. Type something else
  ↑/↓ to navigate · enter to select · esc to cancel`;
const inputLine = `${RULE}\n❯ \n${RULE}\n  ⏸ manual mode on · ? for shortcuts`;

describe("asks for a yes, a no or a choice", () => {
  test("Claude Code's permission, question and trust menus", () => {
    expect(on(permission("curl -sI https://example.com"))).toContain("Do you want to proceed");
    expect(on(ask)).toContain("Which color do you like");
    expect(on(`${RULE}\n Trust this folder?\n ❯ No, exit\n   Yes, I trust this folder\n enter to confirm · esc to cancel`)).toContain("Trust this folder");
  });

  test("other agents' menus, buttons and y/n", () => {
    expect(on("Would you like to run the following command?\n\n› 1. Yes, proceed (y)\n  2. No (esc)\n\n  Press enter to confirm or esc to cancel")).not.toBeNull();
    expect(on("│ Allow execution of: 'ls'?   │\n│ ● 1. Yes, allow once        │\n│   2. No, suggest changes    │\n╰─────────────────────────────╯")).not.toBeNull();
    expect(on("Permission required\n  Allow once   Allow always   Reject")).not.toBeNull();
    expect(on("Add app.py to the chat? (Y)es/(N)o [Yes]:")).not.toBeNull();
    expect(on("Continue? [y/N] ")).not.toBeNull();
  });
});

describe("one question stays one", () => {
  test("while the highlighted choice moves", () => {
    expect(on(permission("ls", 3))).toBe(on(permission("ls")));
  });
  test("but another command is another question", () => {
    expect(on(permission("npm test"))).not.toBe(on(permission("ls")));
  });
});

describe("only a reply, or at work", () => {
  test("a finished reply, even one with a numbered yes and no", () => {
    expect(on(`⏺ Done. All tests pass.\n${inputLine}`)).toBeNull();
    expect(on(`⏺ Proceed?\n  1. Yes\n  2. No\n✻ Brewed for 0s\n${inputLine}`)).toBeNull();
    expect(on(`⏺ Should I also update the README?\n${inputLine}`)).toBeNull();
  });
  test("an answered menu further up", () => {
    expect(on(`${permission("ls")}\n${inputLine}`)).toBeNull();
  });
  test("a message with a list, sent or being typed", () => {
    expect(on("❯ 1. fix the login\n  2. add a test\n✻ Working… (esc to interrupt)")).toBeNull();
    expect(on(`${RULE}\n❯ 1. fix the login\n  2. add a test\n${RULE}\n  ? for shortcuts`)).toBeNull();
  });
  test("an empty screen", () => expect(on("\n\n")).toBeNull());
});
