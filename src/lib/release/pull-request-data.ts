// Traduce lo que devuelve la API de GitHub a la forma que usa la política de
// fusión (ADR 0039). Es lógica pura: `scripts/check-merge-policy.ts` hace las
// llamadas de red y delega aquí lo que se puede probar sin red.
import type { Approval, FileChange } from "./merge-policy.ts";

/** La aprobación tal como la cuenta la reseña; el permiso de la persona se pregunta aparte. */
export type ReviewApproval = Omit<Approval, "permission">;

export type ApiFile = { readonly filename: string; readonly status: string };

export type ApiReview = {
  readonly user: { readonly login: string; readonly type: string } | null;
  readonly state: string;
  readonly author_association: string;
  readonly commit_id: string;
};

/** GitHub distingue más estados (`copied`, `changed`…); a la política le basta con cuatro. */
export function toFileChange(file: ApiFile): FileChange {
  const status =
    file.status === "added" || file.status === "removed" || file.status === "renamed"
      ? file.status
      : "modified";
  return { path: file.filename, status };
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
