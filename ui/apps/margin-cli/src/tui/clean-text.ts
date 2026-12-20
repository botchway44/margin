// The ONE function that makes untrusted text safe to draw in a terminal. Everything that came from the model, a tool, a file, the store (chat titles) or
// the server passes through it before it reaches the screen: a terminal obeys escape sequences (clipboard writes, title changes, hyperlinks, cursor moves,
// clearing the screen), so text that carries them can lie about what is on screen or write to the person's machine.
//
// Removed: ANSI/CSI/OSC/DCS/APC/PM/SOS sequences (a sequence cut off by the end of the text is removed to the end), every control character except
// newline and tab (so a bare carriage return, NUL, BEL, DEL and the C1 range 0x80-0x9F go), and the Unicode characters that reorder or hide text (all of category Cf, the blank-drawing fillers, lone surrogates).
// Kept: `\n` and `\t`. The line and paragraph separators become `\n`.

/** OSC, DCS, SOS, PM and APC run to a terminator (BEL, ESC \, or the 8-bit ST); with none, to the end of the text */
const STRING_SEQUENCE = /(?:\x1b[\]PX^_]|[\u0090\u0098\u009d\u009e\u009f])[\s\S]*?(?:\x07|\x1b\\|\u009c|$)/g;
/** CSI: parameters, intermediates, one final byte; cut off by the end of the text, it is removed as far as it goes */
const CSI = /(?:\x1b\[|\u009b)[\x30-\x3f]*[\x20-\x2f]*(?:[\x40-\x7e]|$)/g;
/** every other escape: ESC, intermediates, one final byte (ESC c, ESC 7, ESC ( B), or a lone ESC */
const SHORT_ESCAPE = /\x1b[\x20-\x2f]*[\x30-\x7e]?/g;
/** C0 except tab (0x09) and newline (0x0A), DEL, and C1 */
const CONTROL = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;
/** every Unicode format character (bidi controls, zero-width characters, the byte order mark, the soft hyphen, the tag block U+E0000), the Hangul and halfwidth fillers that draw as blanks, and lone surrogates */
const FORMAT = /[\p{Cf}\u3164\u115f\u1160\uffa0\p{Cs}]/gu;

// Stripping every \p{Cf} also removes the zero-width joiner and the tag characters, so a family emoji or a subdivision flag (England, Scotland) is drawn as its
// separate parts: an accepted trade-off, because those same characters can hide text.
export function cleanText(s: string): string {
  return s
    .replace(STRING_SEQUENCE, "")
    .replace(CSI, "")
    .replace(SHORT_ESCAPE, "")
    .replace(/\r\n/g, "\n")
    .replace(/[\u2028-\u2029]/g, "\n")
    .replace(CONTROL, "")
    .replace(FORMAT, "");
}
