import { buildComputerToolDefinitions, COMPUTER_TOOLS, formatComputerReply, SCREEN_NOTE, toComputerRequest } from '#lib/utils/computer-tool.ts';
import { describe, expect, it } from 'vitest';

describe('computer tools', () => {
	it('defines every tool name once', () => {
		expect(buildComputerToolDefinitions().map((d) => d.function.name).sort()).toEqual([...COMPUTER_TOOLS].sort());
	});

	it('needs an app for everything except listing apps and a full-screen look', () => {
		expect(toComputerRequest('computer_apps', {})).toEqual({ action: 'apps', args: {} });
		expect(toComputerRequest('computer_snapshot', {})).toHaveProperty('error');
		expect(toComputerRequest('computer_screenshot', { full_screen: true })).toEqual({ action: 'screenshot', args: { app: '', fullScreen: true } });
		expect(toComputerRequest('computer_open', { app: ' Word ' })).toEqual({ action: 'open', args: { app: 'Word' } });
	});

	it('a click needs a ref or a point', () => {
		expect(toComputerRequest('computer_click', { app: 'Word' })).toHaveProperty('error');
		expect(toComputerRequest('computer_click', { app: 'Word', ref: 3 })).toMatchObject({ action: 'click', args: { ref: 3, button: 'left', count: 1 } });
		expect(toComputerRequest('computer_click', { app: 'Word', x: 5, y: 6, button: 'right' })).toMatchObject({ args: { x: 5, y: 6, button: 'right' } });
	});

	it('marks what was read from the screen as data and puts a screenshot on a line of its own', () => {
		const snap = formatComputerReply('computer_snapshot', { app: 'Word', items: ['[1] Button "Bold" @10,10'], windows: ['Doc1'] });

		expect(snap.startsWith(SCREEN_NOTE)).toBe(true);
		expect(snap).toContain('[1] Button "Bold"');
		const shot = formatComputerReply('computer_screenshot', { pixelsHigh: 600, pixelsWide: 800, png: 'AAAA' });

		expect(shot.split('\n').includes('data:image/png;base64,AAAA')).toBe(true);
	});
});
