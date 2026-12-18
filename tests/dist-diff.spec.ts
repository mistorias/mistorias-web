import { describe, expect, it } from "vitest";
import { diffManifests, hasChanges } from "../src/lib/release/dist-diff";

describe("diffManifests", () => {
  it("dos builds iguales no tienen diferencias", () => {
    const manifest = { "index.html": "aaa", "historias/index.html": "bbb" };

    const diff = diffManifests(manifest, { ...manifest });

    expect(diff).toEqual({ added: [], removed: [], changed: [] });
    expect(hasChanges(diff)).toBe(false);
  });

  it("separa lo agregado, lo quitado y lo que cambió de contenido", () => {
    const base = { "index.html": "aaa", "acerca/index.html": "bbb", "404.html": "ccc" };
    const head = { "index.html": "zzz", "404.html": "ccc", "temas/index.html": "ddd" };

    const diff = diffManifests(base, head);

    expect(diff).toEqual({
      added: ["temas/index.html"],
      removed: ["acerca/index.html"],
      changed: ["index.html"]
    });
    expect(hasChanges(diff)).toBe(true);
  });

  it("ordena cada lista, para que el reporte no dependa del orden en que se leyó el disco", () => {
    const base = { "y.html": "1", "b.html": "2", "q.html": "3", "p.html": "4" };
    const head = { "z.html": "1", "a.html": "2", "q.html": "x", "p.html": "y" };

    const diff = diffManifests(base, head);

    expect(diff).toEqual({
      added: ["a.html", "z.html"],
      removed: ["b.html", "y.html"],
      changed: ["p.html", "q.html"]
    });
  });

  it("basta un solo archivo distinto para que haya cambios", () => {
    expect(hasChanges({ added: [], removed: ["x.html"], changed: [] })).toBe(true);
    expect(hasChanges({ added: [], removed: [], changed: ["x.html"] })).toBe(true);
    expect(hasChanges({ added: ["x.html"], removed: [], changed: [] })).toBe(true);
  });
});
