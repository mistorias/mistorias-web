import { describe, expect, it } from "vitest";
import {
  compareMutation,
  mutationScore,
  onlyTestsChanged,
  sourceFilesReachedBy
} from "../src/lib/release/mutation-comparison";

describe("onlyTestsChanged", () => {
  it("es cierto cuando todo lo que cambia vive en tests/", () => {
    expect(onlyTestsChanged(["tests/a.spec.ts", "tests/support/b.ts", "tests/fixtures/c.json"])).toBe(true);
  });

  it("también cuenta el spec que vive junto a su módulo en src/lib/", () => {
    expect(onlyTestsChanged(["tests/a.spec.ts", "src/lib/peterpan.spec.ts"])).toBe(true);
    expect(onlyTestsChanged(["src/lib/peterpan.spec.ts", "src/lib/peterpan.ts"])).toBe(false);
  });

  it("basta un archivo que no sea un test para que no aplique", () => {
    expect(onlyTestsChanged(["tests/a.spec.ts", "src/lib/a.ts"])).toBe(false);
    expect(onlyTestsChanged(["tests/a.spec.ts", "testsuite.md"])).toBe(false);
  });

  it("un PR sin archivos no es de solo tests", () => {
    expect(onlyTestsChanged([])).toBe(false);
  });
});

describe("sourceFilesReachedBy", () => {
  const repo: Record<string, string> = {
    "tests/a.spec.ts": [
      'import { describe } from "vitest";',
      'import { storyRoute } from "../src/lib/routes";',
      "import {",
      "  themeRoute",
      '} from "../src/lib/themes.ts";',
      'import Tarjeta from "../src/components/TarjetaHistoria.astro";',
      'import { buildStoryFixture } from "./support/story-fixture";'
    ].join("\n"),
    "tests/support/story-fixture.ts": 'import { storySchema } from "../../src/lib/content/schema";',
    "tests/b.spec.ts": 'const { weeks } = await import("../src/lib/weeks");\nimport "./support/story-fixture";'
  };
  const read = (file: string) => repo[file];

  it("sigue los imports de los tests hasta los .ts de src/, también a través de tests/support", () => {
    expect(sourceFilesReachedBy(["tests/a.spec.ts"], read)).toEqual([
      "src/lib/content/schema.ts",
      "src/lib/routes.ts",
      "src/lib/themes.ts"
    ]);
  });

  it("entiende import dinámico e import sin nombres, y no repite archivos", () => {
    expect(sourceFilesReachedBy(["tests/b.spec.ts", "tests/a.spec.ts"], read)).toEqual([
      "src/lib/content/schema.ts",
      "src/lib/routes.ts",
      "src/lib/themes.ts",
      "src/lib/weeks.ts"
    ]);
  });

  it("un test que no existe (borrado de ese lado) no aporta nada", () => {
    expect(sourceFilesReachedBy(["tests/borrado.spec.ts"], read)).toEqual([]);
  });

  it("un import que sale del repositorio o apunta a un paquete se ignora", () => {
    const outside = { "tests/c.spec.ts": 'import x from "../../afuera/src/lib/x";\nimport y from "astro";' };
    expect(sourceFilesReachedBy(["tests/c.spec.ts"], (file) => outside[file as keyof typeof outside])).toEqual([]);
  });

  it("un paquete con el mismo nombre que una carpeta de tests/ no se confunde con ella", () => {
    const files: Record<string, string> = {
      "tests/d.spec.ts": 'import z from "support/z";',
      "tests/support/z.ts": 'import "../../src/lib/z";'
    };
    expect(sourceFilesReachedBy(["tests/d.spec.ts"], (file) => files[file])).toEqual([]);
  });

  it("solo sigue archivos de tests/: lo que importa un script no cuenta", () => {
    const files: Record<string, string> = {
      "tests/e.spec.ts": 'import "../scripts/helper";',
      "scripts/helper.ts": 'import "../src/lib/helper";'
    };
    expect(sourceFilesReachedBy(["tests/e.spec.ts"], (file) => files[file])).toEqual([]);
  });

  it("desde un spec junto a su módulo llega al módulo, y a lo que alcanza tests/support", () => {
    const files: Record<string, string> = {
      "src/lib/forest/robinhood.spec.ts": [
        'import { shoot } from "./robinhood";',
        'import { buildArrow } from "../../../tests/support/arrow";'
      ].join("\n"),
      "tests/support/arrow.ts": 'import "../../src/lib/arrow";'
    };
    expect(sourceFilesReachedBy(["src/lib/forest/robinhood.spec.ts"], (file) => files[file])).toEqual([
      "src/lib/arrow.ts",
      "src/lib/forest/robinhood.ts"
    ]);
  });

  it("un spec de src/lib/ no es código que mutar: se siguen sus imports", () => {
    const files: Record<string, string> = {
      "tests/f.spec.ts": 'import "../src/lib/peterpan.spec.ts";',
      "src/lib/peterpan.spec.ts": 'import "./peterpan";'
    };
    expect(sourceFilesReachedBy(["tests/f.spec.ts"], (file) => files[file])).toEqual(["src/lib/peterpan.ts"]);
  });

  it("no entra en un ciclo si dos archivos de soporte se importan entre sí", () => {
    const cycle: Record<string, string> = {
      "tests/support/x.ts": 'import "./y";\nimport "../../src/lib/x";',
      "tests/support/y.ts": 'import "./x";'
    };
    expect(sourceFilesReachedBy(["tests/support/x.ts"], (file) => cycle[file])).toEqual(["src/lib/x.ts"]);
  });
});

describe("mutationScore", () => {
  const report = (...statuses: string[]) => ({
    files: { "src/lib/a.ts": { mutants: statuses.map((status) => ({ status })) } }
  });

  it("cuenta como detectados los muertos y los que agotan el tiempo, sobre los válidos", () => {
    expect(mutationScore(report("Killed", "Killed", "Timeout", "Survived"))).toBe(75);
  });

  it("los sin cobertura cuentan como no detectados; los ignorados y los que no compilan no cuentan", () => {
    expect(mutationScore(report("Killed", "NoCoverage", "Ignored", "CompileError", "RuntimeError"))).toBe(50);
  });

  it("suma los mutantes de todos los archivos", () => {
    const twoFiles = {
      files: {
        "src/lib/a.ts": { mutants: [{ status: "Killed" }] },
        "src/lib/b.ts": { mutants: [{ status: "Survived" }, { status: "Survived" }, { status: "Killed" }] }
      }
    };
    expect(mutationScore(twoFiles)).toBe(50);
  });

  it("sin mutantes válidos no hay puntaje", () => {
    expect(mutationScore(report("Ignored"))).toBeUndefined();
    expect(mutationScore({ files: {} })).toBeUndefined();
  });

  it("rechaza un reporte que no tiene la forma de Stryker", () => {
    expect(() => mutationScore({})).toThrow("mutation report");
    expect(() => mutationScore({ files: { "a.ts": {} } })).toThrow("mutation report");
    expect(() => mutationScore(null)).toThrow("mutation report");
    expect(() => mutationScore("files")).toThrow("mutation report");
    expect(() => mutationScore({ files: null })).toThrow("mutation report");
    expect(() => mutationScore({ files: 5 })).toThrow("mutation report");
  });
});

describe("compareMutation", () => {
  it("se mantiene si la cabeza iguala o supera a la base", () => {
    expect(compareMutation(80, 80)).toBe("kept");
    expect(compareMutation(80, 92.5)).toBe("kept");
  });

  it("baja si la cabeza queda por debajo", () => {
    expect(compareMutation(80, 79.9)).toBe("lowered");
  });

  it("sin puntaje en un lado no se puede medir", () => {
    expect(compareMutation(undefined, 80)).toBe("unmeasured");
    expect(compareMutation(80, undefined)).toBe("unmeasured");
  });
});
