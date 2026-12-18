// What the model is told about interactive pages. One text, the same every request (the prompt cache depends on it).
// It goes into the system message as its own part (utils/prompt-parts.ts), so the Context tab counts it.
// The text lives in the agent core as data (ui/lib/agent-core/src/request/explain-instructions.json): the CLI sends the same bytes, and it contains page
// code that the core's boundary test keeps out of code files. The fence language it names is EXPLAIN_LANGUAGE (./constants.ts); the unit test of this
// file pins the two together.
export { EXPLAIN_INSTRUCTIONS } from '@margin/agent-core';
