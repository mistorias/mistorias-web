// Extensión `.ts` explícita: este script corre con `node` directo, igual que
// scripts/generate-story-order-cache.ts.
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import {
  type Bump,
  type Commit,
  bumpForCommits,
  bumpWithPublishedSite,
  compareVersions,
  describeCountedCommits,
  needsSiteComparison,
  nextVersion,
  parseGitLog,
  replaceVersionLine,
  versionFromTag
} from "../src/lib/release/version-bump.ts";

const packageJsonPath = "package.json";

/**
 * Calcula la versión siguiente a partir de los commits desde el último tag de
 * release y, si corresponde subirla, reescribe solo la línea "version" de
 * package.json (issue #194). Nunca commitea, etiqueta ni abre el PR: eso lo
 * hace .github/workflows/subir-version.yml.
 *
 * La base es el tag y no el package.json: si ya se fusionó una subida que
 * todavía no se publicó, el cálculo parte del mismo punto y no encadena
 * versiones que nunca salieron.
 *
 * Si los commits dicen `none`, falta saber si aun así cambió lo publicado (ADR
 * 0041). Este script no compila nada: avisa que hay que comparar y, con
 * `--site-differs`, recibe la respuesta.
 *
 * En GitHub Actions deja en $GITHUB_OUTPUT `hay_cambios`, `anterior`, `nueva`,
 * `tag` y `comparar` (`true` si hace falta comparar el sitio del tag con el actual).
 *
 * Uso:
 *   pnpm next-version
 *   pnpm next-version -- --summary <archivo>           # además escribe el cuerpo del PR
 *   pnpm next-version -- --site-differs <true|false>   # el dist/ del tag y el actual, ¿difieren?
 */
function main(): void {
  const tag = git("describe", "--tags", "--abbrev=0", "--match", "v*");
  const releasedVersion = versionFromTag(tag);
  const commits = parseGitLog(
    git("log", `${tag}..HEAD`, "--format=%x1e%H%x1f%s%x1f%b%x1f", "--name-only")
  );

  const commitsBump = bumpForCommits(commits, lookupCommit);
  const siteDiffers = siteDiffersArgument();
  const bump = bumpWithPublishedSite(commitsBump, siteDiffers === true);
  const candidate = nextVersion(releasedVersion, bump);
  const packageJson = readFileSync(packageJsonPath, "utf8");
  const currentVersion = JSON.parse(packageJson).version as string;

  if (bump === "none") {
    const needsComparison =
      siteDiffers === undefined &&
      needsSiteComparison({ bump, commitCount: commits.length, releasedVersion, currentVersion });
    console.log(
      needsComparison
        ? `Desde ${tag} ningún commit dice que llegue a los lectores. Falta comparar lo publicado.`
        : `Desde ${tag} no hay cambios que lleguen a los lectores. Nada que subir.`
    );
    return setOutputs({ hay_cambios: "false", tag, comparar: String(needsComparison) });
  }

  if (compareVersions(candidate, currentVersion) <= 0) {
    console.log(
      `Desde ${tag} corresponde ${candidate}, y package.json ya está en ${currentVersion}. Nada que subir.`
    );
    return setOutputs({ hay_cambios: "false", tag, comparar: "false" });
  }

  writeFileSync(packageJsonPath, replaceVersionLine(packageJson, currentVersion, candidate));
  console.log(`Versión: ${currentVersion} -> ${candidate} (${bump}, desde ${tag}).`);

  const summaryPath = argumentAfter("--summary");
  if (summaryPath) {
    writeFileSync(summaryPath, buildSummary(tag, bump, reasonsFor(commitsBump, commits)));
  }

  setOutputs({ hay_cambios: "true", anterior: currentVersion, nueva: candidate, tag, comparar: "false" });
}

/** Qué decidió la subida: los commits que cuentan o, si todos dicen `none`, el sitio. */
function reasonsFor(commitsBump: Bump, commits: readonly Commit[]): string[] {
  if (commitsBump !== "none") {
    return ["Commits que la deciden:", "", ...describeCountedCommits(commits)];
  }
  const { GITHUB_SERVER_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID } = process.env;
  const run = GITHUB_RUN_ID
    ? ` ([archivos que cambian](${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}))`
    : "";
  return [
    `**Ningún commit dice que llegue a los lectores, pero lo publicado cambia**${run}. Revisa qué commit lo cambió: su tipo o sus rutas no lo cuentan (ADR 0041).`
  ];
}

function siteDiffersArgument(): boolean | undefined {
  const value = argumentAfter("--site-differs");
  if (value !== undefined && value !== "true" && value !== "false") {
    throw new Error(`--site-differs must be "true" or "false", got "${value}".`);
  }
  return value === undefined ? undefined : value === "true";
}

// Un revert de algo que ya salió en un release anterior: su subida es la del
// commit original, que ya no está en el rango, así que se lee de git.
function lookupCommit(hash: string): Commit | undefined {
  try {
    return parseGitLog(git("show", "-s", "--name-only", "--format=%x1e%H%x1f%s%x1f%b%x1f", hash))[0];
  } catch {
    return undefined;
  }
}

function buildSummary(tag: string, bump: Bump, reasons: string[]): string {
  return [
    `Sube \`version\` en \`package.json\` según lo que cambió desde \`${tag}\` (SemVer + Conventional Commits, issue #194).`,
    "",
    `Subida: **${bump}**.`,
    "",
    ...reasons,
    "",
    "Este PR lo abre `.github/workflows/subir-version.yml`. Fusionarlo no publica nada: el release sigue siendo el tag, y lo crea una persona.",
    ""
  ].join("\n");
}

function git(...args: string[]): string {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

function argumentAfter(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  return index === -1 ? undefined : process.argv[index + 1];
}

function setOutputs(outputs: Record<string, string>): void {
  const outputPath = process.env.GITHUB_OUTPUT;
  if (!outputPath) {
    return;
  }
  const lines = Object.entries(outputs).map(([key, value]) => `${key}=${value}\n`);
  appendFileSync(outputPath, lines.join(""));
}

try {
  main();
} catch (error: unknown) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
