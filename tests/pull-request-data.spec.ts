import { describe, expect, it } from "vitest";
import {
  type ApiReview,
  latestApprovals,
  latestCiRun,
  parseDistComparison,
  parseJsonList,
  parseMutationComparison,
  toComparison,
  toFileChange,
  touchedPaths
} from "../src/lib/release/pull-request-data";

const review = (login: string | null, state: string, commitId = "c1", association = "OWNER", type = "User"): ApiReview => ({
  user: login === null ? null : { login, type },
  state,
  author_association: association,
  commit_id: commitId
});

describe("toFileChange", () => {
  it.each([
    ["added", "added"],
    ["removed", "removed"],
    ["renamed", "renamed"],
    ["modified", "modified"],
    ["changed", "modified"],
    ["copied", "added"]
  ])("el estado %s de GitHub es %s", (status, expected) => {
    expect(toFileChange({ filename: "src/a.ts", status })).toEqual({ path: "src/a.ts", status: expected });
  });

  it("un archivo renombrado conserva la ruta que tenía", () => {
    expect(toFileChange({ filename: "src/b.ts", status: "renamed", previous_filename: "src/a.ts" })).toEqual({
      path: "src/b.ts",
      status: "renamed",
      previousPath: "src/a.ts"
    });
  });
});

describe("touchedPaths", () => {
  it("un renombrado toca dos rutas: la que deja y la que estrena", () => {
    expect(
      touchedPaths([
        { filename: "src/b.ts", status: "renamed", previous_filename: "src/a.ts" },
        { filename: "src/c.ts", status: "modified" }
      ])
    ).toEqual(["src/b.ts", "src/a.ts", "src/c.ts"]);
  });
});

describe("latestApprovals", () => {
  it("devuelve la aprobación con su asociación y su commit", () => {
    expect(latestApprovals([review("ana", "APPROVED", "c9", "MEMBER")])).toEqual([
      { login: "ana", userType: "User", association: "MEMBER", commitId: "c9" }
    ]);
  });

  it("pedir cambios después de aprobar anula la aprobación", () => {
    expect(latestApprovals([review("ana", "APPROVED"), review("ana", "CHANGES_REQUESTED")])).toEqual([]);
  });

  it("descartar una aprobación la anula", () => {
    expect(latestApprovals([review("ana", "APPROVED"), review("ana", "DISMISSED")])).toEqual([]);
  });

  it("aprobar después de pedir cambios vale, con el commit más reciente", () => {
    const result = latestApprovals([review("ana", "CHANGES_REQUESTED", "c1"), review("ana", "APPROVED", "c2")]);

    expect(result).toEqual([{ login: "ana", userType: "User", association: "OWNER", commitId: "c2" }]);
  });

  it("un comentario o una reseña pendiente no cambian el estado de nadie", () => {
    const result = latestApprovals([review("ana", "APPROVED"), review("ana", "COMMENTED"), review("ana", "PENDING")]);

    expect(result).toHaveLength(1);
  });

  it("cada persona cuenta por separado y se ignoran las cuentas borradas", () => {
    const result = latestApprovals([review("ana", "APPROVED"), review("beto", "CHANGES_REQUESTED"), review(null, "APPROVED")]);

    expect(result.map((approval) => approval.login)).toEqual(["ana"]);
  });
});

describe("parseJsonList", () => {
  it("sin valor no hay lista", () => {
    expect(parseJsonList(undefined)).toBeUndefined();
    expect(parseJsonList("")).toBeUndefined();
    expect(parseJsonList("  ")).toBeUndefined();
  });

  it("lee un arreglo de textos", () => {
    expect(parseJsonList('[".github/**", "CLAUDE.md"]')).toEqual([".github/**", "CLAUDE.md"]);
  });

  it("rechaza lo que no es un arreglo de textos", () => {
    expect(() => parseJsonList('{"a":1}')).toThrowError("Se esperaba un arreglo JSON de textos.");
    expect(() => parseJsonList("[1, 2]")).toThrowError("Se esperaba un arreglo JSON de textos.");
  });
});

describe("latestCiRun", () => {
  const run = (id: number, path: string, status = "completed") => ({ id, path, status });

  it("elige la corrida más reciente del workflow de verificación", () => {
    const runs = [run(3, ".github/workflows/ci.yml"), run(9, ".github/workflows/otro.yml"), run(7, ".github/workflows/ci.yml")];
    expect(latestCiRun(runs, ".github/workflows/ci.yml")).toEqual(run(7, ".github/workflows/ci.yml"));
    expect(latestCiRun([run(7, ".github/workflows/ci.yml"), run(3, ".github/workflows/ci.yml")], ".github/workflows/ci.yml")?.id).toBe(7);
  });

  it("sin corridas de ese workflow no hay ninguna", () => {
    expect(latestCiRun([run(1, ".github/workflows/otro.yml")], ".github/workflows/ci.yml")).toBeUndefined();
  });
});

describe("toComparison", () => {
  const parse = (raw: unknown) => ({ seen: raw });

  it("mientras la verificación no termina, la comparación está pendiente", () => {
    expect(toComparison(false, undefined, parse)).toEqual({ state: "pending" });
    expect(toComparison(false, { a: 1 }, parse)).toEqual({ state: "pending" });
  });

  it("terminada sin artefacto, falta", () => {
    expect(toComparison(true, undefined, parse)).toEqual({ state: "missing" });
  });

  it("terminada con artefacto, trae lo que se leyó de él", () => {
    expect(toComparison(true, { a: 1 }, parse)).toEqual({ state: "done", value: { seen: { a: 1 } } });
  });
});

describe("parseDistComparison", () => {
  it("lee si lo publicado difiere", () => {
    expect(parseDistComparison({ differs: true, added: ["a.html"], removed: ["b.html", "c.html"], changed: ["d.html"] })).toEqual({
      differs: true,
      changedFiles: 4
    });
    expect(parseDistComparison({ differs: false, added: [], removed: [], changed: [] })).toEqual({ differs: false, changedFiles: 0 });
  });

  it("rechaza todo lo que no tenga exactamente esa forma: el artefacto lo produce código del PR", () => {
    for (const raw of [null, "texto", {}, { differs: "no", added: [], removed: [], changed: [] }, { differs: false, added: [1], removed: [], changed: [] }, { differs: false, added: [], removed: [] }]) {
      expect(() => parseDistComparison(raw)).toThrow("dist-comparison");
    }
  });
});

describe("parseMutationComparison", () => {
  it("lee si aplica y el veredicto", () => {
    expect(parseMutationComparison({ applies: true, files: ["src/a.ts"], base: 80, head: 90, verdict: "kept" })).toEqual({
      applies: true,
      verdict: "kept"
    });
    expect(parseMutationComparison({ applies: false, reason: "not-tests-only" })).toEqual({ applies: false });
  });

  it("rechaza un veredicto desconocido o una forma distinta", () => {
    for (const raw of [null, {}, { applies: "sí" }, { applies: true, verdict: "mejor" }, { applies: true }, { applies: false }, { applies: true, reason: "x" }, { applies: false, verdict: "kept" }]) {
      expect(() => parseMutationComparison(raw)).toThrow("mutation-comparison");
    }
  });
});
