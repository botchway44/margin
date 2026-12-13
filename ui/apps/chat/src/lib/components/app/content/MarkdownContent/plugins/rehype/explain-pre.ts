import { createPreTransform } from './pre-transform';
import { EXPLAIN_BLOCK_CLASS, EXPLAIN_LANGUAGE } from '#lib/explain/constants.ts';

/**
 * Converts explain-html code blocks to <pre class="explain-html-block"> holding the page as text.
 * Nothing from the page is parsed here: it only runs later, in the locked box (ExplainFrame).
 */
export const rehypeExplainPre = createPreTransform(EXPLAIN_LANGUAGE, EXPLAIN_BLOCK_CLASS);
