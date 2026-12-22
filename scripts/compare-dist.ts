// Extensión `.ts` explícita: este script corre con `node` directo, igual que
// scripts/check-dist.ts.
import { createHash } from "node:crypto";
import { appendFileSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { type DistManifest, diffManifests, hasChanges } from "../src/lib/release/dist-diff.ts";

/** Ruta relativa de cada archivo de `root` → sha256 de su contenido. */
function manifestOf(root: string, directory = root): Record<string, string> {
  return Object.assign(
    {},
    ...readdirSync(directory).map((name) => {
      const full = path.join(directory, name);
      if (statSync(full).isDirectory()) {
        return manifestOf(root, full);
      }
      const relative = path.relative(root, full).split(path.sep).join("/");
      return { [relative]: createHash("sha256").update(readFileSync(full)).digest("hex") };
    })
  );
}

/**
 * Compara el `dist/` de la base de un PR con el de su cabeza y escribe el
 * resultado en JSON. No falla por encontrar cambios: informa. Quien decide
 * qué hacer con ellos es `politica-semver` (ADR 0041).
 *
 * Uso: node scripts/compare-dist.ts <dist-base> <dist-cabeza> <salida.json>
 */
function main(): void {
  const [baseDirectory, headDirectory, output] = process.argv.slice(2);
  if (!baseDirectory || !headDirectory || !output) {
    throw new Error("Usage: node scripts/compare-dist.ts <base-dist> <head-dist> <output.json>");
  }

  const base: DistManifest = manifestOf(baseDirectory);
  const head: DistManifest = manifestOf(headDirectory);
  if (Object.keys(base).length === 0 || Object.keys(head).length === 0) {
    throw new Error("One of the dist folders is empty: did both builds run?");
  }

  const diff = diffManifests(base, head);
  const differs = hasChanges(diff);
  writeFileSync(output, `${JSON.stringify({ differs, ...diff }, null, 2)}\n`);

  const lines = differs
    ? [
        `Lo publicado cambia: ${diff.added.length} archivos nuevos, ${diff.removed.length} quitados y ${diff.changed.length} modificados.`,
        ...diff.added.map((file) => `  + ${file}`),
        ...diff.removed.map((file) => `  - ${file}`),
        ...diff.changed.map((file) => `  ~ ${file}`)
      ]
    : [`Lo publicado no cambia: los ${Object.keys(head).length} archivos de dist/ son idénticos.`];
  console.log(lines.join("\n"));

  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary) {
    appendFileSync(summary, ["## Comparar lo publicado", "```", ...lines, "```", ""].join("\n"));
  }
}

main();
