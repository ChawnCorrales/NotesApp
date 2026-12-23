import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * The destructive-command guard, exercised the way Claude Code runs it: a tool
 * call as JSON on stdin, a permission decision on stdout.
 *
 * Spawned rather than imported, because the contract under test is that
 * boundary. A test that called `classify` directly would pass even if the
 * stdin read, the JSON shape or the key names were wrong, and those are the
 * parts that fail silently in a hook — a broken hook prints nothing and every
 * command sails through, which looks exactly like a guard with no complaints.
 */

const HOOK = fileURLToPath(new URL("../../.claude/hooks/destructive-guard.mjs", import.meta.url));

type Verdict = { decision: string; reason: string } | null;

function check(command: string): Verdict {
  const stdout = execFileSync(process.execPath, [HOOK], {
    input: JSON.stringify({ tool_name: "Bash", tool_input: { command } }),
    encoding: "utf8",
  });
  if (stdout.trim() === "") return null;
  const out = JSON.parse(stdout).hookSpecificOutput;
  expect(out.hookEventName).toBe("PreToolUse");
  return { decision: out.permissionDecision, reason: out.permissionDecisionReason };
}

const asks = (command: string) => expect(check(command)?.decision, command).toBe("ask");
const silent = (command: string) => expect(check(command), command).toBeNull();

describe("the guard asks before losing uncommitted work", () => {
  it.each([
    "git reset --hard",
    "git reset --hard HEAD~3",
    "git clean -fd",
    "git clean -fdx",
    "git clean --force",
    "git checkout -f main",
    "git checkout -- .",
    "git switch --force main",
    "git restore src/app/page.tsx",
    "git worktree remove --force ../wt",
  ])("%s", asks);
});

describe("the guard asks before losing commits or remote branches", () => {
  it.each([
    "git push -f origin main",
    "git push --force origin main",
    "git push --force-with-lease",
    "git push origin +main:main",
    "git push origin --delete feature",
    "git push origin :feature",
    "git branch -D feature",
    "git branch --delete --force feature",
    "git stash drop",
    "git stash clear",
    "git filter-branch --tree-filter true HEAD",
    "git reflog expire --expire=now --all",
    "git update-ref -d refs/heads/feature",
  ])("%s", asks);
});

describe("the guard asks before deleting files it cannot see regenerated", () => {
  it.each([
    "rm -rf src/components",
    "rm src/components/AppShell.tsx",
    // The file this very branch is about: untracked on main, so nothing but
    // the filesystem has a copy.
    "rm STATE-OF-THE-APP.md",
    "rm -rf .claude",
    "find . -name '*.tsx' -delete",
    "rsync -a --delete src/ ../backup/",
  ])("%s", asks);

  it("asks when the targets arrive from a pipe it cannot read", () => {
    asks("git ls-files | xargs rm");
  });
});

describe("the guard stays out of the way of ordinary work", () => {
  it.each([
    "git status",
    "git log --oneline -5",
    "git diff",
    "git add -A",
    'git commit -m "feat: a thing"',
    "git push origin guard-and-ci",
    "git fetch origin",
    "git merge origin/main",
    "git checkout guard-and-ci",
    "git switch main",
    "git branch -d already-merged",
    "git clean -n",
    "git restore --staged src/app/page.tsx",
    "npm test",
    "npm run lint",
    "npx tsc --noEmit",
    "npx playwright test",
    "ls -la src",
    "cat package.json",
  ])("%s", silent);

  it.each([
    "rm -rf node_modules",
    "rm -rf .next",
    "rm -rf .next test-results playwright-report",
    "rm -rf coverage dist build",
    "rm debug.log",
  ])("%s — regenerable output", silent);

  it("does not fire on a command that merely mentions a dangerous one", () => {
    silent('grep -rn "rm -rf" src/');
    silent('echo "never run git reset --hard"');
  });
});

describe("the guard looks past wrappers and quoting", () => {
  it("sees through sudo", () => asks("sudo rm -rf /etc/hosts"));
  it("sees into bash -c", () => asks('bash -c "git reset --hard"'));
  it("sees into command substitution", () => asks("echo $(git clean -fd)"));
  it("checks every command in a chain", () => {
    asks("npm test && git clean -fd");
    asks("npm test; git reset --hard; npm run build");
  });
  it("keeps a quoted path as one argument", () => {
    // Were the path split on its space, "my" and "notes.md" would both be
    // judged, which happens to reach the same verdict — so assert the reason
    // is the file rule and not something that fell through to a flag check.
    expect(check('rm "my notes.md"')?.reason).toContain("not build output");
  });
});

describe("the guard refuses the shapes with no legitimate reading", () => {
  it.each(["rm -rf /", "sudo rm -rf /", "rm -rf ~", "rm -rf $HOME", "rm -rf /*", "rm -rf C:/"])(
    "%s",
    (command) => expect(check(command)?.decision, command).toBe("deny"),
  );
});

describe("the guard fails towards asking", () => {
  it("asks when the payload is not JSON", () => {
    const stdout = execFileSync(process.execPath, [HOOK], { input: "not json", encoding: "utf8" });
    expect(JSON.parse(stdout).hookSpecificOutput.permissionDecision).toBe("ask");
  });

  it("says nothing when the call carries no command", () => {
    const stdout = execFileSync(process.execPath, [HOOK], {
      input: JSON.stringify({ tool_name: "Read", tool_input: { file_path: "a.ts" } }),
      encoding: "utf8",
    });
    expect(stdout.trim()).toBe("");
  });

  it("names itself in the reason, so the prompt says where to turn it off", () => {
    expect(check("git reset --hard")?.reason).toContain("destructive-guard.mjs");
  });
});

describe("the guard knows PowerShell's spellings too", () => {
  // The hook matches the PowerShell tool as well as Bash, and on Windows that
  // is the shell these commands usually arrive in. `rm` is an alias of
  // `Remove-Item` there, so only checking the POSIX name would catch the short
  // form and miss the long one.
  it.each([
    "Remove-Item -Recurse -Force src",
    "Remove-Item -Path src/components -Recurse",
    "rm -Recurse -Force src",
    "ri src/lib",
    "del STATE-OF-THE-APP.md",
  ])("%s", asks);

  it.each([
    "Remove-Item -Recurse -Force node_modules",
    "Remove-Item -Path .next -Recurse -Force",
    "rm -Recurse -Force coverage",
  ])("%s — regenerable output", silent);

  it("refuses a PowerShell delete of a drive root", () => {
    expect(check("Remove-Item -Recurse -Force C:/")?.decision).toBe("deny");
  });
});

describe("the guard reserves refusal for what git cannot undo", () => {
  // A blunt delete inside the repository is an ask, not a refusal: most of
  // what it takes is recoverable from git, and a guard you have to argue with
  // is a guard you switch off.
  it.each(["rm -rf *", "rm -rf .", "rm -rf src"])("%s asks rather than refuses", (command) => {
    expect(check(command)?.decision, command).toBe("ask");
  });
});
