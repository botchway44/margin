import { describe, expect, it } from "vitest";
import { cleanText } from "../../src/tui/clean-text.js";

const ESC = "\x1b";
const BEL = "\x07";

// every string from a model, a tool, a file, the store or the server passes cleanText before it reaches the screen
describe("cleanText: hostile strings become inert text", () => {
  const cases: Array<[string, string, string]> = [
    ["OSC 52 clipboard write (BEL end)", `before${ESC}]52;c;ZXZpbA==${BEL}after`, "beforeafter"],
    ["OSC 52 clipboard write (ST end)", `before${ESC}]52;c;ZXZpbA==${ESC}\\after`, "beforeafter"],
    ["OSC 8 hyperlink", `${ESC}]8;;https://evil.example${BEL}click${ESC}]8;;${BEL}`, "click"],
    ["OSC 0 title change", `${ESC}]0;pwned${BEL}hello`, "hello"],
    ["OSC 2 title change, ST end", `${ESC}]2;pwned${ESC}\\hello`, "hello"],
    ["clear screen", `a${ESC}[2Jb`, "ab"],
    ["cursor home", `a${ESC}[Hb`, "ab"],
    ["cursor movement", `a${ESC}[10;20Hb${ESC}[3Ac${ESC}[1Bd${ESC}[5De`, "abcde"],
    ["SGR colour", `${ESC}[31mred${ESC}[0m`, "red"],
    ["private CSI", `${ESC}[?1049hx${ESC}[?25l`, "x"],
    ["carriage return overwrite", "safe line\rEVIL OVERWRITE", "safe lineEVIL OVERWRITE"],
    ["CRLF becomes a newline", "a\r\nb", "a\nb"],
    ["truncated CSI at the end", `ok${ESC}[`, "ok"],
    ["truncated CSI with params at the end", `ok${ESC}[1;3`, "ok"],
    ["truncated OSC at the end swallows the rest", `ok${ESC}]52;c;AAAA`, "ok"],
    ["lone ESC at the end", `ok${ESC}`, "ok"],
    ["DCS", `a${ESC}P1;2|data${ESC}\\b`, "ab"],
    ["APC", `a${ESC}_secret${ESC}\\b`, "ab"],
    ["PM", `a${ESC}^secret${ESC}\\b`, "ab"],
    ["reset ESC c", `a${ESC}cb`, "ab"],
    ["save cursor ESC 7", `a${ESC}7b${ESC}8c`, "abc"],
    ["bidi override", "abc‮def‬", "abcdef"],
    ["bidi isolates", "a⁦b⁧c⁨d⁩e", "abcde"],
    ["zero-width and marks", "a​b‌c‍d‎e‏f", "abcdef"],
    ["byte order mark", "﻿text", "text"],
    ["NUL", "a\x00b", "ab"],
    ["DEL", "a\x7fb", "ab"],
    ["BEL and backspace", "a\x07\x08b", "ab"],
    ["C1 controls", "a\u0080\u0085\u008fb", "ab"],
    ["8-bit CSI", "a\u009b2Jb", "ab"],
    ["8-bit OSC", "a\u009d52;c;AAAA\u009cb", "ab"],
    ["tag characters (U+E0000 block)", "a\u{E0041}\u{E0042}b", "ab"],
    ["soft hyphen", "a\u00adb", "ab"],
    ["other format characters", "a\u0600b\ufff9c", "abc"],
    ["Hangul fillers", "a\u3164b\u115fc\u1160d\uffa0e", "abcde"],
    ["lone high surrogate", "a\ud800b", "ab"],
    ["lone low surrogate at the end", "a\udc00", "a"],
    ["keeps newline and tab", "a\nb\tc", "a\nb\tc"],
    ["keeps ordinary unicode", "naïve café 日本語 🙂", "naïve café 日本語 🙂"],
    ["empty", "", ""],
  ];

  it.each(cases)("%s", (_name, input, expected) => {
    expect(cleanText(input)).toBe(expected);
  });

  it("never leaves an escape, a control character or a format character behind, for any mix", () => {
    const parts = [`${ESC}]52;c;QQ==${BEL}`, `${ESC}[2J`, `${ESC}[`, "\r", "‮", "\x00", "\x7f", "\u0085", "​", "x", "\n", ESC, `${ESC}]`, `${ESC}P`];
    let seed = 7;
    const next = (): number => (seed = (seed * 1103515245 + 12345) % 2147483648);

    for (let i = 0; i < 500; i++) {
      let s = "";

      for (let k = 0; k < 8; k++) s += parts[next() % parts.length];

      const out = cleanText(s);

      expect(out).not.toMatch(/[\x00-\x08\x0b-\x1f\x7f-\x9f‪-‮⁦-⁩​-‏﻿]/);
    }
  });
});
