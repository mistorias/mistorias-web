import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// El hook de `.claude/settings.json` que impide subir a main. Se prueba como
// lo corre Claude Code: un proceso aparte que recibe el JSON de la llamada por
// stdin y responde con su código de salida (2 bloquea, 0 deja pasar).

const HOOK = path.resolve(process.cwd(), ".claude/hooks/block-push-to-main.mjs");
const BLOCKED = 2;

let workspace: string;
let onMain: string;
let onFeature: string;

const newRepo = (name: string, branch: string): string => {
  const dir = path.join(workspace, name);
  execFileSync("git", ["init", "-q", "-b", branch, dir]);
  return dir;
};

beforeAll(() => {
  workspace = mkdtempSync(path.join(tmpdir(), "block-push-"));
  onMain = newRepo("on-main", "main");
  onFeature = newRepo("on-feature", "feat/something");
});

afterAll(() => {
  rmSync(workspace, { recursive: true, force: true });
});

const run = (command: string, cwd: string) =>
  spawnSync("node", [HOOK], {
    input: JSON.stringify({ cwd, tool_input: { command } }),
    encoding: "utf8",
  });

describe("hook que bloquea el push a main", () => {
  it.each([
    ["sin destino, desde main", "git push", () => onMain],
    ["a origin main", "git push origin main", () => onFeature],
    ["a HEAD:main", "git push -u origin HEAD:main", () => onFeature],
    ["a refs/heads/master", "git push origin +x:refs/heads/master", () => onFeature],
    ["con --all", "git push --all origin", () => onFeature],
    ["tras un cd a un repo en main", "cd ../on-main && git push", () => onFeature],
    ["con git -C a un repo en main", "git -C ../on-main push", () => onFeature],
    ["con HEAD estando en main", "git push origin HEAD", () => onMain],
  ])("bloquea el push %s", (_, command, cwd) => {
    const result = run(command, cwd());

    expect(result.status).toBe(BLOCKED);
    expect(result.stderr).toContain("crea un PR");
  });

  it.each([
    ["de una rama de trabajo", "git push -u origin feat/x", () => onMain],
    ["sin destino, desde una rama de trabajo", "git push", () => onFeature],
    ["tras un cd a un repo en otra rama", "cd ../on-feature && git push", () => onMain],
    ["con git -C a un repo en otra rama", "git -C ../on-feature push origin feat/something", () => onMain],
    ["que borra una rama remota", "git push origin --delete feat/x", () => onMain],
  ])("deja pasar el push %s", (_, command, cwd) => {
    expect(run(command, cwd()).status).toBe(0);
  });

  it.each([
    ["un comando que no es git", "ls -la"],
    ["otro subcomando de git", "git status"],
    ["un mensaje de commit que menciona el push", "git commit -m 'docs: explica git push origin main'"],
    ["un texto que menciona el push", "echo \"git push origin main\""],
    ["un heredoc que menciona el push", "cat <<'EOF'\ngit push origin main\nEOF"],
  ])("deja pasar %s aunque la sesión esté en main", (_, command) => {
    expect(run(command, onMain).status).toBe(0);
  });
});
