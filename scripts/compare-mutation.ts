// Extensión `.ts` explícita: este script corre con `node` directo, igual que
// scripts/compare-dist.ts.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  compareMutation,
  mutationScore,
  onlyTestsChanged,
  sourceFilesReachedBy
} from "../src/lib/release/mutation-comparison.ts";

/** Un lector de archivos sobre un checkout; `undefined` si el archivo no existe. */
function readerFor(root: string): (file: string) => string | undefined {
  return (file) => {
    try {
      return readFileSync(path.join(root, file), "utf8");
    } catch {
      return undefined;
    }
  };
}

// Los mensajes van a stderr: en `targets`, stdout es solo la lista de archivos,
// y el workflow la toma tal cual para pasársela a Stryker.
function report(output: string, result: object, lines: string[]): void {
  writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`);
  console.error(lines.join("\n"));
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary) {
    appendFileSync(summary, ["## Comparar la mutación", ...lines, ""].join("\n"));
  }
}

/**
 * `targets`: decide si el PR es de solo tests y qué archivos de `src/` mutar.
 * Los busca desde los tests de los dos lados, así un test borrado también
 * cuenta. Si no aplica, deja el resultado escrito; si aplica, imprime la
 * lista separada por comas para pasársela a Stryker.
 */
function targets(baseRoot: string, headRoot: string, output: string, changed: string[]): void {
  if (!onlyTestsChanged(changed)) {
    report(output, { applies: false, reason: "not-tests-only" }, ["El PR no es de solo tests: no se compara la mutación."]);
    return;
  }
  const files = [
    ...new Set([...sourceFilesReachedBy(changed, readerFor(baseRoot)), ...sourceFilesReachedBy(changed, readerFor(headRoot))])
  ].sort();
  if (files.length === 0) {
    report(output, { applies: false, reason: "no-source-reached" }, [
      "Los tests cambiados no alcanzan ningún .ts de src/: no hay mutación que comparar."
    ]);
    return;
  }
  process.stdout.write(files.join(","));
}

/** `compare`: lee los dos reportes JSON de Stryker y deja el veredicto. */
function compare(baseReport: string, headReport: string, output: string, files: string): void {
  const base = mutationScore(JSON.parse(readFileSync(baseReport, "utf8")));
  const head = mutationScore(JSON.parse(readFileSync(headReport, "utf8")));
  const verdict = compareMutation(base, head);
  const shown = (score: number | undefined) => (score === undefined ? "sin puntaje" : `${score.toFixed(2)}%`);
  const meaning = { kept: "se mantiene o sube", lowered: "baja", unmeasured: "no se pudo medir" }[verdict];
  report(output, { applies: true, files: files.split(","), base, head, verdict }, [
    `Mutación de ${files.split(",").length} archivos de src/: base ${shown(base)}, cabeza ${shown(head)}. ${meaning}.`
  ]);
}

/**
 * Compara el puntaje de mutación de la base de un PR de solo tests con el de
 * su cabeza (ADR 0041). No falla porque baje: informa, y decide
 * `politica-semver`.
 *
 * Uso:
 *   node scripts/compare-mutation.ts targets <base> <cabeza> <salida.json> <archivo>...
 *   node scripts/compare-mutation.ts compare <reporte-base> <reporte-cabeza> <salida.json> <archivos>
 */
function main(): void {
  const [command, first, second, output, ...rest] = process.argv.slice(2);
  if (!first || !second || !output) {
    throw new Error("Usage: compare-mutation.ts (targets|compare) <a> <b> <output.json> ...");
  }
  if (command === "targets") {
    targets(first, second, output, rest);
  } else if (command === "compare" && rest.length === 1) {
    compare(first, second, output, rest[0]);
  } else {
    throw new Error(`Unknown command or arguments: ${command}`);
  }
}

main();
