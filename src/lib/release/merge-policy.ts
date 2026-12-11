// Decide si un PR del bot puede fusionarse sin una persona (ADR 0037). Reutiliza
// el clasificador de `version-bump.ts`, el mismo que decide la versión: así la
// regla del merge y la de la versión no pueden divergir. Es lógica pura; el
// runner `scripts/check-merge-policy.ts` junta los datos de GitHub y la llama.
import {
  type Bump,
  type Commit,
  type CommitLookup,
  classifyCommit,
  highestBump,
  revertedHashes
} from "./version-bump.ts";

export type FileChange = {
  readonly path: string;
  readonly status: "added" | "modified" | "removed" | "renamed";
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
  readonly reasons: readonly string[];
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
  reasons: ["El PR no es del bot: la política no se aplica."]
};

export function evaluateMergePolicy(input: PolicyInput): PolicyResult {
  if (!input.botLogins.includes(input.author)) {
    return NOT_A_BOT_PULL_REQUEST;
  }

  const reasons: string[] = [];
  const bump = bumpOfPullRequest(input, reasons);
  const protectedPaths = protectedPathsOf(input);
  reasons.push(...bumpReasons(bump), ...protectedPathReasons(protectedPaths), ...commitAuthorReasons(input));

  const needsHuman = reasons.length > 0;
  const approved = input.approvals.some((approval) => rejection(approval, input) === undefined);
  if (needsHuman && !approved) {
    reasons.push(...missingApprovalReasons(input));
  }

  return { evaluated: true, bump, protectedPaths, needsHuman, approved, pass: !needsHuman || approved, reasons };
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
    reasons: approved ? [reason] : [reason, ...missingApprovalReasons(input)]
  };
}

function protectedPathsOf(input: PolicyInput): string[] {
  return input.files.map((file) => file.path).filter((filePath) => matchesAny(filePath, input.config.protectedPatterns));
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
  const allPaths = input.files.map((file) => file.path);
  // El título no trae el pie de `git revert`: lo heredan los commits.
  const titleCommit: Commit = {
    hash: "titulo",
    subject: input.title,
    body: input.commits.map((commit) => commit.body).join("\n"),
    paths: allPaths
  };
  const find: CommitLookup = (hash) =>
    input.commits.find((commit) => commit.hash.startsWith(hash)) ?? input.lookup?.(hash);

  const bumps: Bump[] = [];
  for (const commit of [titleCommit, ...input.commits]) {
    const bump = classifyCommit(commit, find);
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
  const added = input.files.filter((file) => file.status === "added").map((file) => file.path);
  if (added.some((filePath) => matchesAny(filePath, input.config.minorWhenAddedPatterns))) {
    bumps.push("minor");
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
