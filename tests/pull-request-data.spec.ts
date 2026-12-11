import { describe, expect, it } from "vitest";
import {
  type ApiReview,
  latestApprovals,
  parseJsonList,
  toFileChange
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
    ["copied", "modified"]
  ])("el estado %s de GitHub es %s", (status, expected) => {
    expect(toFileChange({ filename: "src/a.ts", status })).toEqual({ path: "src/a.ts", status: expected });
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
