// Decide si un PR del bot puede fusionarse sin una persona (ADR 0037). Reutiliza
// el clasificador de `version-bump.ts`, el mismo que decide la versión: así la
// regla del merge y la de la versión no pueden divergir. Es lógica pura; el
// runner `scripts/check-merge-policy.ts` junta los datos de GitHub y la llama.
import type { MutationVerdict } from "./mutation-comparison.ts";
import { onlyTestsChanged } from "./mutation-comparison.ts";
import {
  type Bump,
  type Commit,
  type CommitLookup,
  type ReaderFacingTest,
  classifyCommit,
  highestBump,
  revertedHashes
} from "./version-bump.ts";

export type FileChange = {
  readonly path: string;
  readonly status: "added" | "modified" | "removed" | "renamed";
  /** La ruta que tenía un archivo renombrado: salir de una ruta también es tocarla. */
  readonly previousPath?: string;
};

export type Approval = {
  readonly login: string;
  /** `User` o `Bot`: solo una persona aprueba. */
  readonly userType: string;
  /** Solo informativa (va al log): depende de quién pregunta y no decide nada. */
  readonly association: string;
  /** Permiso de la persona en el repositorio: `admin`, `maintain`, `write`, `triage`, `read` o `none`. */
  readonly permission: string;
  /** El commit sobre el que se dio la aprobación. */
  readonly commitId: string;
};

export type PolicyConfig = {
  /** Rutas (glob) que siempre piden aprobación, sea cual sea la subida. */
  readonly protectedPatterns: readonly string[];
  /** Un archivo nuevo en estas rutas (glob) cuenta como una funcionalidad: al menos minor. */
  readonly minorWhenAddedPatterns: readonly string[];
  /** Quitar o renombrar un archivo de estas rutas (glob) es major: su dirección pública deja de existir. */
  readonly majorWhenRemovedPatterns?: readonly string[];
  /** Las únicas rutas (glob) que llegan a quien lee. Sin ellas rigen las de este repositorio, donde un `.md` es documentación. */
  readonly readerFacingPatterns?: readonly string[];
};

/** El resultado de una comparación que produce la verificación (ADR 0041). */
export type Comparison<T> =
  | { readonly state: "pending" }
  | { readonly state: "missing" }
  | { readonly state: "done"; readonly value: T };

/** ¿El `dist/` de producción de la cabeza difiere del de la base, y en cuántos archivos? */
export type DistOutcome = { readonly differs: boolean; readonly changedFiles: number };

/** En un PR de solo tests, si la comparación aplica y cómo queda la mutación de lo que cubren. */
export type MutationOutcome = { readonly applies: boolean; readonly verdict?: MutationVerdict };

export type Comparisons = {
  readonly dist: Comparison<DistOutcome>;
  readonly mutation: Comparison<MutationOutcome>;
};

export type PolicyInput = {
  readonly author: string;
  readonly botLogins: readonly string[];
  readonly title: string;
  readonly commits: readonly Commit[];
  /** Login de quien escribió cada commit, en el mismo orden que `commits`; `null` si GitHub no lo sabe. */
  readonly commitAuthors: readonly (string | null)[];
  readonly files: readonly FileChange[];
  /** Tipo (Feature, Bug, Task…) de los issues que el PR cierra. */
  readonly linkedIssueTypes: readonly string[];
  readonly approvals: readonly Approval[];
  /**
   * Logins de quienes pueden aprobar (secreto `POLICY_APPROVERS`). Tener permiso de
   * escritura no basta: también lo tienen colaboradores externos, Apps y agentes.
   */
  readonly approvers: readonly string[];
  readonly headSha: string;
  readonly config: PolicyConfig;
  readonly lookup?: CommitLookup;
  /**
   * Las comparaciones de la verificación. Sin ellas (un repositorio que no las
   * produce), `none` siempre pide a una persona, como antes del ADR 0041.
   */
  readonly comparisons?: Comparisons;
};

/** Lo que hace falta para decidir si una aprobación cuenta. */
export type ApprovalInput = Pick<PolicyInput, "botLogins" | "approvals" | "approvers" | "headSha">;

export type PolicyResult = {
  /** `false` cuando el PR no es del bot: la política no opina. */
  readonly evaluated: boolean;
  readonly bump: Bump;
  readonly protectedPaths: readonly string[];
  readonly needsHuman: boolean;
  readonly approved: boolean;
  readonly pass: boolean;
  /** Por qué necesita a una persona. */
  readonly reasons: readonly string[];
  /** Comparaciones que todavía no terminan: mientras haya alguna, el check queda en curso. */
  readonly waiting: readonly string[];
  /** Lo que la política decidió por las comparaciones y no pide nada a nadie. */
  readonly notes: readonly string[];
  /** Un `none` que cambia lo publicado: rótulo equivocado o intento de colar algo. */
  readonly alert: boolean;
};

const APPROVER_PERMISSIONS: ReadonlySet<string> = new Set(["admin", "maintain", "write"]);
const REVERT_SUBJECT = /^revert(?:\([^()\s]+\))?!?: /;

/** Traduce un glob a expresión regular: `**` cruza carpetas y `*` no. */
export function globToRegExp(glob: string): RegExp {
  const source = glob
    .split("**")
    .map((part) => part.split("*").map(escapeRegExp).join("[^/]*"))
    .join(".*");
  return new RegExp(`^${source}$`);
}

/**
 * Un login a medias para el log, que cualquiera con sesión en GitHub puede leer: la
 * lista de quienes aprueban no se publica entera. Quedan las dos primeras letras y la
 * última, y en medio siempre tres asteriscos, para no delatar el largo (con tres
 * letras las tres quedan a la vista: lo que se oculta ahí es el largo). Con dos letras
 * o menos, las dos primeras ya serían el login entero, así que solo queda la última.
 */
export function maskLogin(login: string): string {
  return login.length <= 2 ? `***${login.slice(-1)}` : `${login.slice(0, 2)}***${login.slice(-1)}`;
}

/** Cómo se nombra a alguien en el check: enmascarado si está en la lista de aprobadores. */
export function displayLogin(login: string, approvers: readonly string[]): string {
  return approvers.includes(login) ? maskLogin(login) : login;
}

/** Un texto libre (un error con una URL, por ejemplo) con cada login de la lista enmascarado. */
export function maskApprovers(text: string, approvers: readonly string[]): string {
  return approvers.reduce((masked, login) => masked.split(login).join(maskLogin(login)), text);
}

export function matchesAny(filePath: string, globs: readonly string[]): boolean {
  return globs.some((glob) => globToRegExp(glob).test(filePath));
}

const NOT_A_BOT_PULL_REQUEST: PolicyResult = {
  evaluated: false,
  bump: "none",
  protectedPaths: [],
  needsHuman: false,
  approved: false,
  pass: true,
  reasons: ["El PR no es del bot: la política no se aplica."],
  waiting: [],
  notes: [],
  alert: false
};

export function evaluateMergePolicy(input: PolicyInput): PolicyResult {
  if (!input.botLogins.includes(input.author)) {
    return NOT_A_BOT_PULL_REQUEST;
  }

  const reasons: string[] = [];
  const committedBump = bumpOfPullRequest(input, reasons);
  const protectedPaths = protectedPathsOf(input);
  const decided =
    committedBump === "none" && input.comparisons
      ? decideNone(input.comparisons, changedPaths(input.files))
      : { reasons: bumpReasons(committedBump), waiting: [], notes: [], alert: false };
  reasons.push(...decided.reasons, ...protectedPathReasons(protectedPaths), ...commitAuthorReasons(input));

  const needsHuman = reasons.length > 0;
  const approved = input.approvals.some((approval) => rejection(approval, input) === undefined);
  if (needsHuman && !approved) {
    reasons.push(...missingApprovalReasons(input));
  }
  // Mientras falta una comparación no se decide, ni siquiera con una aprobación: la
  // persona tiene que ver la alerta antes de que su aprobación cuente.
  const pass = (!needsHuman || approved) && decided.waiting.length === 0;
  return {
    evaluated: true,
    bump: committedBump,
    protectedPaths,
    needsHuman,
    approved,
    pass,
    reasons,
    waiting: decided.waiting,
    notes: decided.notes,
    alert: decided.alert
  };
}

type NoneDecision = { reasons: string[]; waiting: string[]; notes: string[]; alert: boolean };

/**
 * Un `none` pide a una persona, y si cambia lo publicado además es una alerta
 * (ADR 0041). La única excepción es un PR de solo tests que no cambia lo publicado
 * y no baja la mutación: agrega red, así que se fusiona solo. Las rutas
 * protegidas se miran aparte, como en cualquier subida.
 */
function decideNone(comparisons: Comparisons, paths: readonly string[]): NoneDecision {
  const { dist, mutation } = comparisons;
  const waiting = dist.state === "pending" ? ["la comparación de lo publicado"] : [];
  if (dist.state === "missing") {
    return { reasons: [missingArtifact("lo publicado", "dist-comparison")], waiting, notes: [], alert: false };
  }
  if (dist.state === "done" && dist.value.differs) {
    return { reasons: [alertReason(dist.value.changedFiles)], waiting, notes: [], alert: true };
  }
  if (onlyTestsChanged(paths)) {
    const tests = decideTestsOnly(mutation);
    // La nota de "se fusiona solo" vale cuando ya se sabe que lo publicado no cambia.
    return { ...tests, waiting: [...waiting, ...tests.waiting], notes: waiting.length > 0 ? [] : tests.notes };
  }
  const reason = paths.some((filePath) => filePath.startsWith("tests/"))
    ? "Cambia tests junto con otros archivos y la mutación solo se compara en PRs de solo tests: lo revisa una persona."
    : bumpReasons("none")[0];
  return { reasons: [reason], waiting, notes: [], alert: false };
}

function alertReason(changedFiles: number): string {
  const files = changedFiles === 1 ? "cambia 1 archivo" : `cambian ${changedFiles} archivos`;
  return `Alerta: los commits dicen none, pero ${files} de lo publicado. Es la señal de un bot mal rotulado o de un intento de colar algo: lo revisa una persona.`;
}

function decideTestsOnly(mutation: Comparisons["mutation"]): NoneDecision {
  if (mutation.state === "pending") {
    return { reasons: [], waiting: ["la comparación de la mutación"], notes: [], alert: false };
  }
  if (mutation.state === "missing") {
    return needsPerson(missingArtifact("la mutación", "mutation-comparison"));
  }
  if (!mutation.value.applies) {
    return needsPerson("Solo cambia tests y no alcanzan ningún .ts de src/, así que no hay mutación que comparar: lo revisa una persona.");
  }
  if (mutation.value.verdict === "kept") {
    return {
      reasons: [],
      waiting: [],
      notes: ["Solo cambia tests, no cambia lo publicado y la mutación de lo que cubren se mantiene o sube."],
      alert: false
    };
  }
  return needsPerson(
    mutation.value.verdict === "lowered"
      ? "Solo cambia tests y la mutación de lo que cubren baja: lo revisa una persona."
      : "Solo cambia tests y la mutación no se pudo medir: lo revisa una persona."
  );
}

function needsPerson(reason: string): NoneDecision {
  return { reasons: [reason], waiting: [], notes: [], alert: false };
}

function missingArtifact(what: string, artifact: string): string {
  return `No se pudo comparar ${what} (la verificación terminó sin el artefacto ${artifact}): lo revisa una persona.`;
}

/**
 * Cuando el PR no se puede leer (falta el login del bot, o trae demasiados commits
 * para leerlos uno por uno), la política no decide la subida: solo una persona de
 * la lista lo deja pasar, con las mismas condiciones que cualquier aprobación. Ante
 * la duda la subida cuenta como major.
 */
export function requireApproval(input: ApprovalInput, reason: string): PolicyResult {
  const approved = input.approvals.some((approval) => rejection(approval, input) === undefined);
  return {
    evaluated: true,
    bump: "major",
    protectedPaths: [],
    needsHuman: true,
    approved,
    pass: approved,
    reasons: approved ? [reason] : [reason, ...missingApprovalReasons(input)],
    waiting: [],
    notes: [],
    alert: false
  };
}

function protectedPathsOf(input: PolicyInput): string[] {
  return changedPaths(input.files).filter((filePath) => matchesAny(filePath, input.config.protectedPatterns));
}

function changedPaths(files: readonly FileChange[]): string[] {
  return files.flatMap((file) => (file.previousPath === undefined ? [file.path] : [file.path, file.previousPath]));
}

/** ¿El archivo es nuevo en estas rutas? También lo es el que llega renombrado desde fuera de ellas. */
function appearsIn(file: FileChange, globs: readonly string[]): boolean {
  const isNewHere =
    file.status === "added" || (file.previousPath !== undefined && !matchesAny(file.previousPath, globs));
  return isNewHere && matchesAny(file.path, globs);
}

/** ¿Una de estas rutas deja de existir? Pasa al quitar el archivo y también al renombrarlo. */
function disappearsFrom(file: FileChange, globs: readonly string[]): boolean {
  const lostPath = file.status === "removed" ? file.path : file.previousPath;
  return lostPath !== undefined && matchesAny(lostPath, globs);
}

function bumpReasons(bump: Bump): string[] {
  if (bump === "minor" || bump === "major") {
    return [`La subida es ${bump}: una funcionalidad o un cambio mayor lo aprueba una persona.`];
  }
  // `none` no es "sin riesgo": es lo que no llega a los lectores, y ahí viven las
  // barreras del propio pipeline (las pruebas, los documentos que guían a los
  // agentes). Solo un `patch` se fusiona solo.
  if (bump === "none") {
    return ["La subida es none: un cambio que no llega a los lectores (pruebas, documentos, configuración) también lo revisa una persona."];
  }
  return [];
}

function protectedPathReasons(protectedPaths: readonly string[]): string[] {
  return protectedPaths.length > 0 ? [`Toca rutas protegidas: ${protectedPaths.join(", ")}.`] : [];
}

/** Un motivo por cada commit que no escribió el bot, con su hash y su autor. */
function commitAuthorReasons(input: PolicyInput): string[] {
  return input.commitAuthors.flatMap((login, index) => {
    if (login !== null && input.botLogins.includes(login)) {
      return [];
    }
    const sha = shortSha(input.commits[index]?.hash ?? "");
    return [
      login === null
        ? `El commit ${sha} no tiene un autor que GitHub reconozca: no se sabe si es del bot.`
        : `El commit ${sha} lo escribió ${login}, y solo se aceptan commits de ${input.botLogins.join(", ")}.`
    ];
  });
}

function missingApprovalReasons(input: ApprovalInput): string[] {
  return [
    `Falta la aprobación de una persona autorizada sobre el último commit (${shortSha(input.headSha)}).`,
    ...whyNobodyApproved(input)
  ];
}

/**
 * La mayor subida entre el título (que con squash es el commit que queda), cada
 * commit, el tipo del issue que se cierra y lo que el PR agrega. Lo que no se
 * puede clasificar sube a major: ante la duda decide una persona.
 */
function bumpOfPullRequest(input: PolicyInput, reasons: string[]): Bump {
  const allPaths = changedPaths(input.files);
  // El título no trae el pie de `git revert`: lo heredan los commits.
  const titleCommit: Commit = {
    hash: "titulo",
    subject: input.title,
    body: input.commits.map((commit) => commit.body).join("\n"),
    paths: allPaths
  };
  const find: CommitLookup = (hash) =>
    input.commits.find((commit) => commit.hash.startsWith(hash)) ?? input.lookup?.(hash);

  const { readerFacingPatterns } = input.config;
  const reachesReaders: ReaderFacingTest | undefined =
    readerFacingPatterns && ((filePath) => matchesAny(filePath, readerFacingPatterns));

  const bumps: Bump[] = [];
  for (const commit of [titleCommit, ...input.commits]) {
    const bump = classifyCommit(commit, find, reachesReaders);
    if (bump === null) {
      reasons.push(`"${commit.subject}" no sigue Conventional Commits: no se puede decidir la subida.`);
      bumps.push("major");
      continue;
    }
    if (bump !== "none" && isUnresolvedRevert(commit, find)) {
      reasons.push(`"${commit.subject}" revierte un commit que no se encontró: no se puede decidir la subida.`);
      bumps.push("major");
      continue;
    }
    bumps.push(bump);
  }

  if (input.linkedIssueTypes.includes("Feature")) {
    bumps.push("minor");
  }
  if (input.files.some((file) => appearsIn(file, input.config.minorWhenAddedPatterns))) {
    bumps.push("minor");
  }
  if (input.files.some((file) => disappearsFrom(file, input.config.majorWhenRemovedPatterns ?? []))) {
    bumps.push("major");
  }
  return highestBump(bumps);
}

function isUnresolvedRevert(commit: Commit, find: CommitLookup): boolean {
  if (!REVERT_SUBJECT.test(commit.subject)) {
    return false;
  }
  return !revertedHashes(commit.body).some((hash) => find(hash) !== undefined);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function shortSha(sha: string): string {
  return sha.slice(0, 7);
}

/** Por qué esta aprobación no cuenta; `undefined` si cuenta. */
function rejection(approval: Approval, input: ApprovalInput): string | undefined {
  if (input.botLogins.includes(approval.login)) {
    return "es el propio bot y no se aprueba a sí mismo";
  }
  if (!input.approvers.includes(approval.login)) {
    return `no está entre quienes pueden aprobar (${input.approvers.map(maskLogin).join(", ")})`;
  }
  if (approval.userType !== "User") {
    return `es una cuenta de tipo ${approval.userType} y solo aprueban personas`;
  }
  if (!APPROVER_PERMISSIONS.has(approval.permission)) {
    return `no tiene permiso de escritura en el repositorio (tiene ${approval.permission})`;
  }
  if (approval.commitId !== input.headSha) {
    return `sobre el commit ${shortSha(approval.commitId)} y no sobre el último (${shortSha(input.headSha)})`;
  }
  return undefined;
}

function whyNobodyApproved(input: ApprovalInput): string[] {
  if (input.approvers.length === 0) {
    return ["No hay aprobadores definidos: falta el secreto POLICY_APPROVERS."];
  }
  if (input.approvals.length === 0) {
    return [`Nadie ha aprobado todavía. Pueden aprobar: ${input.approvers.map(maskLogin).join(", ")}.`];
  }
  return input.approvals.map((approval) => `${displayLogin(approval.login, input.approvers)} aprobó, pero ${rejection(approval, input)}.`);
}
