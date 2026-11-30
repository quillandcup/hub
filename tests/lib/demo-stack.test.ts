import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { ORG_TIMEZONE } from "@/lib/config";
import { DEMO_APP_PORT, DEMO_PROJECT_ID, PASSTHROUGH_KEYS, demoConfig, parseEnvText, passthroughLines } from "@/tests/demo/stack";
import { orgDate } from "@/tests/demo/seed";
import { assertLocal } from "@/tests/demo/env";
import { PERSONAS, demoEvents, persona } from "@/tests/demo/personas";

const devConfig = readFileSync("supabase/config.toml", "utf8");

describe("demoConfig", () => {
  const config = demoConfig(devConfig);

  it("gets its own project id, so its containers and volumes don't collide with the dev stack", () => {
    expect(config).toMatch(new RegExp(`^project_id = "${DEMO_PROJECT_ID}"$`, "m"));
    expect(config).not.toMatch(/^project_id = "hub"$/m);
  });

  it("moves every dev port, including commented ones, off the dev range", () => {
    expect(config).not.toMatch(/^\s*#?\s*\w*port = 543\d\d$/m);
    expect(config).toMatch(/^port = 56321$/m);
    expect(config).toMatch(/^port = 56322$/m);
  });

  it("points sign-in redirects at the demo app", () => {
    expect(config).not.toContain("localhost:3000");
    expect(config).toContain(`http://localhost:${DEMO_APP_PORT}`);
  });

  it("drops the production overrides and the dev seed", () => {
    expect(config).not.toMatch(/^\[remotes\./m);
    const seed = config.slice(config.indexOf("[db.seed]"));
    expect(seed).toMatch(/^enabled = false$/m);
  });
});

describe("parseEnvText", () => {
  it("reads plain, quoted and exported lines and ignores comments", () => {
    const text = ["# comment", "A=1", 'B="two words"', "C='x'", "export D=4", "  E = 5  ", "lower=nope", "F=a=b=="].join("\n");
    expect(parseEnvText(text)).toEqual({ A: "1", B: "two words", C: "x", D: "4", E: "5", F: "a=b==" });
  });

  it("keeps a value that only starts with a quote", () => {
    expect(parseEnvText('A="open')).toEqual({ A: '"open' });
  });
});

describe("passthroughLines", () => {
  const full = { MUX_SIGNING_KEY_ID: "id-1", MUX_SIGNING_KEY_PRIVATE: "cHJpdmF0ZQ==" };

  it("writes both keys from the first source that has the whole set", () => {
    const result = passthroughLines([
      { name: "the environment", values: {} },
      { name: ".env.local", values: full },
    ]);
    expect(result.from).toBe(".env.local");
    expect(result.lines).toEqual(PASSTHROUGH_KEYS.map((key) => `${key}=${full[key]}`));
  });

  it("prefers the environment over .env.local", () => {
    const result = passthroughLines([
      { name: "the environment", values: { ...full, MUX_SIGNING_KEY_ID: "from-shell" } },
      { name: ".env.local", values: full },
    ]);
    expect(result.from).toBe("the environment");
    expect(result.lines[0]).toBe("MUX_SIGNING_KEY_ID=from-shell");
  });

  it("prefers a DEMO_ pair over the plain one in the same source, and writes it under the plain names", () => {
    const result = passthroughLines([
      { name: ".env.local", values: { ...full, DEMO_MUX_SIGNING_KEY_ID: "demo-id", DEMO_MUX_SIGNING_KEY_PRIVATE: "ZGVtbw==" } },
    ]);
    expect(result.lines).toEqual(["MUX_SIGNING_KEY_ID=demo-id", "MUX_SIGNING_KEY_PRIVATE=ZGVtbw=="]);
    expect(result.from).toContain("DEMO_MUX_SIGNING_KEY_ID");
  });

  it("falls back to the plain pair when the DEMO_ pair is only half there", () => {
    const result = passthroughLines([{ name: ".env.local", values: { ...full, DEMO_MUX_SIGNING_KEY_ID: "demo-id" } }]);
    expect(result.lines).toEqual(PASSTHROUGH_KEYS.map((key) => `${key}=${full[key]}`));
  });

  it("never mixes halves of two sources, and writes nothing for a half pair", () => {
    const result = passthroughLines([
      { name: "the environment", values: { MUX_SIGNING_KEY_ID: "only-id" } },
      { name: ".env.local", values: { MUX_SIGNING_KEY_PRIVATE: "only-private" } },
    ]);
    expect(result).toEqual({ lines: [], from: null });
  });

  it("writes nothing when neither source has them", () => {
    expect(passthroughLines([{ name: "the environment", values: { MUX_SIGNING_KEY_ID: "" } }])).toEqual({ lines: [], from: null });
  });
});

describe("orgDate", () => {
  it("uses the org's day, not the UTC day, just after local midnight", () => {
    // 03:30 UTC on Oct 24 is 23:30 on Oct 23 in New York (daylight time).
    expect(ORG_TIMEZONE).toBe("America/New_York");
    const now = new Date("2026-10-24T03:30:00Z");
    expect(orgDate(0, now)).toBe("2026-10-23");
    expect(orgDate(1, now)).toBe("2026-10-24");
    expect(orgDate(-3, now)).toBe("2026-10-20");
  });

  it("counts calendar days across the daylight saving change", () => {
    // Clocks go back on Nov 1, 2026; a day is 25 hours long there.
    const now = new Date("2026-11-01T12:00:00Z");
    expect(orgDate(0, now)).toBe("2026-11-01");
    expect(orgDate(1, now)).toBe("2026-11-02");
  });
});

describe("assertLocal", () => {
  it.each(["http://127.0.0.1:56321", "http://localhost:56321"])("accepts %s", (url) => {
    expect(() => assertLocal(url)).not.toThrow();
  });

  it.each(["https://example.supabase.co", "http://192.168.1.5:54321"])("refuses %s", (url) => {
    expect(() => assertLocal(url)).toThrow(/only uses the local stack/);
  });
});

describe("demo cast", () => {
  it("uses invented example.com people only", () => {
    for (const p of PERSONAS) expect(p.email).toMatch(/@example\.com$/);
  });

  it("has a host for every named prickle host", () => {
    const names = new Set(PERSONAS.map((p) => p.name));
    for (const e of demoEvents(0)) {
      const host = e.summary.match(/ w\/(.+)$/)?.[1];
      if (host) expect(names.has(host)).toBe(true);
    }
  });

  it("lays the weekly rhythm over the right days, with unique keys, whatever weekday today is", () => {
    for (const today of [0, 3, 6]) {
      const events = demoEvents(today);
      expect(new Set(events.map((e) => e.key)).size).toBe(events.length);
      // Day offset 0 is a weekday-`today` slot: Saturday (6) has the Heads Down prickle, and nothing else that day.
      if (today === 6) expect(events.filter((e) => e.dayOffset === 0).map((e) => e.summary)).toEqual(["Heads Down Prickle"]);
      expect(Math.min(...events.map((e) => e.dayOffset))).toBeGreaterThanOrEqual(-28);
      expect(Math.max(...events.map((e) => e.dayOffset))).toBeLessThanOrEqual(14);
    }
  });

  it("looks a persona up by key and rejects an unknown one", () => {
    expect(persona("member").role).toBe("member");
    expect(() => persona("nobody")).toThrow(/No demo persona/);
  });
});
