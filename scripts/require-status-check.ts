// Extensión `.ts` explícita: este script corre con `node` directo, igual que
// scripts/check-merge-policy.ts.
import { type BranchRule, isRequiredStatusCheck } from "../src/lib/release/required-check.ts";

/**
 * Falla si un check no es requerido en una rama. `scripts/open_content_pr.sh` lo
 * corre antes de activar el auto-merge: el auto-merge solo espera a los checks
 * requeridos, y si `politica-semver` dejó de serlo, el PR se fusionaría sin la
 * política (ADR 0040). Lee los rulesets; la protección de ramas clásica no la ve.
 *
 * Uso: node scripts/require-status-check.ts <rama> <check>
 * Entorno: GH_TOKEN, GITHUB_REPOSITORY.
 */
async function main(): Promise<void> {
  const [branch, context] = process.argv.slice(2);
  if (!branch || !context) {
    throw new Error("Uso: node scripts/require-status-check.ts <rama> <check>");
  }
  const repository = required("GITHUB_REPOSITORY");
  const url = `${process.env.GITHUB_API_URL ?? "https://api.github.com"}/repos/${repository}/rules/branches/${encodeURIComponent(branch)}?per_page=100`;
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${required("GH_TOKEN")}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" }
  });
  if (!response.ok) {
    throw new Error(`GitHub respondió ${response.status} al leer las reglas de ${branch}.`);
  }
  const rules = (await response.json()) as BranchRule[];
  if (!isRequiredStatusCheck(rules, context)) {
    console.error(
      `"${context}" no es un check requerido en ${branch}: el auto-merge fusionaría sin esperarlo. ` +
        `Márcalo como requerido en el ruleset de ${branch} y vuelve a correr el workflow.`
    );
    process.exitCode = 1;
    return;
  }
  console.log(`"${context}" es un check requerido en ${branch}.`);
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Falta la variable de entorno ${name}.`);
  }
  return value;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
