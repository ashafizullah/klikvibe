import { expect, test } from "bun:test";
import { StringStream } from "@codemirror/language";
import { dart } from "@codemirror/legacy-modes/mode/clike";
import { languageName, loadLanguage } from "./languages";

test("Dart files open with Dart highlighting", async () => {
  expect(languageName("lib/main.dart")).toBe("Dart");
  expect(await loadLanguage("lib/main.dart")).not.toBeNull();
});

test("the Dart mode colours keywords, strings, classes and annotations", () => {
  const line = `@override Widget build() { final s = 'Hi \${name}'; return Text(s); }`;
  const state = dart.startState!(2);
  const stream = new StringStream(line, 2, 2);
  const seen: Record<string, string> = {};
  while (!stream.eol()) {
    stream.start = stream.pos;
    const style = dart.token(stream, state);
    const text = stream.current().trim();
    if (style && text) seen[text] ??= style;
  }
  expect(seen["@override"]).toBe("meta");
  expect(seen["final"]).toBe("keyword");
  expect(seen["return"]).toBe("keyword");
  expect(seen["Widget"]).toBe("type");
  expect(seen["Text"]).toBe("type");
  expect(Object.entries(seen).some(([t, s]) => s === "string" && t.includes("Hi"))).toBe(true);
});
