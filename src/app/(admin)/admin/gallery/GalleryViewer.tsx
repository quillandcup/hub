"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useTheme } from "next-themes";
import Icon from "@/components/Icon";
import { PillFilter } from "@/components/PillFilter";
import { filterGalleryEntries, type GalleryEntry } from "@/lib/gallery/registry";
import { frameUrl, type GalleryTheme, type GalleryViewState } from "@/lib/gallery/view-state";
import { MODELS_BY_CLASS, modelSize } from "@/app/(admin)/admin/pages/[slug]/devices";

const FIELD = "rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-plum-500 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-300";

const THEME_OPTIONS = [
  { id: "light", label: "Light" },
  { id: "dark", label: "Dark" },
] as const;

const DEVICE_OPTIONS = [
  { id: "desktop", label: "Desktop" },
  { id: "tablet", label: "Tablet" },
  { id: "phone", label: "Phone" },
] as const;

/**
 * The Demo gallery: a searchable tree of what the Hub can show, the controls that vary it, and a real frame (an iframe, so the
 * component's own container and viewport queries apply at the chosen size) with the real component in it.
 */
export default function GalleryViewer({ entries, initial }: { entries: readonly GalleryEntry[]; initial: GalleryViewState }) {
  const { resolvedTheme } = useTheme();
  // The server cannot know the colour scheme, and the theme provider answers from the device on the very first client render: wait for the page to be hydrated, or the frame would be a mismatch.
  const hydrated = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  const [state, setState] = useState(initial);
  const [query, setQuery] = useState("");
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [modelName, setModelName] = useState<Record<"tablet" | "phone", string>>({ tablet: MODELS_BY_CLASS.tablet[0].name, phone: MODELS_BY_CLASS.phone[0].name });

  const entry = entries.find((e) => e.id === state.entry) ?? entries[0];
  const persona = entry?.personas.find((p) => p.id === state.persona) ?? entry?.personas[0];
  // Until the page knows the colour scheme the viewer itself is in, there is nothing to start the frame in.
  const theme: GalleryTheme | null = state.theme ?? (!hydrated ? null : resolvedTheme === "dark" ? "dark" : resolvedTheme === "light" ? "light" : null);

  const shown = useMemo(() => filterGalleryEntries(entries, query), [entries, query]);
  const sections = useMemo(() => [...new Set(shown.map((e) => e.section))], [shown]);

  useEffect(() => {
    if (!entry || !persona) return;
    const url = new URL(window.location.href);
    url.search = new URLSearchParams({ entry: entry.id, persona: persona.id, step: state.step, device: state.device, ...(state.theme ? { theme: state.theme } : {}) }).toString();
    window.history.replaceState(null, "", url);
  }, [entry, persona, state.step, state.device, state.theme]);

  if (!entry || !persona) return <p className="text-sm text-slate-700 dark:text-slate-300">Nothing is in the gallery yet.</p>;

  const pick = (e: GalleryEntry) => setState((s) => ({ ...s, entry: e.id, persona: e.personas[0]?.id ?? "", step: "0" }));
  const toggle = (section: string) =>
    setClosed((cur) => {
      const next = new Set(cur);
      if (!next.delete(section)) next.add(section);
      return next;
    });

  const device = state.device;
  const model = device === "desktop" ? null : (MODELS_BY_CLASS[device].find((m) => m.name === modelName[device]) ?? MODELS_BY_CLASS[device][0]);
  const size = model ? modelSize(model) : null;

  return (
    <div className="@container">
     <div className="flex flex-col gap-6 @split:flex-row">
      <nav aria-label="Gallery" className="w-full shrink-0 @split:w-72">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search the gallery"
          aria-label="Search the gallery"
          className={`${FIELD} w-full`}
        />
        {shown.length === 0 ? (
          <p className="mt-3 text-sm text-slate-700 dark:text-slate-300">Nothing matches &ldquo;{query}&rdquo;.</p>
        ) : (
          <ul className="mt-3 space-y-1">
            {sections.map((section) => {
              // A search shows what it found, so a folder closed earlier does not hide a match.
              const open = query.trim() !== "" || !closed.has(section);
              return (
                <li key={section}>
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => toggle(section)}
                    className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-slate-800"
                  >
                    <Icon name="chevron" className={`h-4 w-4 transition-transform ${open ? "" : "-rotate-90"}`} />
                    <Icon name="folder" />
                    {section}
                  </button>
                  {open && (
                    <ul className="ml-6 mt-1 space-y-1 border-l border-slate-200 pl-2 dark:border-slate-700">
                      {shown
                        .filter((e) => e.section === section)
                        .map((e) => (
                          <li key={e.id}>
                            <button
                              type="button"
                              aria-current={e.id === entry.id ? "page" : undefined}
                              onClick={() => pick(e)}
                              className={`w-full rounded px-2 py-1.5 text-left text-sm ${
                                e.id === entry.id ? "bg-plum-600 text-white" : "text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                              }`}
                            >
                              {e.title}
                            </button>
                          </li>
                        ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </nav>

      <div className="min-w-0 flex-1">
        <h2 className="text-lg font-semibold">{entry.title}</h2>
        <p className="mt-1 text-sm text-slate-700 dark:text-slate-300">{persona.description}</p>
        <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
          Drawn as of <time dateTime={persona.now}>{persona.now.slice(0, 10)}</time>, not today. The data is invented.
        </p>

        <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-3" role="group" aria-label="Controls">
          <label className="flex items-center gap-2 text-sm font-medium text-slate-700 dark:text-slate-300">
            Persona
            <select
              value={persona.id}
              onChange={(e) => setState((s) => ({ ...s, persona: e.target.value, step: "0" }))}
              className={FIELD}
            >
              {entry.personas.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          {persona.steps.length > 0 && (
            <label className="flex items-center gap-2 text-sm font-medium text-slate-700 dark:text-slate-300">
              Start on
              <select value={state.step} onChange={(e) => setState((s) => ({ ...s, step: e.target.value }))} className={FIELD}>
                {persona.steps.map((label, i) => (
                  <option key={label} value={String(i)}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <PillFilter
            ariaLabel="Colour scheme"
            variant="segmented"
            options={THEME_OPTIONS}
            value={theme ?? "light"}
            onChange={(id) => setState((s) => ({ ...s, theme: id }))}
          />
          <PillFilter ariaLabel="Device" variant="segmented" options={DEVICE_OPTIONS} value={device} onChange={(id) => setState((s) => ({ ...s, device: id }))} />
          {device !== "desktop" && model && (
            <label className="flex items-center gap-2 text-sm font-medium text-slate-700 dark:text-slate-300">
              Model
              <select value={model.name} onChange={(e) => setModelName((cur) => ({ ...cur, [device]: e.target.value }))} className={FIELD}>
                {MODELS_BY_CLASS[device].map((m) => (
                  <option key={m.name} value={m.name}>
                    {m.name} ({m.width} x {m.height})
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        {/* A frame larger than the room scrolls here, so the area takes the keyboard too. */}
        <div role="region" aria-label="Preview" tabIndex={0} className="mt-4 overflow-auto rounded-xl border border-slate-200 bg-slate-100 p-4 dark:border-slate-700 dark:bg-slate-900">
          {theme && (
            <iframe
              key={`${entry.id}-${persona.id}`}
              title={`${entry.title}: ${persona.label}`}
              src={frameUrl({ entry: entry.id, persona: persona.id, step: state.step, theme })}
              style={size ? { width: size.width, height: size.height } : undefined}
              className={`mx-auto block rounded-lg border border-slate-300 bg-white dark:border-slate-600 ${size ? "" : "h-[48rem] w-full"}`}
            />
          )}
        </div>
        {entry.note && <p className="mt-3 text-sm text-slate-700 dark:text-slate-300">{entry.note}</p>}
      </div>
     </div>
    </div>
  );
}
