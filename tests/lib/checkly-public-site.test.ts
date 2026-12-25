import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import appConfig from "@/config/app";
import {
  aliasRedirectMonitors,
  coursesMonitor,
  homepageMonitor,
} from "@/config/checkly/__checks__/public-site-monitors";

const source = {
  siteUrl: "https://site.example.test/",
  siteAliasHosts: ["www.site.example.test", "alias.site.example.test"],
  kajabiCoursesUrl: "https://courses.site.example.test",
};

describe("public site Checkly monitors", () => {
  it("derive the homepage check from the site URL in config", () => {
    const home = homepageMonitor();
    expect(home.url).toBe(`${appConfig.siteUrl.replace(/\/+$/, "")}/`);
    expect(home.marker).toContain(appConfig.siteUrl.replace(/\/+$/, ""));
    expect(homepageMonitor(source)).toEqual({
      url: "https://site.example.test/",
      marker: '<link rel="canonical" href="https://site.example.test"',
    });
  });

  it("redirects every alias host to the site URL", () => {
    expect(aliasRedirectMonitors(source)).toEqual([
      { host: "www.site.example.test", url: "https://www.site.example.test/", location: "https://site.example.test/" },
      { host: "alias.site.example.test", url: "https://alias.site.example.test/", location: "https://site.example.test/" },
    ]);
    expect(aliasRedirectMonitors().map((m) => m.host)).toEqual([...appConfig.siteAliasHosts]);
  });

  it("declares no alias check when there are no alias hosts", () => {
    expect(aliasRedirectMonitors({ ...source, siteAliasHosts: [] })).toEqual([]);
  });

  it("derives the courses check from the Kajabi courses URL in config", () => {
    expect(coursesMonitor(source)).toEqual({ url: "https://courses.site.example.test/" });
    expect(coursesMonitor().url).toBe(`${appConfig.kajabiCoursesUrl.replace(/\/+$/, "")}/`);
  });

  it("keeps hostnames out of the check definitions", () => {
    const dir = path.join(process.cwd(), "config", "checkly", "__checks__");
    for (const file of ["public-site.check.ts", "public-site-monitors.ts"]) {
      expect(fs.readFileSync(path.join(dir, file), "utf8"), file).not.toMatch(/quillandcup\.com/);
    }
  });

  it("uses API checks, which do not count against the uptime monitor limit", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "config", "checkly", "__checks__", "public-site.check.ts"), "utf8");
    expect(src).not.toMatch(/new (UrlMonitor|TcpMonitor)\(/);
    expect(src).toMatch(/new ApiCheck\(/);
  });
});
