#!/usr/bin/env node
// Hook PreToolUse de Claude Code: bloquea un push de git que va a `main` o
// `master`. Solo rechaza esa llamada (código de salida 2, motivo en stderr) y
// deja seguir la sesión; cualquier otro comando pasa sin tocarse.
//
// No basta con mirar la rama de la carpeta de la sesión: Bash vuelve a ella
// después de cada comando, y un `cd otro-repo && git push origin rama` sube
// desde otro repo. Por eso se lee el comando: dónde corre (`cd`, `git -C`) y
// a qué rama va (destino explícito o, si no lo hay, la rama actual de esa
// carpeta).

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

const PROTECTED_BRANCHES = new Set(["main", "master"]);
const BLOCKED = 2;

// Opciones de `git` que van antes del subcomando y llevan un valor aparte.
const GIT_OPTIONS_WITH_VALUE = new Set(["-C", "-c", "--git-dir", "--work-tree"]);
// Opciones de `git push` que llevan un valor aparte: ese valor no es un remoto
// ni un destino.
const PUSH_OPTIONS_WITH_VALUE = new Set(["-o", "--push-option", "--repo", "--receive-pack", "--exec"]);
// Opciones que suben todas las ramas, `main` incluida.
const PUSH_ALL = new Set(["--all", "--mirror"]);

// El cuerpo de un heredoc es texto, no comandos: un `git push` escrito ahí no
// se ejecuta.
const withoutHeredocBodies = (command) =>
  command.replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2(?=\n|$)/g, "");

const segmentsOf = (command) =>
  withoutHeredocBodies(command)
    .split(/&&|\|\||[;|\n]/)
    .map((segment) => segment.trim())
    .filter(Boolean);

const wordsOf = (segment) =>
  (segment.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((word) =>
    word.replace(/^(["'])(.*)\1$/, "$2"),
  );

const currentBranch = (dir) => {
  try {
    return execFileSync("git", ["-C", dir, "symbolic-ref", "--short", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    // Fuera de un repo o con HEAD separado: no hay rama que proteger.
    return "";
  }
};

const destinationOf = (refspec, dir) => {
  const target = refspec.includes(":") ? refspec.split(":").pop() : refspec;
  const branch = target.replace(/^\+/, "").replace(/^refs\/heads\//, "");
  return branch === "HEAD" ? currentBranch(dir) : branch;
};

// Devuelve el motivo del bloqueo, o `null` si el push puede seguir.
const pushProblem = (args, dir) => {
  const positional = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (PUSH_ALL.has(arg)) return `${arg} también sube main`;
    if (PUSH_OPTIONS_WITH_VALUE.has(arg)) {
      i += 1;
    } else if (!arg.startsWith("-")) {
      positional.push(arg);
    }
  }
  const [, ...refspecs] = positional;
  const destinations =
    refspecs.length > 0
      ? refspecs.map((refspec) => destinationOf(refspec, dir))
      : [currentBranch(dir)];
  const protectedOne = destinations.find((branch) =>
    PROTECTED_BRANCHES.has(branch),
  );
  return protectedOne ? `el destino es ${protectedOne}` : null;
};

const blockReason = (command, startDir) => {
  let dir = startDir;
  for (const segment of segmentsOf(command)) {
    const words = wordsOf(segment);
    if (words[0] === "cd" && words[1]) {
      dir = path.resolve(dir, words[1]);
      continue;
    }
    if (words[0] !== "git") continue;

    let gitDir = dir;
    let i = 1;
    while (i < words.length && words[i].startsWith("-")) {
      if (words[i] === "-C" && words[i + 1]) gitDir = path.resolve(gitDir, words[i + 1]);
      i += GIT_OPTIONS_WITH_VALUE.has(words[i]) ? 2 : 1;
    }
    if (words[i] !== "push") continue;

    const problem = pushProblem(words.slice(i + 1), gitDir);
    if (problem) return problem;
  }
  return null;
};

const main = () => {
  const input = JSON.parse(readFileSync(0, "utf8"));
  const command = input.tool_input?.command ?? "";
  const reason = blockReason(command, input.cwd ?? process.cwd());
  if (reason) {
    process.stderr.write(
      `❌ No puedes hacer push directo a main (${reason}): crea un PR en su lugar.\n`,
    );
    process.exit(BLOCKED);
  }
};

main();
