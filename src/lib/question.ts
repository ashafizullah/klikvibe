// Is an agent asking something that takes a yes, a no or a choice? Read from the terminal's screen:
// an agent's title and its own notifications say the same when it asks as when it is simply done.

/** The highlighted row of a menu, or an agent's input line ("❯ 1. Yes", "› 1. Yes, proceed (y)", "│ ● 1. Yes, allow once"). */
const MARKED = /^\s*[❯›>▶▸→●](?:\s+(.*))?$/;
const NUMBERED = /^\s*(?:[❯›>▶▸→●]\s*)?(\d{1,2})[.)]\s+(\S.*)$/;
const ANSWER = /^(yes|no|allow|approve|accept|proceed|reject|deny|don['’]t)\b/i;
/** The keys a menu names under its choices. "esc to interrupt" (an agent at work) isn't one. */
const PICK = /\benter\b.{0,20}\b(confirm|select|submit|choose)\b|\bconfirm with\b/i;
const LEAVE = /\besc\b.{0,20}\b(cancel|reject|dismiss|exit|go back)\b|\bcancel with esc\b/i;
/** Choices side by side ("Allow once   Allow always   Reject"). */
const BUTTONS = /^\W*(allow|approve)\b.*\s{2,}\W*(reject|deny)\b/i;
/** "Continue? [y/N]", "Add it? (Y)es/(N)o [Yes]:" */
const YES_NO = /[[(]y(es)?\s*\/\s*n(o)?[\])]\s*[:?]?\s*$|\(y\)es\s*\/\s*\(n\)o.*$/i;
/** The top edge of a dialog. */
const RULE = /^\s*[─━═╭┌]{8,}/;

/** How far above its choices a question is read. */
const ABOVE = 12;

/** Letters only: a spinner, a clock or the frame around it doesn't make it another question. */
const letters = (rows: string[]) => rows.join(" ").replace(/[^\p{L}]+/gu, " ").trim();

/**
 * The question on the screen (`rows`, top to bottom), as a text that stays the same while it is
 * the same question, or null when nothing there asks for a yes, a no or a choice.
 */
export function questionOn(rows: string[]): string | null {
  const lines = rows.map((r) => r.replace(/^\s*[│┃|]/, " ").replace(/[│┃|]\s*$/, "").trimEnd());
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  if (!lines.length) return null;

  /** The question's text: from the dialog's top edge, or a few rows up, to row `end`. */
  const about = (end: number) => {
    let start = end;
    while (start > 0 && end - start < ABOVE && !RULE.test(lines[start - 1])) start--;
    return letters(lines.slice(start, end)) || "?";
  };

  if (YES_NO.test(lines[lines.length - 1])) return about(lines.length);
  const buttons = lines.findLastIndex((l) => BUTTONS.test(l));
  if (buttons >= 0 && buttons >= lines.length - 5) return about(buttons);

  // The last marked row: under an answered menu, or a list in a reply, that is the agent's input line.
  const marked = lines.findLastIndex((l) => MARKED.test(l));
  if (marked < 0 || !MARKED.exec(lines[marked])?.[1]) return null;
  const below = lines.slice(marked + 1).join(" ").replace(/\s+/g, " ");
  const keys = PICK.test(below) && LEAVE.test(below);
  const at = NUMBERED.exec(lines[marked]);
  if (!at) return keys ? about(marked) : null;

  // The numbered choices around it: up to 1, and on to the last.
  const choices = [at[2]];
  let first = marked;
  for (let i = marked - 1, n = +at[1] - 1; i >= 0 && n >= 1; i--) {
    const m = NUMBERED.exec(lines[i]);
    if (m && +m[1] === n) {
      choices.push(m[2]);
      first = i;
      n--;
    }
  }
  for (let i = marked + 1, n = +at[1] + 1; i < lines.length; i++) {
    const m = NUMBERED.exec(lines[i]);
    if (m && +m[1] === n) {
      choices.push(m[2]);
      n++;
    }
  }
  if (choices.length < 2) return null;
  return keys || choices.some((c) => ANSWER.test(c)) ? about(first) : null;
}
