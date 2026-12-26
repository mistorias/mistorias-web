// Extensión `.ts` explícita: este script corre con `node` directo, igual que
// scripts/next-version.ts.
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { type Approval, type Comparison, type Comparisons, type PolicyConfig, type PolicyResult, displayLogin, evaluateMergePolicy, maskApprovers, maskLogin, requireApproval } from "../src/lib/release/merge-policy.ts";
import {
  type ApiFile,
  type ApiReview,
  type ApiWorkflowRun,
  type ReviewApproval,
  latestApprovals,
  latestCiRun,
  parseDistComparison,
  parseJsonList,
  parseMutationComparison,
  toComparison,
  toFileChange,
  touchedPaths
} from "../src/lib/release/pull-request-data.ts";
import { type Commit, revertedHashes } from "../src/lib/release/version-bump.ts";

/**
 * Check requerido `politica-semver` (ADR 0039): lee un PR de GitHub, aplica
 * `evaluateMergePolicy` y falla si el PR es del bot y necesita a una persona
 * que todavía no lo aprobó. Corre desde la rama base, nunca desde la del PR:
 * un PR no puede reescribir la regla con la que se juzga.
 *
 * Entorno: GH_TOKEN, GITHUB_REPOSITORY, PR_NUMBER (o HEAD_OWNER y HEAD_BRANCH,
 * para buscar el PR abierto de esa rama), BOT_LOGINS (coma; sin él todo
 * PR necesita una aprobación), APPROVERS (coma; quiénes pueden aprobar), POLICY_PROTECTED,
 * POLICY_MINOR_WHEN_ADDED, POLICY_MAJOR_WHEN_REMOVED y POLICY_READER_FACING (arreglos
 * JSON; opcionales: sin ellos rigen los de este repositorio).
 *
 * Opcionales: COMPARE_WORKFLOW, la ruta del workflow de verificación cuyos
 * artefactos `dist-comparison` y `mutation-comparison` deciden un `none` (ADR
 * 0041); CHECK_NAME, el check que se publica por la API sobre el último commit del
 * PR en lugar de fallar el job, y POLICY_TOKEN, el token del App de la política con
 * el que se publica ese check y se abre la alerta (ADR 0042). Sin ellos, todo
 * funciona como en el ADR 0039.
 */
const DEFAULT_CONFIG: PolicyConfig = {
  protectedPatterns: [
    ".github/**",
    ".claude/**",
    ".devcontainer/**",
    // La documentación y los documentos que guían a los agentes (CLAUDE.md,
    // AGENTS.md, los de tests/ y src/lib/content/): cambian lo que se hace después
    // aunque no cambien lo publicado (ADR 0041).
    "docs/**",
    "*.md",
    "**/*.md",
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
// Los artefactos son un JSON de pocas líneas: uno más grande no se descarga.
const MAX_ARTIFACT_BYTES = 64 * 1024;

type ApiCommit = { sha: string; commit: { message: string }; author: { login: string } | null };

type Pull = { title: string; user: { login: string }; head: { sha: string } };

async function main(): Promise<void> {
  const repository = required("GITHUB_REPOSITORY");
  const number = process.env.PR_NUMBER || (await pullRequestOfBranch(repository));
  if (!number) {
    return console.log("La corrida no corresponde a un PR abierto: no hay nada que evaluar.");
  }
  const pull = await api<Pull>(`/repos/${repository}/pulls/${number}`);
  // Con el PR ya leído, un error va al commit que se evalúa; antes de eso, al del evento.
  await evaluate(repository, number, pull).catch((error: unknown) => reportError(error, pull.head.sha));
}

async function evaluate(repository: string, number: string, pull: Pull): Promise<void> {
  const headSha = pull.head.sha;
  const botLogins = splitLogins(process.env.BOT_LOGINS);
  const approvers = splitLogins(process.env.APPROVERS);
  const approvalsOf = async (): Promise<Approval[]> =>
    withPermissions(repository, latestApprovals(await paginate<ApiReview>(`/repos/${repository}/pulls/${number}/reviews`)), approvers);
  const reportWith = (result: PolicyResult, approvals: readonly Approval[], apiCommits: readonly ApiCommit[] = []): Promise<void> =>
    report(describeResult({ result, pull, botLogins, approvers, approvals, apiCommits }), outcomeOf(result), headSha, titleOf(result));

  // Sin el login del bot no se sabe qué PR es suyo. Pasar sin evaluar dejaría que
  // una variable borrada apague la política en silencio: todo PR espera a una persona.
  if (botLogins.length === 0) {
    const approvals = await approvalsOf();
    const reason = "Falta la variable CONTENT_BOT_LOGIN: sin ella no se sabe qué PR es del bot, así que todo PR necesita la aprobación de una persona.";
    return reportWith(requireApproval({ botLogins, approvers, headSha, approvals }, reason), approvals);
  }
  if (!botLogins.includes(pull.user.login)) {
    return report(`El PR #${number} es de ${pull.user.login}, no del bot: la política no se aplica.`, "pass", headSha);
  }
  const config: PolicyConfig = {
    protectedPatterns: parseJsonList(process.env.POLICY_PROTECTED) ?? DEFAULT_CONFIG.protectedPatterns,
    minorWhenAddedPatterns: parseJsonList(process.env.POLICY_MINOR_WHEN_ADDED) ?? DEFAULT_CONFIG.minorWhenAddedPatterns,
    majorWhenRemovedPatterns: parseJsonList(process.env.POLICY_MAJOR_WHEN_REMOVED),
    readerFacingPatterns: parseJsonList(process.env.POLICY_READER_FACING)
  };

  const apiCommits = await paginate<ApiCommit>(`/repos/${repository}/pulls/${number}/commits`);
  if (apiCommits.length > MAX_COMMITS) {
    const approvals = await approvalsOf();
    const reason = `El PR trae ${apiCommits.length} commits (más de ${MAX_COMMITS}): no se leen uno por uno, así que lo aprueba una persona.`;
    return reportWith(requireApproval({ botLogins, approvers, headSha, approvals }, reason), approvals);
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
    headSha,
    config,
    lookup: (hash) => originals.find((commit) => commit.hash.startsWith(hash)),
    comparisons: await comparisonsOf(repository, headSha)
  });
  if (result.alert) {
    await raiseAlert(repository, Number(number));
  }
  return reportWith(result, approvals, apiCommits);
}

const ALERT_LABEL = "alerta-seguridad";

/**
 * Un `none` que cambia lo publicado abre un issue con la etiqueta
 * `alerta-seguridad`, uno por PR (ADR 0041), para que quien sigue el repositorio
 * se entere fuera del PR. Solo nombra el PR: ningún texto que venga del PR (títulos,
 * mensajes, rutas) llega al issue, porque podría mencionar a alguien o enlazar a
 * cualquier lado.
 */
async function raiseAlert(repository: string, number: number): Promise<void> {
  const title = `Alerta: el PR #${number} dice none y cambia lo publicado`;
  // También los cerrados: si una persona ya revisó y cerró la alerta, no se repite.
  const existing = await paginate<{ title: string }>(`/repos/${repository}/issues?state=all&labels=${ALERT_LABEL}`);
  if (existing.some((issue) => issue.title === title)) {
    return;
  }
  const body = [
    `Los commits del PR #${number} dicen \`none\` (no llega al lector), pero la comparación de lo publicado encontró archivos distintos en \`dist/\`.`,
    "",
    "Es la señal de un bot mal rotulado o de un intento de colar un cambio sin revisión (ADR 0041). Antes de aprobar el PR, revisa qué cambia en el sitio y quién escribió los commits. Si el bot no se equivocó, puede estar comprometido: rota su llave.",
    "",
    "El check `politica-semver` del PR tiene el detalle."
  ].join("\n");
  await write(`/repos/${repository}/issues`, { title, body, labels: [ALERT_LABEL] });
}

/**
 * Con `workflow_run`, GitHub a veces no dice de qué PR es la corrida (por
 * ejemplo, si la rama viene de un fork). Se busca el PR abierto de esa rama;
 * sin él, no hay nada que evaluar.
 */
async function pullRequestOfBranch(repository: string): Promise<string | undefined> {
  const owner = process.env.HEAD_OWNER;
  const branch = process.env.HEAD_BRANCH;
  if (!owner || !branch) {
    return undefined;
  }
  const pulls = await api<{ number: number }[]>(
    `/repos/${repository}/pulls?state=open&head=${encodeURIComponent(`${owner}:${branch}`)}`
  );
  return pulls[0] ? String(pulls[0].number) : undefined;
}

type ApiArtifact = { id: number; name: string; size_in_bytes: number; expired: boolean };

/**
 * Lo que dejó la verificación del último commit (ADR 0041). Pendiente mientras
 * corre; si terminó sin un artefacto, o con uno que no tiene la forma esperada,
 * ese falta y decide una persona.
 */
async function comparisonsOf(repository: string, headSha: string): Promise<Comparisons | undefined> {
  const workflow = process.env.COMPARE_WORKFLOW;
  if (!workflow) {
    return undefined;
  }
  const { workflow_runs: runs } = await api<{ workflow_runs: ApiWorkflowRun[] }>(
    `/repos/${repository}/actions/runs?head_sha=${headSha}&event=pull_request&per_page=100`
  );
  const run = latestCiRun(runs, workflow);
  const completed = run?.status === "completed";
  const artifacts =
    completed && run
      ? (await api<{ artifacts: ApiArtifact[] }>(`/repos/${repository}/actions/runs/${run.id}/artifacts?per_page=100`)).artifacts
      : [];
  const comparison = async <T>(name: string, parse: (raw: unknown) => T): Promise<Comparison<T>> => {
    try {
      return toComparison(completed, await artifactJson(repository, artifacts, name), parse);
    } catch (error) {
      // Un artefacto que no se puede leer cuenta como que falta: decide una persona.
      console.error(`El artefacto ${name} no se pudo leer: ${error instanceof Error ? error.message : String(error)}`);
      return { state: "missing" };
    }
  };
  return {
    dist: await comparison("dist-comparison", parseDistComparison),
    mutation: await comparison("mutation-comparison", parseMutationComparison)
  };
}

/** El JSON que trae un artefacto (un zip con `<nombre>.json`); `undefined` si no está. */
async function artifactJson(repository: string, artifacts: readonly ApiArtifact[], name: string): Promise<unknown> {
  const artifact = artifacts.find((entry) => entry.name === name && !entry.expired);
  if (!artifact) {
    return undefined;
  }
  if (artifact.size_in_bytes > MAX_ARTIFACT_BYTES) {
    throw new Error(`pesa ${artifact.size_in_bytes} bytes, más de ${MAX_ARTIFACT_BYTES}`);
  }
  // GitHub responde con una redirección a un almacenamiento con URL firmada. Se
  // sigue a mano y sin el token: la URL ya trae el permiso, y el token no tiene
  // por qué salir de la API.
  const redirect = await fetch(`${apiUrl()}/repos/${repository}/actions/artifacts/${artifact.id}/zip`, {
    headers: headers(),
    redirect: "manual"
  });
  const location = redirect.headers.get("location");
  if (redirect.status !== 302 || !location) {
    throw new Error(`GitHub respondió ${redirect.status} al pedir la descarga`);
  }
  const response = await fetch(location);
  if (!response.ok) {
    throw new Error(`el almacenamiento respondió ${response.status} al bajarlo`);
  }
  const zip = path.join(mkdtempSync(path.join(tmpdir(), "artefacto-")), "artefacto.zip");
  writeFileSync(zip, Buffer.from(await response.arrayBuffer()));
  // `unzip -p` escribe el contenido a la salida, sin crear archivos ni seguir rutas del zip.
  const text = execFileSync("unzip", ["-p", zip, `${name}.json`], { encoding: "utf8", maxBuffer: MAX_ARTIFACT_BYTES });
  return JSON.parse(text);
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
    ...result.notes.map((note) => `- ${note}`),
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
  const detail = await api<{ files?: ApiFile[] }>(`/repos/${repository}/commits/${entry.sha}`);
  const [subject, ...rest] = entry.commit.message.split("\n");
  return { hash: entry.sha, subject, body: rest.join("\n").trim(), paths: touchedPaths(detail.files ?? []) };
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

function describeVerdict(result: PolicyResult): string {
  if (!result.needsHuman) {
    return result.waiting.length > 0 ? `Espera ${result.waiting.join(" y ")}.` : "Puede fusionarse sola.";
  }
  return result.approved ? "Necesita a una persona y ya la aprobó una autorizada." : "Necesita a una persona.";
}

function splitLogins(raw: string | undefined): string[] {
  return (raw ?? "").split(",").map((login) => login.trim()).filter(Boolean);
}

function headers(token = required("GH_TOKEN")): Record<string, string> {
  return { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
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

type Outcome = "pass" | "fail" | "waiting";

function outcomeOf(result: PolicyResult): Outcome {
  if (result.pass) {
    return "pass";
  }
  // Queda en curso solo si lo único que falta es una comparación; si además falta
  // una aprobación, el check está en rojo y lo dice.
  return result.waiting.length > 0 && (!result.needsHuman || result.approved) ? "waiting" : "fail";
}

function titleOf(result: PolicyResult): string | undefined {
  return result.alert && !result.pass ? "Alerta: un none cambia lo publicado" : undefined;
}

/**
 * Sin CHECK_NAME, el resultado es el del job: falla si el PR no pasa. Con él, el
 * resultado se publica como un check sobre el último commit del PR y el job
 * termina bien: así el check requerido sale del mismo lugar sea cual sea el evento
 * (ADR 0042), y un PR que espera una comparación queda en curso, no en rojo.
 */
async function report(markdown: string, outcome: Outcome, headSha: string, title?: string): Promise<void> {
  console.log(markdown);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Política SemVer\n\n${markdown}\n`);
  }
  const checkName = process.env.CHECK_NAME;
  if (!checkName) {
    if (outcome !== "pass") {
      process.exitCode = 1;
    }
    return;
  }
  const titles: Record<Outcome, string> = {
    pass: "Puede fusionarse",
    fail: "Necesita a una persona",
    waiting: "Esperando la verificación"
  };
  await publishCheck(checkName, headSha, outcome, title ?? titles[outcome], markdown);
}

async function publishCheck(name: string, headSha: string, outcome: Outcome, title: string, summary: string): Promise<void> {
  const repository = required("GITHUB_REPOSITORY");
  const body =
    outcome === "waiting"
      ? { name, head_sha: headSha, status: "in_progress", output: { title, summary } }
      : { name, head_sha: headSha, status: "completed", conclusion: outcome === "pass" ? "success" : "failure", output: { title, summary } };
  await write(`/repos/${repository}/check-runs`, body);
}

/**
 * Escribe en GitHub con POLICY_TOKEN, el token del App de la política (ADR 0042):
 * el check que firma ese App es el único que acepta el ruleset, así que un job de
 * un PR no puede publicar uno que cuente. Todo lo demás se lee con GH_TOKEN.
 */
async function write(path: string, body: object): Promise<void> {
  const response = await fetch(`${apiUrl()}${path}`, {
    method: "POST",
    headers: headers(required("POLICY_TOKEN")),
    body: JSON.stringify(body)
  });
  if (!response.ok) {
    throw new Error(`GitHub respondió ${response.status} al escribir en ${path}`);
  }
}

async function reportError(error: unknown, headSha: string | undefined): Promise<void> {
  const approvers = splitLogins(process.env.APPROVERS);
  const message = maskApprovers(error instanceof Error ? error.message : String(error), approvers);
  console.error(message);
  process.exitCode = 1;
  // Si se publica el check, el error también va ahí: el PR no queda esperando un
  // check que nunca llega sin que nadie sepa por qué.
  if (process.env.CHECK_NAME && headSha) {
    await publishCheck(process.env.CHECK_NAME, headSha, "fail", "La política no pudo evaluar el PR", message).catch(() => undefined);
  }
}

main().catch((error: unknown) => reportError(error, process.env.HEAD_SHA));
