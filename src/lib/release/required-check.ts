// Si un check es requerido en una rama, según las reglas que GitHub aplica a esa
// rama (`GET /repos/{repo}/rules/branches/{branch}`, que junta todos sus rulesets).
// Lo usa `scripts/require-status-check.ts` antes de activar un auto-merge: sin
// `politica-semver` requerido, GitHub fusionaría sin esperarla (ADR 0040).

export type BranchRule = {
  readonly type: string;
  readonly parameters?: {
    readonly required_status_checks?: readonly { readonly context: string }[];
  };
};

/** El nombre tiene que coincidir entero: el de un workflow reutilizado (`x / x`) es otro check. */
export function isRequiredStatusCheck(rules: readonly BranchRule[], context: string): boolean {
  return rules.some(
    (rule) =>
      rule.type === "required_status_checks" &&
      (rule.parameters?.required_status_checks ?? []).some((check) => check.context === context)
  );
}
