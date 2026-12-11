import { describe, expect, it } from "vitest";
import { type BranchRule, isRequiredStatusCheck } from "../src/lib/release/required-check";

const requiredChecks = (...contexts: string[]): BranchRule => ({
  type: "required_status_checks",
  parameters: { required_status_checks: contexts.map((context) => ({ context })) }
});

describe("isRequiredStatusCheck", () => {
  it("encuentra el check entre los requeridos de la rama", () => {
    expect(isRequiredStatusCheck([{ type: "pull_request" }, requiredChecks("verificar", "politica-semver")], "politica-semver")).toBe(true);
  });

  it("sin la regla de checks requeridos, no está", () => {
    expect(isRequiredStatusCheck([{ type: "pull_request" }, { type: "non_fast_forward" }], "politica-semver")).toBe(false);
  });

  it("si la regla no lo nombra, no está", () => {
    expect(isRequiredStatusCheck([requiredChecks("verificar")], "politica-semver")).toBe(false);
  });

  it("el nombre tiene que coincidir entero: el de un workflow reutilizado es otro", () => {
    expect(isRequiredStatusCheck([requiredChecks("politica-semver / politica-semver")], "politica-semver")).toBe(false);
    expect(isRequiredStatusCheck([requiredChecks("politica-semver-viejo")], "politica-semver")).toBe(false);
  });

  it("vale si cualquiera de los rulesets que aplican a la rama lo exige", () => {
    expect(isRequiredStatusCheck([requiredChecks("verificar"), requiredChecks("politica-semver")], "politica-semver")).toBe(true);
  });

  it("una regla de checks sin parámetros no exige nada", () => {
    expect(isRequiredStatusCheck([{ type: "required_status_checks" }], "politica-semver")).toBe(false);
  });
});
