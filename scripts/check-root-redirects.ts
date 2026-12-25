// Checks what the public site's root host answers for a list of old Kajabi, Hub and public URLs, without following redirects.
// Run it after the cutover (and against a deployment before it): it exits non-zero when any URL answers differently than expected.
//
//   pnpm check:redirects                         the public site (config/app.ts siteUrl) and scripts/data/redirect-check-urls.txt
//   pnpm check:redirects https://<some-host>     another base URL; add --host quillandcup.com to send that Host header
//   pnpm check:redirects --file other-list.txt   another list (format: the top of scripts/data/redirect-check-urls.txt)
//   pnpm check:redirects --methods               also HEAD and POST (empty body) a few redirecting URLs
//
// Every alias host of the public site (config siteAliasHosts) is checked too: the whole list must 307 to the root, path and query kept.
// With no alias hosts configured that pass is skipped and says so.
//
// Read-only: it sends GET requests (and with --methods HEAD and POSTs with an empty body to a few URLs of our own site, which only redirect). The expected outcomes come from the config (src/lib/config.ts), see scripts/root-redirect-check.ts.
import { readFileSync } from "node:fs";
import path from "node:path";
import http from "node:http";
import https from "node:https";
import { outboundHeaders } from "../src/lib/http/outbound";
import { SITE_ALIAS_HOSTS } from "../src/lib/config";
import { aliasTargets, expectedFor, formatTable, methodSample, parseArgs, parseUrlList, rowOk, type CheckEntry, type Row } from "./root-redirect-check";

/** One GET without following redirects. node:http rather than fetch, because fetch cannot send a Host header of its own. */
function request(method: string, url: string, host: string | null): Promise<{ status: number; location: string | null }> {
  const client = url.startsWith("https:") ? https : http;
  return new Promise((resolve, reject) => {
    const headers = outboundHeaders(host ? { host } : {});
    const req = client.request(url, { method, headers: method === "POST" ? { ...headers, "content-length": "0" } : headers }, (res) => {
      res.resume();
      resolve({ status: res.statusCode ?? 0, location: typeof res.headers.location === "string" ? res.headers.location : null });
    });
    req.on("error", reject);
    req.setTimeout(15000, () => req.destroy(new Error("timed out")));
    req.end();
  });
}

async function check(entries: readonly CheckEntry[], target: { base: string; host: string | null }, method: string, label: string): Promise<Row[]> {
  const rows: Row[] = [];
  for (const entry of entries) {
    const expected = expectedFor(entry);
    const shown = `${label}${entry.path}`;
    try {
      rows.push({ path: shown, expected, actual: await request(method, `${target.base}${entry.path}`, target.host) });
    } catch (error) {
      rows.push({ path: shown, expected, actual: { error: error instanceof Error ? error.message : String(error) } });
    }
  }
  return rows;
}

async function main() {
  const { base, file, host, methods } = parseArgs(process.argv.slice(2), path.join(__dirname, "data/redirect-check-urls.txt"));
  const entries = parseUrlList(readFileSync(file, "utf8"));
  const rows: Row[] = await check(entries, { base, host }, "GET", "");
  if (methods) {
    for (const method of ["HEAD", "POST"]) rows.push(...(await check(methodSample(entries), { base, host }, method, `${method} `)));
  }
  if (SITE_ALIAS_HOSTS.length === 0) console.log("No alias hosts configured (siteAliasHosts is empty): the alias pass is skipped.\n");
  for (const target of aliasTargets(base, host)) {
    rows.push(...(await check(entries.map((e) => ({ ...e, expect: "alias" as const })), target, "GET", `[alias ${target.host ?? new URL(target.base).host}] `)));
  }
  console.log(formatTable(rows));
  if (!rows.every(rowOk)) process.exit(1);
}

void main();
