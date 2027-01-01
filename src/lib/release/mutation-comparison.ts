// Un PR que solo cambia tests no cambia lo publicado, pero puede debilitar la
// red que atrapa al siguiente cambio. Por eso se fusiona solo únicamente si el
// puntaje de mutación de los archivos de `src/` que esos tests alcanzan se
// mantiene o sube (ADR 0041). Es lógica pura: el runner
// `scripts/compare-mutation.ts` lee los archivos y los reportes de Stryker.
import path from "node:path/posix";
import { isTestFile } from "./version-bump.ts";

/** Lee un archivo del repositorio por su ruta relativa; `undefined` si no existe. */
export type ReadFile = (file: string) => string | undefined;

export type MutationVerdict = "kept" | "lowered" | "unmeasured";

const IMPORT_SPECIFIER = /\bfrom\s+["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']\s*\)|\bimport\s+["']([^"']+)["']/g;
const DETECTED = new Set(["Killed", "Timeout"]);
const UNDETECTED = new Set(["Survived", "NoCoverage"]);

export function onlyTestsChanged(files: readonly string[]): boolean {
  return files.length > 0 && files.every(isTestFile);
}

function importsOf(file: string, source: string): string[] {
  return [...source.matchAll(IMPORT_SPECIFIER)]
    .map((match) => match[1] ?? match[2] ?? match[3])
    .filter((specifier) => specifier.startsWith("."))
    .map((specifier) => path.normalize(path.join(path.dirname(file), specifier)));
}

function withTsExtension(file: string): string {
  return path.extname(file) === "" ? `${file}.ts` : file;
}

/**
 * Los `.ts` de `src/` que importan los tests dados, directamente o a través de
 * otros archivos de tests (como los de `tests/support/`). Solo `.ts`, porque es lo
 * único que muta Stryker. Ordenados y sin repetir.
 */
export function sourceFilesReachedBy(testFiles: readonly string[], read: ReadFile): string[] {
  const sources = new Set<string>();
  const visited = new Set<string>();
  const pending = [...testFiles];

  while (pending.length > 0) {
    const file = pending.pop() as string;
    if (visited.has(file)) {
      continue;
    }
    visited.add(file);
    const source = read(file);
    if (source === undefined) {
      continue;
    }
    for (const target of importsOf(file, source).map(withTsExtension)) {
      if (isTestFile(target)) {
        pending.push(target);
      } else if (target.startsWith("src/") && target.endsWith(".ts")) {
        sources.add(target);
      }
    }
  }
  return [...sources].sort();
}

function isMutationReport(report: unknown): report is { files: Record<string, { mutants: { status: string }[] }> } {
  if (typeof report !== "object" || report === null || !("files" in report)) {
    return false;
  }
  const files = (report as { files: unknown }).files;
  return (
    typeof files === "object" &&
    files !== null &&
    Object.values(files).every((entry) => Array.isArray((entry as { mutants?: unknown }).mutants))
  );
}

/**
 * El puntaje de mutación de un reporte JSON de Stryker, como lo calcula
 * Stryker: detectados (muertos o por tiempo) sobre válidos (detectados más
 * sobrevivientes y sin cobertura). `undefined` si no hay mutantes válidos.
 */
export function mutationScore(report: unknown): number | undefined {
  if (!isMutationReport(report)) {
    throw new Error("Not a Stryker mutation report: expected files[].mutants[]");
  }
  const statuses = Object.values(report.files).flatMap((entry) => entry.mutants.map((mutant) => mutant.status));
  const detected = statuses.filter((status) => DETECTED.has(status)).length;
  const valid = detected + statuses.filter((status) => UNDETECTED.has(status)).length;
  return valid === 0 ? undefined : (detected / valid) * 100;
}

export function compareMutation(base: number | undefined, head: number | undefined): MutationVerdict {
  if (base === undefined || head === undefined) {
    return "unmeasured";
  }
  return head >= base ? "kept" : "lowered";
}
