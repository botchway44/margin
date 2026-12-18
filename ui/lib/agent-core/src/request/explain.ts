/**
 * What the model is told about interactive drawings. The text is data (explain-instructions.json), not a string in code: it contains page code
 * that the core's boundary test rightly keeps out of code files, and a data file is read, never run. The app's explain/instructions.ts
 * re-exports it, so the app and the CLI send the same bytes.
 */
import data from './explain-instructions.json' with { type: 'json' };

export const EXPLAIN_INSTRUCTIONS: string = data.text;
