/**
 * robots.txt (src/app/robots.txt/route.ts, src/lib/robots-txt.ts): the same rules on every host, with the AI training crawlers
 * kept out and the content signal Kajabi's file carried on the root domain, and the sitemaps each host lists. The public-site switch
 * is forced on here; tests/lib/public-pages-not-live.test.ts and tests/lib/robots-txt-not-live.test.ts cover the state before it.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { APP_URL, ROOT_HOST, SITE_URL } from "@/lib/config";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import { AI_TRAINING_CRAWLERS, CONTENT_SIGNAL, renderRobotsTxt } from "@/lib/robots-txt";

vi.mock("@/lib/config", () => import("@/tests/helpers/public-site").then((m) => m.liveConfigModule()));
const state = vi.hoisted(() => ({ repos: undefined as unknown as import("@/lib/data/repos").Repos }));
vi.mock("@/lib/data/server", () => ({ getServiceRepos: () => state.repos }));

import { GET } from "@/app/robots.txt/route";

const fetchRobots = async (host: string) => {
  const response = await GET(new Request("https://example.test/robots.txt", { headers: { host } }));
  return { response, text: await response.text() };
};

/** Groups of a robots.txt: the user agents, then their rules, split on blank lines. */
function groups(text: string) {
  return text
    .trim()
    .split("\n\n")
    .filter((block) => block.startsWith("User-agent:"))
    .map((block) => {
      const lines = block.split("\n");
      return { agents: lines.filter((l) => l.startsWith("User-agent: ")).map((l) => l.slice(12)), rules: lines.filter((l) => !l.startsWith("User-agent: ")) };
    });
}

beforeEach(() => {
  state.repos = createInMemoryRepos(new InMemoryDataset({}));
});

describe("robots.txt", () => {
  it("is plain text that ends with a newline, on every host", async () => {
    for (const host of [ROOT_HOST, new URL(APP_URL).host, "preview-abc.vercel.app"]) {
      const { response, text } = await fetchRobots(host);
      expect(response.headers.get("content-type")).toMatch(/^text\/plain/);
      expect(text.endsWith("\n")).toBe(true);
      expect(text.endsWith("\n\n")).toBe(false);
    }
  });

  it("keeps the AI training crawlers out entirely, every one named", async () => {
    const { text } = await fetchRobots(ROOT_HOST);
    const blocked = groups(text).find((g) => g.rules.includes("Disallow: /") && g.agents.length > 1);
    expect(blocked?.agents).toEqual([...AI_TRAINING_CRAWLERS]);
    expect(blocked?.rules).toEqual(["Disallow: /"]);
    expect(AI_TRAINING_CRAWLERS).toEqual(expect.arrayContaining(["GPTBot", "ClaudeBot", "Google-Extended", "CCBot", "anthropic-ai", "Applebot-Extended", "Meta-ExternalAgent", "Bytespider"]));
  });

  it("states the content signal for everyone: search and answers yes, training no", async () => {
    const { text } = await fetchRobots(ROOT_HOST);
    expect(CONTENT_SIGNAL).toBe("Content-Signal: search=yes, ai-input=yes, ai-train=no");
    expect(groups(text)[0]).toEqual({ agents: ["*"], rules: [CONTENT_SIGNAL, "Allow: /", "Disallow: /api/", "Disallow: /admin/"] });
  });

  it("puts every rule under a User-agent and every Sitemap as an absolute address", async () => {
    const { text } = await fetchRobots(ROOT_HOST);
    const lines = text.trim().split("\n");
    let seenAgent = false;
    for (const line of lines) {
      if (line === "" || line.startsWith("Sitemap: ")) continue;
      if (line.startsWith("User-agent: ")) seenAgent = true;
      else expect(seenAgent, `${line} comes before any User-agent`).toBe(true);
    }
    expect(lines.filter((l) => l.startsWith("Sitemap: ")).every((l) => /^Sitemap: https:\/\//.test(l))).toBe(true);
  });

  it("lists the root host's own sitemap and the writers' there", async () => {
    const { text } = await fetchRobots(ROOT_HOST);
    expect(text).toContain(`Sitemap: ${SITE_URL}/sitemap.xml\nSitemap: ${SITE_URL}/w/sitemap/0.xml\n`);
  });

  it("lists only the Bookshelf sitemap on the app host, and the same rules", async () => {
    const root = await fetchRobots(ROOT_HOST);
    const app = await fetchRobots(new URL(APP_URL).host);
    expect(app.text).toContain(`Sitemap: ${APP_URL}/sitemap.xml\n`);
    expect(app.text).not.toContain("/w/sitemap/");
    expect(app.text.split("Sitemap:")[0]).toBe(root.text.split("Sitemap:")[0]);
  });

  it("renders no Sitemap block when there are none", () => {
    expect(renderRobotsTxt([]).endsWith("Disallow: /\n")).toBe(true);
  });
});
