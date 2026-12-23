#!/usr/bin/env node
/**
 * destructive-guard — asks before a command that could destroy work here.
 *
 * Claude Code runs this as a PreToolUse hook on every Bash and PowerShell
 * call: the tool call arrives as JSON on stdin, and this prints a permission
 * decision on stdout. Printing nothing means "no opinion", and the command
 * goes through whatever permission flow it would have had anyway.
 *
 * It exists because of auto mode. There, a classifier approves most shell
 * commands without stopping to ask, which is the point of the mode and is
 * right nearly always — but it means `git clean -fd` and `git reset --hard`
 * can run with nobody looking at them, and those two are how uncommitted work
 * in this repository actually disappears. The rules below are deliberately
 * only the shapes that can lose something irrecoverable *in this project*:
 * git history, the working tree, and files outside the build output. No SQL,
 * no database resets, no cloud commands — this app has no server and no SQL
 * database, so a rule for `DROP TABLE` here would be decoration.
 *
 * WHAT IT IS NOT
 *   A sandbox. It reads the command, so a destructive call that arrives some
 *   other way is invisible to it: inside a shell script, through a Makefile or
 *   npm script, or from the Edit and Write tools, which do not pass through
 *   here at all. It is a speed bump on the shapes that are easy to fire by
 *   accident, not a boundary. It also cannot see the app's own data, which
 *   lives in IndexedDB inside a browser profile rather than in this tree.
 *
 * CONTRACT
 *   - Exits 0 always. A hook that fails loudly on every command is worse than
 *     no hook, because it trains you to ignore it.
 *   - Fails towards asking. An unreadable payload, a parse that goes wrong, or
 *     an unexpected throw all produce an "ask" rather than silence, so a bug
 *     here costs an extra prompt instead of the thing it was meant to catch.
 *   - "deny" is reserved for shapes with no legitimate reading at all (an `rm
 *     -r` of a filesystem root). Everything else is "ask", because the person
 *     at the keyboard is a better judge of intent than this file is.
 */

const STDIN_TIMEOUT_MS = 2000;
const MAX_STDIN_BYTES = 1024 * 1024;
/** `bash -c "..."` nests; three levels is far past anything written by hand. */
const MAX_UNWRAP_DEPTH = 3;

/* ------------------------------------------------------------------ parsing */

/**
 * Splits a command line into segments of tokens, respecting quotes.
 *
 * Tokens rather than a regex over the raw string, because the interesting
 * details are positional: `-rf` has to count as both `-r` and `-f`, `rm -rf
 * "my folder"` is one path and not two, and `git push origin +main` turns on a
 * force push through its refspec rather than through a flag.
 *
 * Command substitution and subshells are treated as segment boundaries, so the
 * body of `echo $(rm -rf build)` is examined as its own command instead of
 * hiding inside a token. That yields the odd meaningless segment such as `$`,
 * which costs nothing: no rule matches it.
 */
function parse(command) {
  const segments = [];
  let tokens = [];
  let cur = "";
  let quote = null;
  let i = 0;

  const endToken = () => {
    if (cur !== "") {
      tokens.push(cur);
      cur = "";
    }
  };
  const endSegment = () => {
    endToken();
    if (tokens.length > 0) segments.push(tokens);
    tokens = [];
  };

  while (i < command.length) {
    const c = command[i];

    if (quote) {
      // Only double quotes honour a backslash; inside single quotes it is a
      // literal character, which is why `rm -rf 'a\b'` keeps its backslash.
      if (c === "\\" && quote === '"' && i + 1 < command.length) {
        cur += command[i + 1];
        i += 2;
        continue;
      }
      if (c === quote) {
        quote = null;
        i += 1;
        continue;
      }
      cur += c;
      i += 1;
      continue;
    }

    if (c === "'" || c === '"') {
      quote = c;
      i += 1;
      continue;
    }
    if (c === "\\" && i + 1 < command.length) {
      cur += command[i + 1];
      i += 2;
      continue;
    }
    if ("&|;\n()`".includes(c)) {
      endSegment();
      while (i < command.length && "&|;\n()`".includes(command[i])) i += 1;
      continue;
    }
    if (c === " " || c === "\t" || c === "\r") {
      endToken();
      i += 1;
      continue;
    }

    cur += c;
    i += 1;
  }

  endSegment();
  return segments;
}

/**
 * Commands that wrap another command and are transparent for our purposes.
 * `sudo rm -rf /` has to be judged as `rm -rf /`, not waved through because
 * its first token is `sudo`.
 */
const WRAPPERS = new Set([
  "sudo",
  "doas",
  "time",
  "nohup",
  "command",
  "builtin",
  "exec",
  "nice",
  "ionice",
  "xargs",
  "env",
]);

const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "pwsh", "powershell"]);

/** Strips wrapper prefixes and `VAR=value` assignments from the front. */
function unwrap(tokens) {
  let out = tokens;
  for (;;) {
    const head = out[0];
    if (head === undefined) return out;
    const name = head.replace(/^.*[\\/]/, "").replace(/\.exe$/i, "");
    if (WRAPPERS.has(name) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(head)) {
      out = out.slice(1);
      continue;
    }
    return out;
  }
}

/**
 * Expands `bash -c "<script>"` into the segments of the script it runs, so a
 * destructive command does not escape notice by being passed as a string.
 */
function expand(segments, depth = 0) {
  const out = [];
  for (const raw of segments) {
    const tokens = unwrap(raw);
    if (tokens.length === 0) continue;
    out.push(tokens);

    if (depth >= MAX_UNWRAP_DEPTH) continue;
    const name = tokens[0].replace(/^.*[\\/]/, "").replace(/\.exe$/i, "");
    if (!SHELLS.has(name)) continue;
    const flag = tokens.findIndex((t) => t === "-c" || t === "-Command" || t === "--command");
    const script = flag === -1 ? undefined : tokens[flag + 1];
    if (script) out.push(...expand(parse(script), depth + 1));
  }
  return out;
}

/* ------------------------------------------------------------- token helpers */

const basename = (token) => token.replace(/^.*[\\/]/, "").replace(/\.exe$/i, "");

/** True if any clustered short flag carries this letter: `-rf` has r and f. */
function hasShort(tokens, letter) {
  return tokens
    .slice(1)
    .some((t) => /^-[A-Za-z]+$/.test(t) && t.slice(1).includes(letter));
}

function hasLong(tokens, ...names) {
  return tokens
    .slice(1)
    .some((t) => names.some((n) => t === `--${n}` || t.startsWith(`--${n}=`)));
}

/** The non-flag arguments, minus the command name itself. */
function operands(tokens) {
  return tokens.slice(1).filter((t) => !t.startsWith("-"));
}

const isCmd = (tokens, name) => basename(tokens[0] ?? "") === name;

/**
 * Every spelling of "delete this file" that reaches us.
 *
 * The hook matches PowerShell as well as Bash, and on Windows PowerShell is
 * the shell most of these commands actually arrive in. `rm` is an alias of
 * `Remove-Item` there, so the POSIX name alone would catch the short form and
 * miss the long one — and the long one is what gets written out in a script.
 * Flag spelling differs too (`-Recurse`, not `-r`), which is a second reason
 * the delete rule keys on its targets rather than on its flags.
 */
const REMOVE_COMMANDS = new Set([
  "rm",
  "remove-item",
  "ri",
  "rd",
  "rmdir",
  "del",
  "erase",
  "unlink",
]);

const isRemove = (tokens) => REMOVE_COMMANDS.has(basename(tokens[0] ?? "").toLowerCase());

/** `git <sub>`, allowing the global flags git accepts before a subcommand. */
function isGit(tokens, sub) {
  if (!isCmd(tokens, "git")) return false;
  for (let i = 1; i < tokens.length; i += 1) {
    const t = tokens[i];
    if (t === "-C" || t === "-c" || t === "--git-dir" || t === "--work-tree") {
      i += 1;
      continue;
    }
    if (t.startsWith("-")) continue;
    return t === sub;
  }
  return false;
}

/** The subcommand after `git <sub>`, e.g. "drop" in `git stash drop`. */
function gitArg(tokens, sub, index = 0) {
  const rest = operands(tokens).filter((t) => t !== sub);
  return rest[index];
}

/**
 * Output this project regenerates from source. Deleting any of it is routine
 * and asking about it would make the guard noise, which is how a guard stops
 * being read.
 */
const REGENERABLE =
  /(^|[\\/])(node_modules|\.next|\.turbo|\.swc|dist|build|out|coverage|test-results|playwright-report|\.cache|tsconfig\.tsbuildinfo)([\\/]|$)/i;

/** Scratch space, including the per-session scratchpad this agent is given. */
const SCRATCH = /(^|[\\/])(tmp|temp)([\\/]|$)|[\\/]AppData[\\/]Local[\\/]Temp[\\/]|^\/tmp([\\/]|$)/i;

const isDisposable = (p) => REGENERABLE.test(p) || SCRATCH.test(p) || /\.log$/i.test(p);

/**
 * A path that is a filesystem root or an entire home directory.
 *
 * Deliberately narrow, because this is the only thing the guard refuses
 * outright, and a refusal it has to argue with is worse than a prompt. `.`,
 * `..` and `*` are not here on purpose: `rm -rf *` at the repo root is blunt
 * but most of what it takes is in git, so it earns an ask from the general
 * delete rule rather than a flat no. What is listed is the set that reaches
 * outside the project entirely, where git is no help at all.
 */
function isRootish(p) {
  const trimmed = p.replace(/[\\/]+$/, "");
  return (
    trimmed === "~" ||
    trimmed === "$HOME" ||
    trimmed === "${HOME}" ||
    trimmed === "$env:USERPROFILE" ||
    trimmed === "$env:HOMEPATH" ||
    /^[A-Za-z]:$/.test(trimmed) ||
    /^(\/|\$HOME\/|~\/)\*?$/.test(p) ||
    /^[A-Za-z]:[\\/]\*?$/.test(p)
  );
}

/* -------------------------------------------------------------------- rules */

/**
 * One entry per shape worth stopping on, each explaining what is lost rather
 * than naming the flag — the reason is read by a person deciding in one
 * second whether they meant it.
 */
const RULES = [
  {
    decision: "deny",
    reason:
      "This deletes a filesystem root or an entire home directory. Run it yourself if you truly mean it.",
    // No recursion requirement: `rm ~` merely fails, but `del C:\*` does not,
    // and refusing the harmless spelling costs nothing.
    test: (t) => isRemove(t) && operands(t).some(isRootish),
  },

  {
    reason:
      "`git reset --hard` discards every uncommitted change in the working tree. They are not in the reflog.",
    test: (t) => isGit(t, "reset") && hasLong(t, "hard"),
  },
  {
    reason:
      "`git clean -f` deletes untracked files outright. Anything never committed is gone, including new files written this session.",
    test: (t) => isGit(t, "clean") && (hasShort(t, "f") || hasLong(t, "force")),
  },
  {
    reason:
      "This overwrites files in the working tree from the index or a commit, discarding the changes in them.",
    test: (t) =>
      (isGit(t, "checkout") || isGit(t, "switch")) &&
      (hasShort(t, "f") || hasLong(t, "force") || t.includes("--")),
  },
  {
    reason: "`git restore` overwrites the working-tree copy of these files, discarding their changes.",
    test: (t) => isGit(t, "restore") && !(hasLong(t, "staged") && !hasLong(t, "worktree")),
  },
  {
    reason: "This throws a stash away. A dropped stash is not listed anywhere and is hard to recover.",
    test: (t) => isGit(t, "stash") && ["drop", "clear"].includes(gitArg(t, "stash")),
  },
  {
    reason:
      "A force push replaces the branch on the remote. Commits only on the remote are lost, including anyone else's.",
    test: (t) =>
      isGit(t, "push") &&
      (hasShort(t, "f") ||
        hasLong(t, "force", "force-with-lease", "force-if-includes") ||
        operands(t).some((o) => o.startsWith("+") && o.includes(":"))),
  },
  {
    reason: "This deletes a branch on the remote.",
    test: (t) =>
      isGit(t, "push") &&
      (hasLong(t, "delete") ||
        hasShort(t, "d") ||
        operands(t).some((o) => o.startsWith(":") && o.length > 1)),
  },
  {
    reason: "`git branch -D` deletes a branch whose commits are not merged anywhere, leaving them unreachable.",
    test: (t) =>
      isGit(t, "branch") &&
      (t.includes("-D") || ((hasShort(t, "d") || hasLong(t, "delete")) && (hasShort(t, "f") || hasLong(t, "force")))),
  },
  {
    reason: "This rewrites or prunes git history. Commits it drops stop being reachable, reflog included.",
    test: (t) =>
      isGit(t, "filter-branch") ||
      isGit(t, "filter-repo") ||
      (isGit(t, "reflog") && gitArg(t, "reflog") === "expire") ||
      (isGit(t, "update-ref") && (hasShort(t, "d") || hasLong(t, "delete"))) ||
      (isGit(t, "gc") && hasLong(t, "prune")),
  },
  {
    reason: "Removing a worktree with --force discards uncommitted changes inside it.",
    test: (t) =>
      isGit(t, "worktree") &&
      gitArg(t, "worktree") === "remove" &&
      (hasShort(t, "f") || hasLong(t, "force")),
  },

  {
    reason:
      "This deletes files that are not build output, so nothing regenerates them. Uncommitted files are unrecoverable.",
    test: (t) => {
      if (!isRemove(t)) return false;
      // Deliberately not conditioned on -r or -f. Those change how much `rm`
      // deletes and how loudly, not whether it deletes: a plain `rm notes.md`
      // takes an uncommitted file just as permanently as `rm -f` does. What
      // decides this is the target, which is why the allowlist carries the
      // weight — without it this rule would fire on every build clean and
      // stop being read.
      const paths = operands(t);
      // No paths at all means the real targets arrive from a pipe (xargs,
      // find -exec), which this cannot see — worth an ask on its own.
      return paths.length === 0 || !paths.every(isDisposable);
    },
  },
  {
    reason:
      "`find -delete` removes every file the search matched, and the search is evaluated at run time rather than here.",
    test: (t) =>
      isCmd(t, "find") &&
      (t.includes("-delete") || t.some((x, i) => x === "-exec" && /^rm$/.test(t[i + 1] ?? ""))),
  },
  {
    reason: "`rsync --delete` removes files at the destination that are missing from the source.",
    test: (t) => isCmd(t, "rsync") && hasLong(t, "delete", "delete-after", "delete-before", "delete-during"),
  },
];

/** The first rule that matches, or null when nothing does. */
export function classify(command) {
  for (const tokens of expand(parse(command))) {
    for (const rule of RULES) {
      let matched = false;
      try {
        matched = rule.test(tokens);
      } catch {
        // A rule that throws must not take the whole guard down with it; the
        // remaining rules still get their look at this command.
        matched = false;
      }
      if (matched) return { decision: rule.decision ?? "ask", reason: rule.reason };
    }
  }
  return null;
}

/* --------------------------------------------------------------------- hook */

const ASK_NOTE =
  "(.claude/hooks/destructive-guard.mjs — edit or remove that file to change this)";

function emit(decision, reason) {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: decision,
        permissionDecisionReason: `${reason} ${ASK_NOTE}`,
      },
    }),
  );
}

function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    let settled = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => done(null), STDIN_TIMEOUT_MS);
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => {
      data += chunk;
      if (data.length > MAX_STDIN_BYTES) done(null);
    });
    process.stdin.on("end", () => done(data));
    process.stdin.on("error", () => done(null));
  });
}

async function main() {
  const raw = await readStdin();
  if (raw === null) {
    emit("ask", "The destructive-command check could not read this command, so it has not been checked.");
    return;
  }

  let command;
  try {
    const payload = JSON.parse(raw);
    command = payload?.tool_input?.command;
  } catch {
    emit("ask", "The destructive-command check could not read this command, so it has not been checked.");
    return;
  }

  // Not a shell call, or a shell call with nothing in it: nothing to judge.
  if (typeof command !== "string" || command.trim() === "") return;

  const verdict = classify(command);
  if (verdict) emit(verdict.decision, verdict.reason);
}

// Only run the hook when invoked as a program. Imported — by the tests — the
// module is just `classify`, with no stdin to wait on.
if (process.argv[1] && /destructive-guard\.mjs$/.test(process.argv[1])) {
  main().catch(() => {
    emit("ask", "The destructive-command check failed on this command, so it has not been checked.");
  });
}
