// Extensión `.ts` explícita: este script corre con `node` directo, igual que
// scripts/next-version.ts.
import { appendFileSync } from "node:fs";
import { type Approval, type PolicyConfig, type PolicyResult, displayLogin, evaluateMergePolicy, maskApprovers, maskLogin, requireApproval } from "../src/lib/release/merge-policy.ts";
import { type ApiFile, type ApiReview, type ReviewApproval, latestApprovals, parseJsonList, toFileChange } from "../src/lib/release/pull-request-data.ts";
import { type Commit, revertedHashes } from "../src/lib/release/version-bump.ts";

/**
 * Check requerido `politica-semver` (ADR 0039): lee un PR de GitHub, aplica
 * `evaluateMergePolicy` y falla si el PR es del bot y necesita a una persona
 * que todavía no lo aprobó. Corre desde la rama base, nunca desde la del PR:
 * un PR no puede reescribir la regla con la que se juzga.
 *
 * Entorno: GH_TOKEN, GITHUB_REPOSITORY, PR_NUMBER, BOT_LOGINS (coma; sin él todo
 * PR necesita una aprobación), APPROVERS (coma; quiénes pueden aprobar), POLICY_PROTECTED
 * y POLICY_MINOR_WHEN_ADDED (arreglos JSON; opcionales: sin ellos rigen los de este
 * repositorio).
 */
const DEFAULT_CONFIG: PolicyConfig = {
  protectedPatterns: [
    ".github/**",
    ".claude/**",
    ".devcontainer/**",
    "CLAUDE.md",
    "Dockerfile",
    "docker-entrypoint.sh",
    "netlify.toml",
    "astro.config.mjs",
    "coverage.config.ts",
    "stryker.config.mjs",
    "playwright.config.ts",
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "public/_headers",
    "public/_redirects",
    "scripts/**",
    "src/layouts/BaseLayout.astro",
    "src/styles/tokens.css",
    "src/content.config.ts",
    "src/lib/content/**",
    "src/lib/release/**",
    "src/lib/security/**",
    "src/lib/**/*gate*.ts"
  ],
  minorWhenAddedPatterns: ["src/pages/**", "src/components/**", "src/layouts/**"]
};
// Más commits que esto no se leen uno por uno: los aprueba una persona.
const MAX_COMMITS = 30;

type ApiCommit = { sha: string; commit: { message: string }; author: { login: string } | null };

type Pull = { title: string; user: { login: string }; head: { sha: string } };

async function main(): Promise<void> {
  const repository = required("GITHUB_REPOSITORY");
  const number = required("PR_NUMBER");
  const botLogins = splitLogins(process.env.BOT_LOGINS);
  const approvers = splitLogins(process.env.APPROVERS);
  const pull = await api<Pull>(`/repos/${repository}/pulls/${number}`);
  const approvalsOf = async (): Promise<Approval[]> =>
    withPermissions(repository, latestApprovals(await paginate<ApiReview>(`/repos/${repository}/pulls/${number}/reviews`)), approvers);
  const reportWith = (result: PolicyResult, approvals: readonly Approval[], apiCommits: readonly ApiCommit[] = []): void =>
    report(describeResult({ result, pull, botLogins, approvers, approvals, apiCommits }), result.pass);

  // Sin el login del bot no se sabe qué PR es suyo. Pasar sin evaluar dejaría que
  // una variable borrada apague la política en silencio: todo PR espera a una persona.
  if (botLogins.length === 0) {
    const approvals = await approvalsOf();
    const reason = "Falta la variable CONTENT_BOT_LOGIN: sin ella no se sabe qué PR es del bot, así que todo PR necesita la aprobación de una persona.";
    return reportWith(requireApproval({ botLogins, approvers, headSha: pull.head.sha, approvals }, reason), approvals);
  }
  if (!botLogins.includes(pull.user.login)) {
    return report(`El PR #${number} es de ${pull.user.login}, no del bot: la política no se aplica.`, true);
  }
  const config: PolicyConfig = {
    protectedPatterns: parseJsonList(process.env.POLICY_PROTECTED) ?? DEFAULT_CONFIG.protectedPatterns,
    minorWhenAddedPatterns: parseJsonList(process.env.POLICY_MINOR_WHEN_ADDED) ?? DEFAULT_CONFIG.minorWhenAddedPatterns
  };

  const apiCommits = await paginate<ApiCommit>(`/repos/${repository}/pulls/${number}/commits`);
  if (apiCommits.length > MAX_COMMITS) {
    const approvals = await approvalsOf();
    const reason = `El PR trae ${apiCommits.length} commits (más de ${MAX_COMMITS}): no se leen uno por uno, así que lo aprueba una persona.`;
    return reportWith(requireApproval({ botLogins, approvers, headSha: pull.head.sha, approvals }, reason), approvals);
  }
  const files = (await paginate<ApiFile>(`/repos/${repository}/pulls/${number}/files`)).map(toFileChange);
  const commits = await Promise.all(apiCommits.map((entry) => toCommit(repository, entry)));
  const originals = await findReverted(repository, commits);
  const approvals = await approvalsOf();

  const result = evaluateMergePolicy({
    author: pull.user.login,
    botLogins,
    title: pull.title,
    commits,
    commitAuthors: apiCommits.map((entry) => entry.author?.login ?? null),
    files,
    linkedIssueTypes: await linkedIssueTypes(repository, Number(number)),
    approvals,
    approvers,
    headSha: pull.head.sha,
    config,
    lookup: (hash) => originals.find((commit) => commit.hash.startsWith(hash))
  });
  reportWith(result, approvals, apiCommits);
}

type Reading = {
  result: PolicyResult;
  pull: Pull;
  botLogins: readonly string[];
  approvers: readonly string[];
  approvals: readonly Approval[];
  apiCommits: readonly ApiCommit[];
};

function describeResult({ result, pull, botLogins, approvers, approvals, apiCommits }: Reading): string {
  return [
    `Subida: **${result.bump}**. ${describeVerdict(result)}`,
    ...result.reasons.map((reason) => `- ${reason}`),
    "",
    // Lo que se leyó, para entender una decisión sin repetirla a mano: quién es
    // el autor de cada commit, y quién aprobó con qué permiso y sobre qué commit.
    `Bot reconocido: ${botLogins.length > 0 ? botLogins.join(", ") : "ninguno (falta CONTENT_BOT_LOGIN)"}. Autor del PR: ${pull.user.login}. Último commit: ${pull.head.sha.slice(0, 7)}.`,
    `Pueden aprobar: ${approvers.length > 0 ? approvers.map(maskLogin).join(", ") : "nadie (falta POLICY_APPROVERS)"}.`,
    ...apiCommits.map((entry) => `Commit ${entry.sha.slice(0, 7)}: autor ${entry.author?.login ?? "desconocido"}.`),
    ...approvals.map(
      (approval) =>
        `Aprobación de ${displayLogin(approval.login, approvers)}: cuenta ${approval.userType}, asociación ${approval.association}, permiso ${approval.permission}, sobre ${approval.commitId.slice(0, 7)}.`
    ),
    ...(approvals.length === 0 ? ["Sin aprobaciones vigentes."] : [])
  ].join("\n");
}

// La asociación de una reseña (`MEMBER`) depende de quién la lee: con el token de
// un workflow una membresía privada no se ve. El permiso en el repositorio no.
// Si no se puede leer, la persona queda en `none` y su aprobación no cuenta.
async function withPermissions(
  repository: string,
  approvals: readonly ReviewApproval[],
  approvers: readonly string[]
): Promise<Approval[]> {
  return Promise.all(
    approvals.map(async (approval) => {
      try {
        const { permission } = await api<{ permission: string }>(
          `/repos/${repository}/collaborators/${encodeURIComponent(approval.login)}/permission`
        );
        return { ...approval, permission };
      } catch (error) {
        // El error trae la URL, y en ella el login: se enmascara antes de imprimirlo.
        const detail = maskApprovers(String(error instanceof Error ? error.message : error), approvers);
        console.error(`No se pudo leer el permiso de ${displayLogin(approval.login, approvers)}: ${detail}`);
        return { ...approval, permission: "none" };
      }
    })
  );
}

async function toCommit(repository: string, entry: ApiCommit): Promise<Commit> {
  const detail = await api<{ files?: { filename: string }[] }>(`/repos/${repository}/commits/${entry.sha}`);
  const [subject, ...rest] = entry.commit.message.split("\n");
  return { hash: entry.sha, subject, body: rest.join("\n").trim(), paths: (detail.files ?? []).map((file) => file.filename) };
}

// Un revert de algo que ya está en la base: su subida es la del original, que
// no viene en el PR, así que se pide a la API de antemano (la política es síncrona).
async function findReverted(repository: string, commits: readonly Commit[]): Promise<Commit[]> {
  const hashes = commits.flatMap((commit) => revertedHashes(commit.body));
  const found = await Promise.all(
    hashes.map(async (hash) => {
      try {
        return (await toCommit(repository, await api<ApiCommit>(`/repos/${repository}/commits/${hash}`)));
      } catch {
        return undefined;
      }
    })
  );
  return found.filter((commit): commit is Commit => commit !== undefined);
}

async function linkedIssueTypes(repository: string, number: number): Promise<string[]> {
  const [owner, name] = repository.split("/");
  const query = `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){closingIssuesReferences(first:20){nodes{issueType{name}}}}}}`;
  const response = await fetch(`${apiUrl()}/graphql`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({ query, variables: { owner, name, number } })
  });
  const body = (await response.json()) as {
    data?: { repository?: { pullRequest?: { closingIssuesReferences?: { nodes: { issueType: { name: string } | null }[] } } } };
  };
  const nodes = body.data?.repository?.pullRequest?.closingIssuesReferences?.nodes ?? [];
  return nodes.flatMap((node) => (node.issueType ? [node.issueType.name] : []));
}

async function paginate<T>(path: string): Promise<T[]> {
  const items: T[] = [];
  for (let page = 1; page <= 30; page += 1) {
    const batch = await api<T[]>(`${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`);
    items.push(...batch);
    if (batch.length < 100) {
      break;
    }
  }
  return items;
}

async function api<T>(path: string): Promise<T> {
  const response = await fetch(`${apiUrl()}${path}`, { headers: headers() });
  if (!response.ok) {
    throw new Error(`GitHub respondió ${response.status} a ${path}`);
  }
  return (await response.json()) as T;
}

function describeVerdict(result: { needsHuman: boolean; approved: boolean }): string {
  if (!result.needsHuman) {
    return "Puede fusionarse sola.";
  }
  return result.approved ? "Necesita a una persona y ya la aprobó una autorizada." : "Necesita a una persona.";
}

function splitLogins(raw: string | undefined): string[] {
  return (raw ?? "").split(",").map((login) => login.trim()).filter(Boolean);
}

function headers(): Record<string, string> {
  return { Authorization: `Bearer ${required("GH_TOKEN")}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
}

function apiUrl(): string {
  return process.env.GITHUB_API_URL ?? "https://api.github.com";
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Falta la variable de entorno ${name}.`);
  }
  return value;
}

function report(markdown: string, pass: boolean): void {
  console.log(markdown);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Política SemVer\n\n${markdown}\n`);
  }
  if (!pass) {
    process.exitCode = 1;
  }
}


main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
