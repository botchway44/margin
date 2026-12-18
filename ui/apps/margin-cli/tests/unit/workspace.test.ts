// `ensureProject` names the same project the store would: the store collapses runs of whitespace in a project name, so the name is compared the same way.
import { describe, expect, it } from "vitest";
import type { JsonValue } from "../../src/json.js";
import { StoreClient } from "../../src/store-client.js";
import { ensureProject } from "../../src/workspace.js";

/** A store that keeps projects in memory and cleans names as the real one does. */
class FakeStore extends StoreClient {
  readonly projects: { id: string; name: string }[] = [];

  constructor() {
    super("http://127.0.0.1:59999");
  }

  override async call(): Promise<JsonValue> {
    return { workspaces: this.projects.map((p) => ({ id: p.id, name: p.name })) };
  }

  override async createProject(name: string): Promise<string> {
    const id = `p${this.projects.length + 1}`;

    this.projects.push({ id, name: name.split(/\s+/).filter(Boolean).join(" ") });

    return id;
  }
}

describe("ensureProject", () => {
  it("returns the same project for a name with double, leading or trailing spaces, however often it is called", async () => {
    const store = new FakeStore();
    const ids = [await ensureProject(store, "q  1"), await ensureProject(store, "q  1"), await ensureProject(store, " q 1 "), await ensureProject(store, "q\t1")];

    expect(new Set(ids).size).toBe(1);
    expect(store.projects).toHaveLength(1);
  });

  it("keeps names that differ apart", async () => {
    const store = new FakeStore();

    expect(await ensureProject(store, "a b")).not.toBe(await ensureProject(store, "ab"));
  });
});
