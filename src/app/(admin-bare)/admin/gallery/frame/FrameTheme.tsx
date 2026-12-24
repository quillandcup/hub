"use client";

import { useEffect } from "react";
import type { GalleryTheme } from "@/lib/gallery/view-state";

/**
 * Puts this document in the colour scheme the gallery asked for. The frame shares its address space with the staff area, so it
 * cannot use the shared theme setting (writing it would flip the viewer around it too); it sets the `dark` class itself and puts it
 * back whenever the theme provider rewrites the class.
 */
export default function FrameTheme({ theme }: { theme: GalleryTheme }) {
  useEffect(() => {
    const root = document.documentElement;
    const apply = () => {
      if (root.classList.contains("dark") !== (theme === "dark")) root.classList.toggle("dark", theme === "dark");
      root.style.colorScheme = theme;
    };
    apply();
    const watch = new MutationObserver(apply);
    watch.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => watch.disconnect();
  }, [theme]);
  return null;
}
