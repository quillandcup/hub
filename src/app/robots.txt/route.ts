import { renderRobotsTxt, robotsSitemaps } from "@/lib/robots-txt";

// The list of sitemaps grows with the public pages and depends on the host asked, so it is built when asked for, not at build.
export const dynamic = "force-dynamic";

/**
 * robots.txt, from a route handler because Next's `robots.ts` cannot write a `Content-Signal` line (src/lib/robots-txt.ts has the
 * rules: what crawlers may fetch, the AI training crawlers kept out, which sitemaps each host lists).
 */
export async function GET(request: Request) {
  const body = renderRobotsTxt(await robotsSitemaps(request.headers.get("host")));
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
