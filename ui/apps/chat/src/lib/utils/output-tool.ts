/**
 * output_read: a long tool result (a web page, an email, a file, a job step) is saved whole by the store and the model gets its
 * head, its tail and `[full text: output_read id=...]`. This tool fetches any piece of the rest (store/src/chatstore/digest.py).
 * It is always on: the pointer is useless without it, and one tool for every source keeps the frozen tool list short.
 */
import { JsonSchemaType, ToolCallType } from '#lib/enums/index.ts';
import type { OpenAIToolDefinition } from '#lib/types/index.ts';

export const OUTPUT_TOOLS = ['output_read'] as const;

export type OutputToolName = (typeof OUTPUT_TOOLS)[number];

export function toOutputRequest(
	args: Record<string, unknown>
): { body: Record<string, unknown> } | { error: string } {
	const id = typeof args.id === 'string' ? args.id.trim() : '';

	if (!id)
		return { error: 'output_read needs id: the id from a [full text: output_read id=...] line.' };

	const whole = (v: unknown) =>
		typeof v === 'number' && Number.isFinite(v)
			? Math.trunc(v)
			: typeof v === 'string' && /^\d+$/.test(v.trim())
				? Number(v)
				: undefined;
	const body: Record<string, unknown> = { id };
	const offset = whole(args.offset);
	const length = whole(args.length);

	if (offset !== undefined) body.offset = offset;

	if (length !== undefined) body.length = length;

	return { body };
}

export function formatOutputReply(reply: Record<string, unknown>): string {
	return typeof reply.content === 'string' && reply.content.trim()
		? reply.content
		: 'output_read returned nothing.';
}

export function buildOutputToolDefinitions(): OpenAIToolDefinition[] {
	return [
		{
			function: {
				description: 'Read more of a long result that ends with [full text: output_read id=...].',
				name: 'output_read',
				parameters: {
					properties: {
						id: {
							description: 'The id from the [full text: ...] line',
							type: JsonSchemaType.STRING
						},
						length: {
							description: 'Characters to read (default 4000, at most 8000)',
							type: JsonSchemaType.NUMBER
						},
						offset: { description: 'First character (default 0)', type: JsonSchemaType.NUMBER }
					},
					required: ['id'],
					type: JsonSchemaType.OBJECT
				}
			},
			type: ToolCallType.FUNCTION
		} as OpenAIToolDefinition
	];
}
