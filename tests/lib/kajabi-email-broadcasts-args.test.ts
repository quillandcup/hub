import { describe, expect, it } from "vitest";
import { EMAIL_IMPORT_USAGE, parseEmailImportArgs } from "../../scripts/kajabi-email-broadcasts-args";

const ok = (argv: string[]) => {
  const parsed = parseEmailImportArgs(argv);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed;
};
const error = (argv: string[]) => {
  const parsed = parseEmailImportArgs(argv);
  return parsed.ok ? null : parsed.error;
};

describe("parseEmailImportArgs", () => {
  it("defaults to a dry run over everything, with the local env file", () => {
    expect(ok([])).toEqual({ ok: true, envFile: ".env.local", apply: false, limit: null, broadcast: null, noEvents: false, projectOnly: false, concurrency: 2, headless: false, profileDir: null });
  });

  it("reads each option, with a value after a space or an equals sign, and ignores the -- pnpm passes", () => {
    const parsed = ok(["--", "--apply", "--env=.env.prod", "--limit", "5", "--no-events", "--concurrency", "3", "--headless", "--profile", "/tmp/p"]);
    expect(parsed).toMatchObject({ apply: true, envFile: ".env.prod", limit: 5, noEvents: true, concurrency: 3, headless: true, profileDir: "/tmp/p" });
    expect(ok(["--broadcast", "123"]).broadcast).toBe("123");
    expect(ok(["--project-only", "--apply"])).toMatchObject({ projectOnly: true, apply: true });
  });

  it("refuses what it does not understand instead of widening the run", () => {
    expect(error(["--aply"])).toBe("Unknown option --aply");
    expect(error(["apply"])).toBe('Unexpected argument "apply"');
    expect(error(["--apply=yes"])).toBe("--apply takes no value");
    expect(error(["--limit"])).toBe("--limit needs a value");
    expect(error(["--limit", "--apply"])).toBe("--limit needs a value");
    expect(error(["--limit", "1", "--limit", "2"])).toBe("--limit given more than once");
    expect(error(["--limit", "0"])).toMatch(/whole number/);
    expect(error(["--limit", "x"])).toMatch(/whole number/);
    expect(error(["--broadcast", "abc"])).toMatch(/digits only/);
    expect(error(["--limit", "3", "--broadcast", "5"])).toBe("Give --limit or --broadcast, not both");
    expect(error(["--concurrency", "9"])).toMatch(/1 to 4/);
    expect(error(["--project-only", "--limit", "3"])).toMatch(/reads nothing from Kajabi/);
    expect(error(["--project-only", "--no-events"])).toMatch(/reads nothing from Kajabi/);
  });

  it("documents every option in the usage text", () => {
    for (const flag of ["--apply", "--env", "--limit", "--broadcast", "--no-events", "--project-only", "--concurrency", "--headless", "--profile"]) expect(EMAIL_IMPORT_USAGE).toContain(flag);
  });
});
