import { tick } from 'svelte';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import McpConnectionLogs from '#lib/components/app/mcp/McpConnectionLogs.svelte';
import McpServerCardToolsList from '#lib/components/app/mcp/McpServerCard/McpServerCardToolsList.svelte';
import McpServerInfo from '#lib/components/app/mcp/McpServerInfo.svelte';
import type { MCPConnectionLog } from '#lib/types/index.ts';

/**
 * The fold chevron sits at the FAR RIGHT of its header, after the title (owner, 2026-12-08: "arrow after the title on the far right"), never before it.
 * Real geometry in the browser: the chevron's right edge is within a few px of its section's right edge, and its left edge is past the title's right edge.
 */
const NEAR = 24;

function geometry(root: HTMLElement) {
	const trigger = root.querySelector<HTMLElement>('[data-slot="collapsible-trigger"]');
	const chevron = trigger?.querySelector<SVGElement>('svg');
	const title = trigger?.querySelector<HTMLElement>('span');

	if (!trigger || !chevron || !title) throw new Error('no trigger, chevron or title');

	const t = trigger.getBoundingClientRect();
	const c = chevron.getBoundingClientRect();
	const w = title.getBoundingClientRect();

	return { chevronLeft: c.left, chevronRight: c.right, titleLeft: w.left, titleRight: w.right, triggerRight: t.right, trigger };
}

const logs: MCPConnectionLog[] = [{ level: 'info' as MCPConnectionLog['level'], message: 'connected', phase: 'connected' as MCPConnectionLog['phase'], timestamp: new Date() }];

const cases: [string, () => ReturnType<typeof render>][] = [
	['MCP connection log', () => render(McpConnectionLogs, { logs })],
	['MCP server instructions', () => render(McpServerInfo, { instructions: 'Use me carefully.' })],
	['MCP tools list', () => render(McpServerCardToolsList, { tools: [{ name: 'read_file' }] })]
];

describe('the fold chevron is at the far right of the header', () => {
	for (const [name, mount] of cases) {
		it(`${name}: after the title, within ${NEAR}px of the right edge, and it turns when opened`, async () => {
			const screen = mount();

			await tick();
			const g = geometry(screen.container as HTMLElement);

			expect(g.chevronLeft).toBeGreaterThan(g.titleRight);
			expect(g.triggerRight - g.chevronRight).toBeLessThanOrEqual(NEAR);
			expect(g.trigger.getAttribute('aria-expanded')).toBe('false');
			g.trigger.click();
			await tick();
			expect(g.trigger.getAttribute('aria-expanded')).toBe('true');
			expect(g.trigger.getAttribute('data-state')).toBe('open');
		});
	}
});
