"use client";

import { useEffect, useRef, useState } from "react";

/** Starts a little before the band scrolls into view, so the first frames are there when it arrives. */
const NEAR_VIEWPORT = "200px";

/** A browser that asks to save data (the "Data Saver" mode) says so here; it is not in the standard types. */
function savesData(): boolean {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return connection?.saveData === true;
}

/**
 * The looping clip behind a Section's words (a Mux MP4 file, see src/lib/landing/background-video.ts). It is drawn over the Section's
 * own picture, which stays the poster: the page paints with the picture, and the clip fades in over it only once it is really playing.
 *
 * - Never audio: `muted` and no controls; `aria-hidden`, as it is decoration.
 * - `playsInline` and `muted` so a phone plays it in place and allows autoplay.
 * - Nothing is downloaded or played when the visitor prefers reduced motion or asks to save data: the picture stays.
 * - The file is only fetched once the band is near the viewport, plays while it is in view and pauses when it scrolls away.
 * - A file that can't load (the MP4 not made yet, or a wrong id) leaves the picture as it was.
 */
export default function SectionVideo({ src, poster }: { src: string; poster?: string | null }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [allowed, setAllowed] = useState(false);
  const [visible, setVisible] = useState(false);
  // Sticky: the file is requested the first time the band is near, and stays loaded after that.
  const [started, setStarted] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);

  // Decide on the client, after the first paint: the server renders no <video>, so the poster is what paints first.
  useEffect(() => {
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const decide = () => setAllowed(!(reduced?.matches ?? false) && !savesData());
    decide();
    reduced?.addEventListener?.("change", decide);
    return () => reduced?.removeEventListener?.("change", decide);
  }, []);

  useEffect(() => {
    const video = ref.current;
    if (!allowed || !video || typeof IntersectionObserver === "undefined") return;
    const watcher = new IntersectionObserver(
      (entries) => {
        const last = entries[entries.length - 1];
        if (!last) return;
        setVisible(last.isIntersecting);
        if (last.isIntersecting) setStarted(true);
      },
      { rootMargin: NEAR_VIEWPORT },
    );
    watcher.observe(video);
    return () => watcher.disconnect();
  }, [allowed]);

  useEffect(() => {
    const video = ref.current;
    if (!video || !started) return;
    if (visible) {
      // A play() the browser refuses (a battery saver, say) is not an error worth showing: the picture stays.
      void video.play?.()?.catch(() => undefined);
    } else {
      video.pause?.();
    }
  }, [visible, started]);

  // Not allowed (or it failed): no <video> at all, so nothing is requested and the Section's picture is all there is.
  if (!allowed || failed) return null;
  return (
    <video
      ref={ref}
      src={started ? src : undefined}
      poster={poster ?? undefined}
      muted
      loop
      playsInline
      preload="none"
      aria-hidden="true"
      tabIndex={-1}
      disablePictureInPicture
      disableRemotePlayback
      onPlaying={() => setPlaying(true)}
      onError={() => setFailed(true)}
      className="absolute inset-0 h-full w-full object-cover transition-opacity duration-500"
      style={{ opacity: playing ? 1 : 0 }}
      data-section-video=""
    />
  );
}
