import { describe, expect, it } from "vitest";
import { IDLE_HOURS, decideSweep, isAgentWorktree, isOwnStack, lockPid, parseProjectId, parseWorktreeList, type SweepCandidate } from "@/scripts/worktree-teardown";

const HOUR = 3_600_000;
const finished: SweepCandidate = { path: "/repo/.claude/worktrees/agent-a1", lock: null, dirty: false, idleMs: (IDLE_HOURS + 1) * HOUR };
const nobodyAlive = () => false;

describe("parseProjectId", () => {
  it("reads the first uncommented project_id, not commented ones or later sections", () => {
    const toml = `# project_id = "commented"\nproject_id = "hub-qz"\n\n[remotes.production]\nproject_id = "remote-ref"\n`;
    expect(parseProjectId(toml)).toBe("hub-qz");
  });

  it("returns null when there is none", () => {
    expect(parseProjectId("[api]\nport = 54321\n")).toBeNull();
  });
});

describe("isOwnStack", () => {
  it("never stops the shared stack from the committed config", () => {
    expect(isOwnStack("hub", "hub")).toBe(false);
    expect(isOwnStack(null, "hub")).toBe(false);
  });

  it("stops a stack under a project id of the worktree's own", () => {
    expect(isOwnStack("hub-gdpr", "hub")).toBe(true);
  });
});

describe("parseWorktreeList", () => {
  it("reads paths and lock reasons, including a bare lock", () => {
    const porcelain = [
      "worktree /repo\nHEAD abc\nbranch refs/heads/main",
      "worktree /repo/.claude/worktrees/agent-a1\nHEAD def\nbranch refs/heads/x\nlocked claude agent agent-a1 (pid 42 start Tue)",
      "worktree /repo/.claude/worktrees/wf_b-1\nHEAD 123\ndetached\nlocked",
    ].join("\n\n");
    expect(parseWorktreeList(`${porcelain}\n`)).toEqual([
      { path: "/repo", lock: null },
      { path: "/repo/.claude/worktrees/agent-a1", lock: "claude agent agent-a1 (pid 42 start Tue)" },
      { path: "/repo/.claude/worktrees/wf_b-1", lock: "" },
    ]);
  });
});

describe("isAgentWorktree", () => {
  it("matches subagent and workflow worktrees only", () => {
    expect(isAgentWorktree("/repo/.claude/worktrees/agent-a0060468643f4fb86")).toBe(true);
    expect(isAgentWorktree("/repo/.claude/worktrees/wf_11680fc3-f1d-1")).toBe(true);
    expect(isAgentWorktree("/repo/.claude/worktrees/chat-search")).toBe(false);
    expect(isAgentWorktree("/home/.paseo/worktrees/x/agent-like")).toBe(false);
  });
});

describe("lockPid", () => {
  it("reads the pid of a Claude Code lock", () => {
    expect(lockPid("claude agent agent-a1 (pid 32821 start Fri Nov 20 17:39:53 2026)")).toBe(32821);
    expect(lockPid("moved to an external drive")).toBeNull();
  });
});

describe("decideSweep", () => {
  it("removes a clean, idle, unlocked agent worktree", () => {
    expect(decideSweep(finished, nobodyAlive)).toEqual({ path: finished.path, remove: true });
  });

  it("keeps one with uncommitted changes", () => {
    expect(decideSweep({ ...finished, dirty: true }, nobodyAlive)).toMatchObject({ remove: false, reason: "has uncommitted changes" });
  });

  it("keeps one used recently, since a running workflow's worktree isn't locked", () => {
    expect(decideSweep({ ...finished, idleMs: HOUR }, nobodyAlive)).toMatchObject({ remove: false });
  });

  it("keeps one locked by a Claude process that is still running", () => {
    const locked = { ...finished, lock: "claude agent agent-a1 (pid 42 start Tue)" };
    expect(decideSweep(locked, (pid) => pid === 42)).toMatchObject({ remove: false, reason: "locked by running process 42" });
  });

  it("removes one whose locking process has exited", () => {
    const locked = { ...finished, lock: "claude agent agent-a1 (pid 42 start Tue)" };
    expect(decideSweep(locked, nobodyAlive)).toEqual({ path: finished.path, remove: true });
  });

  it("keeps one locked by hand, without a pid", () => {
    expect(decideSweep({ ...finished, lock: "on a removable disk" }, nobodyAlive)).toMatchObject({ remove: false, reason: "locked: on a removable disk" });
  });
});
