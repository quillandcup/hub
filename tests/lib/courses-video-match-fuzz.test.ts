import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { COPY_DURATION_TOLERANCE_SECONDS, durationsMatch, fingerprintSize, shortlistCopies } from "@/lib/courses/video-match";
import { videoRow } from "../helpers/course-fixtures";

// The cheap copy check decides which sources are worth a full download, so it must never throw on what a
// fingerprint or a duration column holds, and its shortlist must stay inside the rules it states.

const seconds = fc.double({ min: 0, max: 100_000, noNaN: true });

describe("durationsMatch", () => {
  it("is symmetric and holds exactly within the tolerance", () => {
    fc.assert(
      fc.property(seconds, seconds, (a, b) => {
        expect(durationsMatch(a, b)).toBe(durationsMatch(b, a));
        expect(durationsMatch(a, b)).toBe(Math.abs(a - b) <= COPY_DURATION_TOLERANCE_SECONDS);
      }),
      { numRuns: 300 }
    );
  });

  it("never matches an unknown or unreadable duration", () => {
    fc.assert(fc.property(seconds, fc.constantFrom(null, undefined, "", "abc", "NaN", "Infinity"), (a, b) => {
      expect(durationsMatch(a, b)).toBe(false);
    }), { numRuns: 100 });
  });
});

describe("fingerprintSize", () => {
  it("reads back the size it was built from and never throws on anything else", () => {
    fc.assert(
      fc.property(fc.nat(), fc.string(), fc.string(), (size, etag, stamp) => {
        expect(fingerprintSize(`${size}|${etag}|${stamp}`)).toBe(size);
      }),
      { numRuns: 300 }
    );
    fc.assert(fc.property(fc.string({ unit: "binary" }), (text) => {
      expect(() => fingerprintSize(text)).not.toThrow();
    }), { numRuns: 300 });
  });
});

describe("shortlistCopies", () => {
  it("only offers other media ids of a similar length and the same known size, whatever the pool holds", () => {
    const video = fc.record({
      key: fc.constantFrom("a", "b", "c", "d"),
      duration: fc.option(seconds, { nil: null }),
      size: fc.option(fc.integer({ min: 0, max: 3 }), { nil: null }),
    });
    fc.assert(
      fc.property(fc.array(video, { maxLength: 12 }), fc.constantFrom("a", "b", "c", "d"), seconds, fc.option(fc.integer({ min: 0, max: 3 }), { nil: null }), (pool, mediaId, duration, sizeBytes) => {
        const rows = pool.map((v, i) => videoRow({ id: `v${i}`, source_key: v.key, duration_seconds: v.duration, source_fingerprint: v.size === null ? null : `${v.size}|e|s` }));
        const shortlist = shortlistCopies({ mediaId, durationSeconds: duration, sizeBytes }, rows);
        for (const v of shortlist) {
          expect(v.source_key).not.toBe(mediaId);
          expect(durationsMatch(duration, v.duration_seconds)).toBe(true);
          expect(fingerprintSize(v.source_fingerprint)).toBe(sizeBytes);
        }
        if (sizeBytes === null) expect(shortlist).toEqual([]);
      }),
      { numRuns: 300 }
    );
  });
});
