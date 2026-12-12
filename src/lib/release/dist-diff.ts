// Compara dos builds del sitio para saber si un PR cambió lo que se publica.
// Un PR cuyos commits dicen `none` (no llega al lector) pero cambia `dist/` está
// mal rotulado: la política lo trata como una alerta, y la versión sube `patch`
// (ADR 0041). Es lógica pura: el runner `scripts/compare-dist.ts` recorre los
// dos `dist/`, calcula el hash de cada archivo y llama aquí.

/** Ruta relativa dentro de `dist/` → hash de su contenido. */
export type DistManifest = Readonly<Record<string, string>>;

export type DistDiff = {
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly changed: readonly string[];
};

/** Qué archivos agrega, quita o cambia `head` respecto de `base`, cada lista ordenada. */
export function diffManifests(base: DistManifest, head: DistManifest): DistDiff {
  const basePaths = Object.keys(base);
  const headPaths = Object.keys(head);
  return {
    added: headPaths.filter((file) => !Object.hasOwn(base, file)).sort(),
    removed: basePaths.filter((file) => !Object.hasOwn(head, file)).sort(),
    changed: headPaths.filter((file) => Object.hasOwn(base, file) && base[file] !== head[file]).sort()
  };
}

export function hasChanges(diff: DistDiff): boolean {
  return diff.added.length + diff.removed.length + diff.changed.length > 0;
}
