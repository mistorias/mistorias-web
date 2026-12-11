import { describe, expect, it } from "vitest";
import {
  type PolicyInput,
  evaluateMergePolicy,
  displayLogin,
  globToRegExp,
  maskApprovers,
  maskLogin,
  matchesAny,
  requireApproval
} from "../src/lib/release/merge-policy";
import type { Commit } from "../src/lib/release/version-bump";

const CONFIG = {
  protectedPatterns: [".github/**", "CLAUDE.md", "public/_headers", "src/layouts/BaseLayout.astro", "src/lib/**/*-gate.ts"],
  minorWhenAddedPatterns: ["src/pages/**", "src/components/**"]
};

const commit = (subject: string, paths: string[], body = "", hash = "aaaaaaa1111"): Commit => ({
  hash,
  subject,
  body,
  paths
});

function input(overrides: Partial<PolicyInput> = {}): PolicyInput {
  const commits = overrides.commits ?? [commit("fix: foco visible", ["src/styles/base.css"])];
  return {
    author: "mistorias-bot[bot]",
    botLogins: ["mistorias-bot[bot]"],
    title: "fix: foco visible",
    commits,
    commitAuthors: commits.map(() => "mistorias-bot[bot]"),
    files: [{ path: "src/styles/base.css", status: "modified" }],
    linkedIssueTypes: ["Bug"],
    approvals: [],
    approvers: ["peterpan"],
    headSha: "head1",
    config: CONFIG,
    ...overrides
  };
}

describe("maskLogin", () => {
  it("deja las dos primeras letras y la última, y en medio siempre tres asteriscos", () => {
    expect(maskLogin("peterpan")).toBe("pe***n");
    expect(maskLogin("abcd")).toBe("ab***d");
    expect(maskLogin("ana")).toBe("an***a");
  });

  it("con dos letras o menos solo deja la última, para no mostrar el login entero", () => {
    expect(maskLogin("gc")).toBe("***c");
    expect(maskLogin("x")).toBe("***x");
  });
});

describe("displayLogin", () => {
  it("enmascara a quien está en la lista y deja tal cual a quien no", () => {
    expect(displayLogin("peterpan", ["peterpan"])).toBe("pe***n");
    expect(displayLogin("intrusa", ["peterpan"])).toBe("intrusa");
  });
});

describe("maskApprovers", () => {
  it("enmascara el login que viene dentro de la URL de un error de la API", () => {
    expect(maskApprovers("GitHub respondió 404 a /repos/o/r/collaborators/peterpan/permission", ["peterpan"])).toBe(
      "GitHub respondió 404 a /repos/o/r/collaborators/pe***n/permission"
    );
  });

  it("enmascara cada aparición y a cada persona de la lista", () => {
    expect(maskApprovers("peterpan y robinhood; otra vez peterpan", ["peterpan", "robinhood"])).toBe(
      "pe***n y ro***d; otra vez pe***n"
    );
  });

  it("no toca un texto sin logins de la lista", () => {
    expect(maskApprovers("intrusa aprobó", ["peterpan"])).toBe("intrusa aprobó");
  });
});

describe("globToRegExp", () => {
  it("** cruza carpetas y * no", () => {
    expect(matchesAny(".github/workflows/ci.yml", [".github/**"])).toBe(true);
    expect(matchesAny("src/lib/a/b-gate.ts", ["src/lib/**/*-gate.ts"])).toBe(true);
    expect(matchesAny("src/lib/a/b/c-gate.ts", ["src/lib/*/*-gate.ts"])).toBe(false);
    expect(matchesAny("CLAUDE.md", ["CLAUDE.md"])).toBe(true);
  });

  it("el punto y otros caracteres especiales son literales", () => {
    expect(globToRegExp("a.b").test("aXb")).toBe(false);
    expect(globToRegExp("a+b").test("a+b")).toBe(true);
  });

  it("el patrón debe coincidir con la ruta completa", () => {
    expect(matchesAny("docs/CLAUDE.md", ["CLAUDE.md"])).toBe(false);
    expect(matchesAny("CLAUDE.md.bak", ["CLAUDE.md"])).toBe(false);
  });
});

describe("evaluateMergePolicy: quién", () => {
  it("no opina sobre un PR que no es del bot", () => {
    const result = evaluateMergePolicy(input({ author: "peterpan" }));

    expect(result).toMatchObject({ evaluated: false, pass: true, needsHuman: false });
  });

  it("un fix del bot sin rutas protegidas se fusiona solo", () => {
    const result = evaluateMergePolicy(input());

    expect(result).toMatchObject({ evaluated: true, bump: "patch", needsHuman: false, pass: true });
    expect(result.reasons).toEqual([]);
  });

  it("un commit de una persona en la rama pide revisión humana", () => {
    const commits = [commit("fix: a", ["src/a.ts"]), commit("fix: b", ["src/b.ts"], "", "bbbbbbb2222")];
    const result = evaluateMergePolicy(input({ commits, commitAuthors: ["mistorias-bot[bot]", "peterpan"] }));

    expect(result.pass).toBe(false);
    expect(result.reasons).toContain(
      "El commit bbbbbbb lo escribió peterpan, y solo se aceptan commits de mistorias-bot[bot]."
    );
    expect(result.reasons.filter((reason) => reason.startsWith("El commit"))).toHaveLength(1);
  });

  it("un commit sin autor que GitHub reconozca pide revisión humana y se explica", () => {
    const result = evaluateMergePolicy(input({ commitAuthors: [null] }));

    expect(result.needsHuman).toBe(true);
    expect(result.reasons).toContain("El commit aaaaaaa no tiene un autor que GitHub reconozca: no se sabe si es del bot.");
  });

  it("el commit de github-actions[bot] se nombra, porque no es el App", () => {
    const result = evaluateMergePolicy(input({ commitAuthors: ["github-actions[bot]"] }));

    expect(result.reasons).toContain(
      "El commit aaaaaaa lo escribió github-actions[bot], y solo se aceptan commits de mistorias-bot[bot]."
    );
  });

});

describe("evaluateMergePolicy: la subida", () => {
  it.each([
    ["none", "docs: aclarar el ADR", ["docs/adr/0001.md"], true],
    ["patch", "fix: foco visible", ["src/styles/base.css"], false],
    ["minor", "feat: cuadro de diálogo", ["src/styles/base.css"], true],
    ["major", "feat!: cambia las rutas", ["src/lib/routes.ts"], true]
  ])("%s: %s", (bump, subject, paths, needsHuman) => {
    const commits = [commit(subject, paths)];
    const files = paths.map((path) => ({ path, status: "modified" as const }));
    const result = evaluateMergePolicy(input({ title: subject, commits, files }));

    expect(result.bump).toBe(bump);
    expect(result.needsHuman).toBe(needsHuman);
    expect(result.pass).toBe(!needsHuman);
  });

  it("un cambio que no llega a los lectores pide a una persona, y lo dice", () => {
    const commits = [commit("test: más casos", ["tests/routes.spec.ts"])];
    const files = [{ path: "tests/routes.spec.ts", status: "modified" as const }];
    const result = evaluateMergePolicy(input({ title: "test: más casos", commits, files }));

    expect(result.bump).toBe("none");
    expect(result.pass).toBe(false);
    expect(result.reasons[0]).toContain("La subida es none");
  });

  it("borrar una prueba pide a una persona aunque el título diga fix", () => {
    const commits = [commit("fix: limpiar pruebas", ["tests/routes.spec.ts"])];
    const files = [{ path: "tests/routes.spec.ts", status: "removed" as const }];

    expect(evaluateMergePolicy(input({ title: "fix: limpiar pruebas", commits, files })).pass).toBe(false);
  });

  it("un título docs que toca código sigue siendo none y pide a una persona", () => {
    const commits = [commit("docs: aclarar", ["src/pages/index.astro"])];
    const files = [{ path: "src/pages/index.astro", status: "modified" as const }];

    expect(evaluateMergePolicy(input({ title: "docs: aclarar", commits, files })).pass).toBe(false);
  });

  it("toma la mayor entre el título y los commits", () => {
    const commits = [commit("fix: a", ["src/a.ts"])];
    const result = evaluateMergePolicy(input({ title: "feat: algo nuevo", commits }));

    expect(result.bump).toBe("minor");
  });

  it("un issue de tipo Feature sube a minor aunque el bot lo llame fix", () => {
    const result = evaluateMergePolicy(input({ linkedIssueTypes: ["Feature"] }));

    expect(result.bump).toBe("minor");
    expect(result.pass).toBe(false);
  });

  it("un archivo nuevo en src/pages o src/components sube a minor aunque se llame fix", () => {
    const files = [{ path: "src/components/Dialogo.astro", status: "added" as const }];

    expect(evaluateMergePolicy(input({ files })).bump).toBe("minor");
  });

  it("modificar un componente existente no lo sube", () => {
    const files = [{ path: "src/components/Dialogo.astro", status: "modified" as const }];

    expect(evaluateMergePolicy(input({ files })).bump).toBe("patch");
  });

  it("un título que no es Conventional Commits pide a una persona", () => {
    const result = evaluateMergePolicy(input({ title: "Arreglo el foco" }));

    expect(result.bump).toBe("major");
    expect(result.reasons[0]).toContain("no sigue Conventional Commits");
  });

  it("un commit no convencional también", () => {
    const commits = [commit("arreglo", ["src/a.ts"])];

    expect(evaluateMergePolicy(input({ commits })).pass).toBe(false);
  });
});

describe("evaluateMergePolicy: rutas protegidas", () => {
  it.each([
    [".github/workflows/ci.yml"],
    ["CLAUDE.md"],
    ["public/_headers"],
    ["src/layouts/BaseLayout.astro"],
    ["src/lib/assets/inline-svg-gate.ts"]
  ])("%s exige aprobación aunque sea un fix", (filePath) => {
    const files = [{ path: filePath, status: "modified" as const }];
    const result = evaluateMergePolicy(input({ files }));

    expect(result.protectedPaths).toEqual([filePath]);
    expect(result.pass).toBe(false);
  });

  it("una ruta parecida pero no protegida no cuenta", () => {
    const files = [{ path: "docs/CLAUDE.md", status: "modified" as const }];

    expect(evaluateMergePolicy(input({ files })).protectedPaths).toEqual([]);
  });
});

describe("evaluateMergePolicy: la aprobación", () => {
  const minor = () => input({ title: "feat: nuevo", commits: [commit("feat: nuevo", ["src/a.ts"])] });
  const approval = (overrides = {}) => ({
    login: "peterpan",
    userType: "User",
    association: "OWNER",
    permission: "admin",
    commitId: "head1",
    ...overrides
  });
  const evaluate = (approvals: ReturnType<typeof approval>[], approvers = ["peterpan"]) =>
    evaluateMergePolicy({ ...minor(), approvers, approvals });

  it("la aprobación de un aprobador autorizado sobre el último commit lo deja pasar", () => {
    expect(evaluate([approval()])).toMatchObject({ needsHuman: true, approved: true, pass: true });
  });

  it("escritura o mantenimiento también valen, si la persona está en la lista", () => {
    for (const permission of ["write", "maintain"]) {
      expect(evaluate([approval({ permission })]).pass).toBe(true);
    }
  });

  it("quien no está en la lista no aprueba, aunque sea administrador", () => {
    const result = evaluate([approval({ login: "intrusa", permission: "admin" })]);

    expect(result.pass).toBe(false);
    expect(result.reasons).toContain("intrusa aprobó, pero no está entre quienes pueden aprobar (pe***n).");
  });

  it("una cuenta de tipo Bot no aprueba, aunque esté en la lista", () => {
    const result = evaluate([approval({ userType: "Bot" })], ["peterpan"]);

    expect(result.pass).toBe(false);
    expect(result.reasons).toContain("pe***n aprobó, pero es una cuenta de tipo Bot y solo aprueban personas.");
  });

  it("sin permiso de escritura en el repositorio no aprueba, aunque esté en la lista", () => {
    for (const permission of ["triage", "read", "none"]) {
      const result = evaluate([approval({ permission })]);

      expect(result.pass).toBe(false);
      expect(result.reasons).toContain(
        `pe***n aprobó, pero no tiene permiso de escritura en el repositorio (tiene ${permission}).`
      );
    }
  });

  it("la asociación de la reseña no cuenta: lo que decide es la lista", () => {
    expect(evaluate([approval({ association: "NONE" })]).pass).toBe(true);
    expect(evaluate([approval({ association: "OWNER", login: "otra" })]).pass).toBe(false);
  });

  it("una aprobación sobre un commit anterior no vale y dice cuál", () => {
    const result = evaluate([approval({ commitId: "head0abcdef" })]);

    expect(result.pass).toBe(false);
    expect(result.reasons).toContain("Falta la aprobación de una persona autorizada sobre el último commit (head1).");
    expect(result.reasons).toContain("pe***n aprobó, pero sobre el commit head0ab y no sobre el último (head1).");
  });

  it("sin aprobaciones, dice quiénes pueden darla", () => {
    const result = evaluate([], ["peterpan", "ana"]);

    expect(result.reasons).toContain("Nadie ha aprobado todavía. Pueden aprobar: pe***n, an***a.");
  });

  it("sin lista de aprobadores, nadie aprueba y se explica cómo configurarla", () => {
    const result = evaluate([approval()], []);

    expect(result.pass).toBe(false);
    expect(result.reasons).toContain("No hay aprobadores definidos: falta el secreto POLICY_APPROVERS.");
  });

  it("el bot no se aprueba a sí mismo", () => {
    const result = evaluateMergePolicy({
      ...minor(),
      approvers: ["mistorias-bot[bot]"],
      approvals: [approval({ login: "mistorias-bot[bot]" })]
    });

    expect(result.pass).toBe(false);
  });

  it("sin motivos para pedirla, no hace falta aprobación y no se pide", () => {
    const result = evaluateMergePolicy(input());

    expect(result.approved).toBe(false);
    expect(result.pass).toBe(true);
  });
});

describe("evaluateMergePolicy: rollback", () => {
  const original = commit("feat: cuadro de diálogo", ["src/components/Dialogo.astro"], "", "aaaaaaa1111");
  const rollback = (body: string) => commit("revert: quitar el cuadro de diálogo", ["src/components/Dialogo.astro"], body, "bbbbbbb2222");
  const run = (revertBody: string, lookup?: (hash: string) => Commit | undefined) =>
    evaluateMergePolicy(
      input({
        title: "revert: quitar el cuadro de diálogo",
        commits: [rollback(revertBody)],
        files: [{ path: "src/components/Dialogo.astro", status: "removed" }],
        linkedIssueTypes: [],
        lookup
      })
    );
  const published = (hash: string) => (original.hash.startsWith(hash) ? original : undefined);

  it("el rollback de una funcionalidad es major y espera aprobación", () => {
    const result = run("This reverts commit aaaaaaa1111.", published);

    expect(result).toMatchObject({ bump: "major", pass: false });
  });

  it("el rollback de una corrección se fusiona solo", () => {
    const fix = commit("fix: foco", ["src/styles/base.css"], "", "ccccccc3333");
    const result = run("This reverts commit ccccccc3333.", (hash) => (fix.hash.startsWith(hash) ? fix : undefined));

    expect(result).toMatchObject({ bump: "patch", pass: true });
  });

  it("un revert que no dice qué revierte pide a una persona", () => {
    const result = run("");

    expect(result.pass).toBe(false);
    expect(result.reasons.some((reason) => reason.includes("revierte un commit que no se encontró"))).toBe(true);
  });

  it("un revert cuyo original no se encuentra pide a una persona", () => {
    expect(run("This reverts commit ddddddd4444.", published).pass).toBe(false);
  });

  it("un revert que solo toca documentación no necesita encontrar el original, pero lo revisa una persona por ser none", () => {
    const docs = commit("revert: quitar nota", ["docs/a.md"], "", "eeeeeee5555");
    const result = evaluateMergePolicy(
      input({ title: "revert: quitar nota", commits: [docs], files: [{ path: "docs/a.md", status: "modified" }] })
    );

    expect(result).toMatchObject({ bump: "none", pass: false });
    expect(result.reasons.some((reason) => reason.includes("revierte un commit que no se encontró"))).toBe(false);
  });
});

describe("requireApproval: cuando la política no puede leer el PR", () => {
  const motivo = "Falta la variable CONTENT_BOT_LOGIN.";
  const approval = { login: "peterpan", userType: "User", association: "MEMBER", permission: "write", commitId: "head1" };
  const base = { botLogins: [], approvals: [], approvers: ["peterpan"], headSha: "head1" };

  it("sin aprobación queda en rojo, con el motivo y lo que falta", () => {
    const result = requireApproval(base, motivo);

    expect(result).toMatchObject({ evaluated: true, needsHuman: true, approved: false, pass: false });
    expect(result.reasons).toEqual([
      motivo,
      "Falta la aprobación de una persona autorizada sobre el último commit (head1).",
      "Nadie ha aprobado todavía. Pueden aprobar: pe***n."
    ]);
  });

  it("una aprobación válida lo destraba, y el motivo sigue a la vista", () => {
    const result = requireApproval({ ...base, approvals: [approval] }, motivo);

    expect(result).toMatchObject({ needsHuman: true, approved: true, pass: true, reasons: [motivo] });
  });

  it("aplica las mismas condiciones que cualquier aprobación", () => {
    const result = requireApproval({ ...base, approvals: [{ ...approval, commitId: "head0abcdef" }] }, motivo);

    expect(result.pass).toBe(false);
    expect(result.reasons).toContain("pe***n aprobó, pero sobre el commit head0ab y no sobre el último (head1).");
  });

  it("el bot no se aprueba a sí mismo, aunque esté en la lista", () => {
    const bot = "mistorias-bot[bot]";
    const result = requireApproval(
      { botLogins: [bot], approvers: [bot], headSha: "head1", approvals: [{ ...approval, login: bot }] },
      motivo
    );

    expect(result.pass).toBe(false);
  });

  it("como no se pudo leer la subida, la trata como major y sin rutas leídas", () => {
    expect(requireApproval(base, motivo)).toMatchObject({ bump: "major", protectedPaths: [] });
  });
});
