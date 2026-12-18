/** The tools a client offers, by name. A registry is made per run (no module-level state); the ports it holds are the client's. */
import type { JsonObject } from '../json.js';
import { needFor, refusalText } from './refusal.js';
import type { ClientPorts, PolicyGroup, ToolContext, ToolExecutor, ToolOutput } from './types.js';

/** What the caller knows of one call; the registry adds the ports. */
export type CallContext = Omit<ToolContext, keyof ClientPorts>;

export class ToolRegistry {
	private readonly executors = new Map<string, ToolExecutor>();

	constructor(private readonly ports: ClientPorts = {}) {}

	register(executor: ToolExecutor): this {
		if (this.executors.has(executor.name)) throw new Error(`the tool ${executor.name} is registered twice`);

		this.executors.set(executor.name, executor);

		return this;
	}

	registerAll(executors: readonly ToolExecutor[]): this {
		for (const executor of executors) this.register(executor);

		return this;
	}

	get(name: string): ToolExecutor | undefined {
		return this.executors.get(name);
	}

	names(): string[] {
		return [...this.executors.keys()];
	}

	byGroup(group: PolicyGroup): ToolExecutor[] {
		return [...this.executors.values()].filter((e) => e.group === group);
	}

	/** The refusal for a tool whose port this client did not give (naming the port that is actually missing), or null when the tool can run here. */
	refusal(name: string): string | null {
		const executor = this.executors.get(name);

		if (!executor) return null;

		if (executor.needsPage && !this.ports.page) return refusalText(name, 'the page');

		if (executor.needsDesktop && !this.ports.desktop) return refusalText(name, 'the desktop app');

		return null;
	}

	/** Runs one call. A tool that needs a port this client does not have is refused here, and its code never runs. */
	async run(name: string, args: JsonObject, ctx: CallContext): Promise<ToolOutput> {
		const executor = this.executors.get(name);

		if (!executor) return { content: refusalText(name, needFor(name)), isError: true };

		const refused = this.refusal(name);

		if (refused !== null) return { content: refused, isError: true };

		return executor.execute(args, { ...ctx, desktop: this.ports.desktop, page: this.ports.page });
	}
}
