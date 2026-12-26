// Traduce lo que devuelve la API de GitHub a la forma que usa la política de
// fusión (ADR 0039). Es lógica pura: `scripts/check-merge-policy.ts` hace las
// llamadas de red y delega aquí lo que se puede probar sin red.
import type { Approval, Comparison, DistOutcome, FileChange, MutationOutcome } from "./merge-policy.ts";
import type { MutationVerdict } from "./mutation-comparison.ts";

/** La aprobación tal como la cuenta la reseña; el permiso de la persona se pregunta aparte. */
export type ReviewApproval = Omit<Approval, "permission">;

export type ApiFile = {
  readonly filename: string;
  readonly status: string;
  /** Solo en un archivo renombrado: la ruta que tenía. */
  readonly previous_filename?: string;
};

export type ApiReview = {
  readonly user: { readonly login: string; readonly type: string } | null;
  readonly state: string;
  readonly author_association: string;
  readonly commit_id: string;
};

/** GitHub distingue más estados (`copied`, `changed`…); a la política le basta con cuatro. */
export function toFileChange(file: ApiFile): FileChange {
  const change: FileChange = { path: file.filename, status: statusOf(file) };
  return file.previous_filename === undefined ? change : { ...change, previousPath: file.previous_filename };
}

function statusOf({ status }: ApiFile): FileChange["status"] {
  if (status === "removed" || status === "renamed") {
    return status;
  }
  // Una copia es un archivo que antes no estaba.
  return status === "added" || status === "copied" ? "added" : "modified";
}

/** Las rutas que toca un commit: de un archivo renombrado, la nueva y la que deja. */
export function touchedPaths(files: readonly ApiFile[]): string[] {
  return files.flatMap((file) =>
    file.previous_filename === undefined ? [file.filename] : [file.filename, file.previous_filename]
  );
}

/**
 * Solo cuenta la última reseña de cada persona: aprobar y después pedir cambios
 * (o que se descarte la aprobación) deja de ser una aprobación. Los comentarios
 * y las reseñas pendientes no cambian el estado de nadie.
 */
export function latestApprovals(reviews: readonly ApiReview[]): ReviewApproval[] {
  const latest = new Map<string, { review: ApiReview; login: string; userType: string }>();
  for (const review of reviews) {
    if (review.user && review.state !== "COMMENTED" && review.state !== "PENDING") {
      latest.set(review.user.login, { review, login: review.user.login, userType: review.user.type });
    }
  }
  return [...latest.values()]
    .filter(({ review }) => review.state === "APPROVED")
    .map(({ review, login, userType }) => ({
      login,
      userType,
      association: review.author_association,
      commitId: review.commit_id
    }));
}

/** Un arreglo JSON de textos que viene de una variable de entorno; vacío o ausente es `undefined`. */
export function parseJsonList(raw: string | undefined): string[] | undefined {
  const text = raw?.trim();
  if (!text) {
    return undefined;
  }
  const parsed: unknown = JSON.parse(text);
  if (!Array.isArray(parsed) || !parsed.every((item) => typeof item === "string")) {
    throw new Error("Se esperaba un arreglo JSON de textos.");
  }
  return parsed;
}

export type ApiWorkflowRun = { readonly id: number; readonly path: string; readonly status: string };

/** La corrida más reciente de un workflow (el de mayor id) entre las de un commit. */
export function latestCiRun<T extends ApiWorkflowRun>(runs: readonly T[], workflowPath: string): T | undefined {
  return runs
    .filter((run) => run.path === workflowPath)
    .reduce<T | undefined>((latest, run) => (latest && latest.id > run.id ? latest : run), undefined);
}

/**
 * El estado de una comparación: pendiente mientras la verificación corre;
 * terminada, falta si no dejó artefacto o trae lo que `parse` leyó de él.
 */
export function toComparison<T>(ciCompleted: boolean, raw: unknown, parse: (raw: unknown) => T): Comparison<T> {
  if (!ciCompleted) {
    return { state: "pending" };
  }
  return raw === undefined ? { state: "missing" } : { state: "done", value: parse(raw) };
}

const MUTATION_VERDICTS: ReadonlySet<string> = new Set(["kept", "lowered", "unmeasured"]);

function isRecord(raw: unknown): raw is Record<string, unknown> {
  return typeof raw === "object" && raw !== null;
}

function isTextList(raw: unknown): boolean {
  return Array.isArray(raw) && raw.every((item) => typeof item === "string");
}

/**
 * El artefacto `dist-comparison`. Lo escribe código del PR, así que se exige la
 * forma exacta y solo se toman el booleano y la cantidad de archivos: ninguna
 * ruta llega a un comando ni al issue de alerta.
 */
export function parseDistComparison(raw: unknown): DistOutcome {
  if (
    !isRecord(raw) ||
    typeof raw.differs !== "boolean" ||
    !isTextList(raw.added) ||
    !isTextList(raw.removed) ||
    !isTextList(raw.changed)
  ) {
    throw new Error("Invalid dist-comparison artifact");
  }
  const changedFiles = [raw.added, raw.removed, raw.changed].reduce<number>((total, list) => total + (list as string[]).length, 0);
  return { differs: raw.differs, changedFiles };
}

/** El artefacto `mutation-comparison`, con la misma desconfianza. */
export function parseMutationComparison(raw: unknown): MutationOutcome {
  if (isRecord(raw) && raw.applies === false && typeof raw.reason === "string") {
    return { applies: false };
  }
  if (isRecord(raw) && raw.applies === true && typeof raw.verdict === "string" && MUTATION_VERDICTS.has(raw.verdict)) {
    return { applies: true, verdict: raw.verdict as MutationVerdict };
  }
  throw new Error("Invalid mutation-comparison artifact");
}
