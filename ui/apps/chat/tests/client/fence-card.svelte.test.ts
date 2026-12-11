// The card and the note say the fence's words, from fence-words.ts.
import ChatMessageActionCardPermissionRequest from '#lib/components/app/chat/ChatMessages/ChatMessageActions/ChatMessageActionCard/ChatMessageActionCardPermissionRequest.svelte';
import ChatMessageToolCallBlockExecShellCommand from '#lib/components/app/chat/ChatMessages/ChatMessage/ChatMessageToolCall/ChatMessageToolCallBlockExecShellCommand.svelte';
import { AgenticSectionType, BuiltInTool } from '#lib/enums/index.ts';
import type { AgenticSection } from '#lib/types/index.ts';
import {
	FENCE_NOTE,
	FENCE_UNFENCED_LABELS,
	FENCE_UNFENCED_QUESTION,
	fenceModelText,
	fenceSettingsLine
} from '#lib/utils/fence-words.ts';
import { tick } from 'svelte';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';

describe('the fence card', () => {
	it('asks one question about the folder and offers the three plain choices', async () => {
		const { container } = render(ChatMessageActionCardPermissionRequest, {
			command: 'npm run build --prefix ~/Projects/site',
			onDecision: () => {},
			outside: {
				canRemember: true,
				dirs: ['~/Projects/site'],
				folder: '~/chat',
				paths: ['~/Projects/site']
			},
			serverLabel: '',
			toolName: BuiltInTool.SERVER_EXEC_SHELL_COMMAND
		});

		await tick();

		const text = container.textContent ?? '';

		expect(text).toContain('Let this command change files in ~/Projects/site?');
		expect(container.querySelector('[data-testid="outside-allow-once"]')?.textContent).toContain(
			'Allow once'
		);
		expect(container.querySelector('[data-testid="outside-allow-folder"]')?.textContent).toContain(
			'Always allow for this project'
		);
		expect(container.querySelector('[data-testid="permission-deny"]')?.textContent).toContain(
			'Reject'
		);
		expect(container.querySelector('[data-testid="outside-levels"]')).toBeNull();
		expect(document.activeElement?.getAttribute('data-testid')).toBe('permission-deny');
	});
});

describe('the card for a Mac with no fence', () => {
	it('asks the S13 question, offers Run once and Reject, and shows the settings line', async () => {
		const { container } = render(ChatMessageActionCardPermissionRequest, {
			command: 'ls',
			managed: true,
			onDecision: () => {},
			serverLabel: '',
			toolName: BuiltInTool.SERVER_EXEC_SHELL_COMMAND
		});

		await tick();

		expect(container.querySelector('[data-testid="unfenced-question"]')?.textContent).toBe(
			FENCE_UNFENCED_QUESTION
		);
		expect(container.querySelector('[data-testid="permission-allow-once"]')?.textContent).toContain(
			FENCE_UNFENCED_LABELS[0]
		);
		expect(container.querySelector('[data-testid="managed-note"]')?.textContent).toContain(
			fenceSettingsLine(false)
		);
		expect(container.querySelector('[data-testid="permission-deny"]')?.textContent).toContain(
			FENCE_UNFENCED_LABELS[1]
		);
	});
});

describe('the fence note', () => {
	function section(toolResult: string): AgenticSection {
		return {
			content: '',
			toolArgs: JSON.stringify({ command: 'touch /x' }),
			toolCallId: 'c1',
			toolName: BuiltInTool.SERVER_EXEC_SHELL_COMMAND,
			toolResult,
			type: AgenticSectionType.TOOL_CALL
		};
	}

	it('shows one line under the block when the fence refused part of the command', async () => {
		const { container } = render(ChatMessageToolCallBlockExecShellCommand, {
			isStreaming: false,
			open: false,
			section: section(`${fenceModelText('/x')}\n[exit code 1]`)
		});

		await tick();

		expect(container.querySelector('[data-testid="fence-note"]')?.textContent?.trim()).toBe(
			FENCE_NOTE
		);
	});

	it('shows nothing for an ordinary result', async () => {
		const { container } = render(ChatMessageToolCallBlockExecShellCommand, {
			isStreaming: false,
			open: false,
			section: section('hi\n[exit code 0]')
		});

		await tick();

		expect(container.querySelector('[data-testid="fence-note"]')).toBeNull();
	});
});
