#!/usr/bin/env npx tsx
// Cleans up what a worktree leaves behind when Paseo archives it (the `teardown` in paseo.json):
//
//   1. Its own Supabase stack, when it ran one under a project id of its own. Agents that need a
//      database apart from the shared one change `project_id` in supabase/config.toml (hub-qz,
//      hub-gdpr...), which starts a second full stack of about 8 containers. Nothing stopped those
//      stacks, so they piled up inside Docker's VM and pushed the Mac into swap. The committed id
//      ("hub") is the stack every worktree and the main checkout share, so it is never stopped.
//   2. Subagent and workflow worktrees (`.claude/worktrees/agent-*`, `wf_*`) that are finished:
//      no uncommitted changes, not locked by a Claude process that is still running, and not
//      touched for a while. Claude Code doesn't record which session made an unlocked one, so
//      this sweeps all of them, not only this worktree's. Their branches stay (commits are never
//      lost); `pnpm branches:prune` deals with those. A custom stack an agent worktree started is
//      stopped before the worktree goes.
//
//   tsx scripts/worktree-teardown.ts           list what it would do (read-only)
//   tsx scripts/worktree-teardown.ts --apply   do it
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

/** Worktrees younger than this (by their last checkout, commit or index write) are left alone. */
export const IDLE_HOURS = 6;

export interface WorktreeEntry {
  path: string;
  /** The text after `locked`, or null when the worktree isn't locked. */
  lock: string | null;
}

export interface SweepCandidate extends WorktreeEntry {
  dirty: boolean;
  /** Milliseconds since the worktree's HEAD or index last changed. */
  idleMs: number;
}

export type SweepDecision = { path: string; remove: true } | { path: string; remove: false; reason: string };

/** The first uncommented `project_id = "..."` in a supabase/config.toml, which is the local stack's name. */
export function parseProjectId(toml: string): string | null {
  const match = toml.match(/^project_id\s*=\s*"([^"]+)"/m);
  return match ? match[1] : null;
}

/** A stack id worth stopping: set, and not the shared one from the committed config. */
export function isOwnStack(projectId: string | null, sharedId: string | null): projectId is string {
  return projectId !== null && projectId !== sharedId;
}

export function parseWorktreeList(porcelain: string): WorktreeEntry[] {
  return porcelain
    .split("\n\n")
    .map((block) => block.split("\n").filter(Boolean))
    .filter((block) => block[0]?.startsWith("worktree "))
    .map((block) => {
      const locked = block.find((line) => line === "locked" || line.startsWith("locked "));
      return { path: block[0].slice("worktree ".length), lock: locked === undefined ? null : locked.slice("locked".length).trim() };
    });
}

export function isAgentWorktree(worktreePath: string): boolean {
  return /\/\.claude\/worktrees\/(agent-|wf_)[^/]+$/.test(worktreePath);
}

/** The pid in a Claude Code lock reason, `claude agent agent-x (pid 123 start ...)`. */
export function lockPid(lock: string): number | null {
  const match = lock.match(/\(pid (\d+)\b/);
  return match ? Number(match[1]) : null;
}

export function decideSweep(candidate: SweepCandidate, isAlive: (pid: number) => boolean, idleMs = IDLE_HOURS * 3_600_000): SweepDecision {
  const { path: worktreePath, lock, dirty } = candidate;
  if (lock !== null) {
    const pid = lockPid(lock);
    if (pid === null) return { path: worktreePath, remove: false, reason: `locked: ${lock || "no reason given"}` };
    if (isAlive(pid)) return { path: worktreePath, remove: false, reason: `locked by running process ${pid}` };
  }
  if (dirty) return { path: worktreePath, remove: false, reason: "has uncommitted changes" };
  if (candidate.idleMs < idleMs) return { path: worktreePath, remove: false, reason: `used in the last ${IDLE_HOURS} hours` };
  return { path: worktreePath, remove: true };
}

function git(args: string[], cwd?: string): { ok: boolean; out: string; err: string } {
  const res = spawnSync("git", args, { encoding: "utf8", cwd });
  return { ok: res.status === 0, out: res.stdout ?? "", err: (res.stderr ?? "").trim() };
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function idleMsOf(worktreePath: string): number {
  const gitDir = git(["rev-parse", "--absolute-git-dir"], worktreePath).out.trim();
  const times = ["HEAD", "index", "logs/HEAD"]
    .map((file) => path.join(gitDir, file))
    .filter((file) => gitDir && existsSync(file))
    .map((file) => statSync(file).mtimeMs);
  return times.length === 0 ? Number.POSITIVE_INFINITY : Date.now() - Math.max(...times);
}

function projectIdAt(worktreePath: string): string | null {
  const file = path.join(worktreePath, "supabase", "config.toml");
  return existsSync(file) ? parseProjectId(readFileSync(file, "utf8")) : null;
}

function stopStack(projectId: string, apply: boolean) {
  console.log(`  ${apply ? "stopping" : "would stop"} Supabase stack ${projectId}`);
  if (!apply) return;
  const res = spawnSync("supabase", ["stop", "--project-id", projectId], { encoding: "utf8" });
  if (res.status !== 0) console.warn(`  could not stop ${projectId}: ${(res.stderr ?? res.error?.message ?? "").trim()}`);
}

function main() {
  const apply = process.argv.includes("--apply");
  const committed = git(["show", "HEAD:supabase/config.toml"]);
  const sharedId = committed.ok ? parseProjectId(committed.out) : null;
  const here = git(["rev-parse", "--show-toplevel"]).out.trim();

  const ownId = projectIdAt(here);
  if (isOwnStack(ownId, sharedId)) stopStack(ownId, apply);

  const entries = parseWorktreeList(git(["worktree", "list", "--porcelain"]).out);
  const decisions = entries
    .filter((entry) => isAgentWorktree(entry.path) && entry.path !== here)
    .filter((entry) => existsSync(entry.path))
    .map((entry) => decideSweep({ ...entry, dirty: git(["status", "--porcelain"], entry.path).out.trim() !== "", idleMs: idleMsOf(entry.path) }, isAlive));
  const removable = decisions.filter((decision) => decision.remove);
  console.log(`agent worktrees: ${decisions.length}, ${removable.length} finished and removable`);
  for (const decision of decisions) if (!decision.remove) console.log(`  kept ${path.basename(decision.path)}: ${decision.reason}`);

  const remaining = entries.filter((entry) => !removable.some((decision) => decision.path === entry.path));
  const stillUsed = new Set(remaining.map((entry) => projectIdAt(entry.path)));
  for (const { path: worktreePath } of removable) {
    console.log(`  ${apply ? "removing" : "would remove"} ${path.basename(worktreePath)}`);
    const stackId = projectIdAt(worktreePath);
    if (isOwnStack(stackId, sharedId) && !stillUsed.has(stackId)) stopStack(stackId, apply);
    if (!apply) continue;
    if (entries.find((entry) => entry.path === worktreePath)?.lock !== null) git(["worktree", "unlock", worktreePath]);
    const removed = git(["worktree", "remove", worktreePath]);
    if (!removed.ok) console.warn(`  could not remove ${path.basename(worktreePath)}: ${removed.err}`);
  }
  if (apply) git(["worktree", "prune"]);
  else if (removable.length > 0) console.log("Dry run. Add --apply to do it.");
}

if (process.argv[1]?.endsWith("worktree-teardown.ts")) main();
