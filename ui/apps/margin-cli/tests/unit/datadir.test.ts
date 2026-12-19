import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { dataDir, readUiToken } from "../../src/datadir.js";

function tempHome(): string {
  return mkdtempSync(join(tmpdir(), "margin-datadir-"));
}

describe("dataDir", () => {
  it("MARGIN_DATA_DIR (non-empty) wins, even when ~/.margin exists", () => {
    const home = tempHome();
    try {
      mkdirSync(join(home, ".margin"));
      expect(dataDir(home, { MARGIN_DATA_DIR: "/tmp/throwaway" })).toBe("/tmp/throwaway");
      expect(dataDir(home, { MARGIN_DATA_DIR: "" })).toBe(join(home, ".margin"));
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("uses ~/.margin when it is present", () => {
    const home = tempHome();
    try {
      mkdirSync(join(home, ".margin"));
      expect(dataDir(home, {})).toBe(join(home, ".margin"));
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("uses ~/.llama-ui-lab only when ~/.margin is missing", () => {
    const home = tempHome();
    try {
      mkdirSync(join(home, ".llama-ui-lab"));
      expect(dataDir(home, {})).toBe(join(home, ".llama-ui-lab"));
      mkdirSync(join(home, ".margin"));
      expect(dataDir(home, {})).toBe(join(home, ".margin"));
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("neither exists: ~/.margin (the app makes it when it first needs it)", () => {
    const home = tempHome();
    try {
      expect(dataDir(home, {})).toBe(join(home, ".margin"));
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("readUiToken", () => {
  it("a 0600 file returns its trimmed text", () => {
    const dir = tempHome();
    try {
      const file = join(dir, "ui-token");
      writeFileSync(file, "  tok-abc-123\n", { mode: 0o600 });
      chmodSync(file, 0o600);
      expect(readUiToken(dir)).toBe("tok-abc-123");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("missing file -> null", () => {
    const dir = tempHome();
    try {
      expect(readUiToken(dir)).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("empty file -> null", () => {
    const dir = tempHome();
    try {
      const file = join(dir, "ui-token");
      writeFileSync(file, "", { mode: 0o600 });
      chmodSync(file, 0o600);
      expect(readUiToken(dir)).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("mode 0644 -> null (anyone can read it)", () => {
    const dir = tempHome();
    try {
      const file = join(dir, "ui-token");
      writeFileSync(file, "tok\n", { mode: 0o600 });
      chmodSync(file, 0o644);
      expect(readUiToken(dir)).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("mode 0640 -> null (group can read it)", () => {
    const dir = tempHome();
    try {
      const file = join(dir, "ui-token");
      writeFileSync(file, "tok\n", { mode: 0o600 });
      chmodSync(file, 0o640);
      expect(readUiToken(dir)).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a symlink to a good file -> null", () => {
    const dir = tempHome();
    try {
      const real = join(dir, "real-token");
      writeFileSync(real, "tok\n", { mode: 0o600 });
      chmodSync(real, 0o600);
      symlinkSync(real, join(dir, "ui-token"));
      expect(readUiToken(dir)).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
