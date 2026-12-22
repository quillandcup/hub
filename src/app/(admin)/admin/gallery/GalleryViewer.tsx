"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent } from "react";
import { useTheme } from "next-themes";
import Icon from "@/components/Icon";
import { PillFilter } from "@/components/PillFilter";
import Tooltip from "@/components/Tooltip";
import { carryOptions, carryStep, filterGalleryEntries, optionShownOn, type GalleryEntry } from "@/lib/gallery/entry-types";
import { frameUrl, type GalleryTheme, type GalleryViewState } from "@/lib/gallery/view-state";
import {
  NAV_DEFAULT,
  NAV_OPEN_KEY,
  NAV_STEP,
  NAV_MAX,
  NAV_MIN,
  NAV_WIDTH_KEY,
  PREVIEW_PADDING,
  clampNavWidth,
  parseStoredNavOpen,
  parseStoredNavWidth,
  previewScale,
  type ZoomMode,
} from "@/lib/gallery/layout";
import { MODELS_BY_CLASS, modelSize } from "@/app/(admin)/admin/pages/[slug]/devices";

const FIELD = "rounded-lg border border-slate-300 bg-white max-w-[12rem] px-2 py-1 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-plum-500 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-300";
const LABEL = "flex items-center gap-1.5 text-sm font-medium text-slate-700 dark:text-slate-300";

const THEME_OPTIONS = [
  { id: "light", label: "Light" },
  { id: "dark", label: "Dark" },
] as const;

const DEVICE_OPTIONS = [
  { id: "desktop", label: "Desktop" },
  { id: "tablet", label: "Tablet" },
  { id: "phone", label: "Phone" },
] as const;

const ZOOM_OPTIONS = [
  { id: "fit", label: "Fit" },
  { id: "full", label: "100%" },
] as const;

function readStored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function store(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // A browser that refuses storage keeps the layout for this visit only.
  }
}

/** The size of an element, kept up to date as the window or the panels around it change. */
function useElementSize<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const attach = useCallback((node: T | null) => {
    ref.current = node;
    if (node) setSize({ width: node.clientWidth, height: node.clientHeight });
  }, []);
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setSize({ width: node.clientWidth, height: node.clientHeight }));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [attach, size] as const;
}

/**
 * The Demo gallery: a searchable tree of what the Hub can show, the controls that vary it, and a real frame (an iframe, so the
 * component's own container and viewport queries apply at the chosen size) with the real component in it. It fills the screen
 * below the staff header: a one-line toolbar, a nav that is resized by its edge and can be hidden (both remembered), and a preview
 * that scales the chosen device down to fit, so nothing scrolls the page.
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
  const [modelName, setModelName] = useState<Record<"tablet" | "phone", string>>({
    tablet: MODELS_BY_CLASS.tablet[0].name,
    phone: MODELS_BY_CLASS.phone[0].name,
    // A model named in the address belongs to the device it was saved with.
    ...(initial.device !== "desktop" && initial.model ? { [initial.device]: initial.model } : {}),
  });
  const [navWidth, setNavWidth] = useState(NAV_DEFAULT);
  const [navOpen, setNavOpen] = useState(true);
  const [zoom, setZoom] = useState<ZoomMode>("fit");
  const [paneRef, pane] = useElementSize<HTMLDivElement>();
  const drag = useRef<{ startX: number; startWidth: number } | null>(null);

  const entry = entries.find((e) => e.id === state.entry) ?? entries[0];
  const persona = entry?.personas.find((p) => p.id === state.persona) ?? entry?.personas[0];
  // Until the page knows the colour scheme the viewer itself is in, there is nothing to start the frame in.
  const theme: GalleryTheme | null = state.theme ?? (!hydrated ? null : resolvedTheme === "dark" ? "dark" : resolvedTheme === "light" ? "light" : null);

  const shown = useMemo(() => filterGalleryEntries(entries, query), [entries, query]);
  const sections = useMemo(() => [...new Set(shown.map((e) => e.section))], [shown]);

  // What was chosen last time (the nav's width, and whether it was open) comes back after the page is hydrated; a small screen starts with the nav closed unless it was opened before.
  useEffect(() => {
    const rawOpen = readStored(NAV_OPEN_KEY);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a client-only saved value, applied after hydration
    setNavWidth(parseStoredNavWidth(readStored(NAV_WIDTH_KEY)));
    setNavOpen(rawOpen === null ? window.innerWidth >= 900 : parseStoredNavOpen(rawOpen));
  }, []);

  useEffect(() => {
    if (!entry || !persona) return;
    const url = new URL(window.location.href);
    const chosenModel = state.device === "desktop" ? undefined : modelName[state.device];
    url.search = new URLSearchParams({
      entry: entry.id,
      persona: persona.id,
      step: state.step,
      device: state.device,
      ...(chosenModel ? { model: chosenModel } : {}),
      ...state.options,
      ...(state.theme ? { theme: state.theme } : {}),
    }).toString();
    window.history.replaceState(null, "", url);
  }, [entry, persona, state.step, state.device, state.theme, state.options, modelName]);

  if (!entry || !persona) return <p className="p-6 text-sm text-slate-700 dark:text-slate-300">Nothing is in the gallery yet.</p>;

  // Choosing another entry keeps what the controls share (the step by its label, the device, the colour scheme, the options the new entry also has); the persona is the entry's own, so it starts on the first.
  const currentStepLabel = persona.steps[Number(state.step)];
  const pick = (e: GalleryEntry) =>
    setState((s) => ({ ...s, entry: e.id, persona: e.personas[0]?.id ?? "", step: carryStep(currentStepLabel, e.personas[0]?.steps ?? []), options: carryOptions(s.options, e.options) }));
  const pickPersona = (id: string) => setState((s) => ({ ...s, persona: id, step: carryStep(currentStepLabel, entry.personas.find((p) => p.id === id)?.steps ?? []) }));
  const pickDevice = (id: GalleryViewState["device"]) => setState((s) => ({ ...s, device: id }));
  const toggle = (section: string) =>
    setClosed((cur) => {
      const next = new Set(cur);
      if (!next.delete(section)) next.add(section);
      return next;
    });

  const changeNavWidth = (width: number) => {
    const next = clampNavWidth(width);
    setNavWidth(next);
    store(NAV_WIDTH_KEY, String(next));
  };
  const changeNavOpen = (open: boolean) => {
    setNavOpen(open);
    store(NAV_OPEN_KEY, open ? "1" : "0");
  };
  const onResizeStart = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    drag.current = { startX: e.clientX, startWidth: navWidth };
  };
  const onResizeMove = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current) setNavWidth(clampNavWidth(drag.current.startWidth + e.clientX - drag.current.startX));
  };
  const onResizeEnd = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    changeNavWidth(drag.current.startWidth + e.clientX - drag.current.startX);
    drag.current = null;
  };
  const onResizeKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowLeft") changeNavWidth(navWidth - NAV_STEP);
    else if (e.key === "ArrowRight") changeNavWidth(navWidth + NAV_STEP);
    else if (e.key === "Home") changeNavWidth(NAV_MIN);
    else if (e.key === "End") changeNavWidth(NAV_MAX);
    else return;
    e.preventDefault();
  };

  const device = state.device;
  // The entry's own controls that apply to the step on screen; only their values go to the frame.
  const shownControls = (entry.options ?? []).filter((o) => optionShownOn(o, currentStepLabel));
  const shownOptions = Object.fromEntries(shownControls.map((o) => [o.id, state.options[o.id]]));
  const model = device === "desktop" ? null : (MODELS_BY_CLASS[device].find((m) => m.name === modelName[device]) ?? MODELS_BY_CLASS[device][0]);
  const size = model ? modelSize(model) : null;
  const scale = size ? previewScale(zoom, pane, size) : 1;

  return (
    <div className="flex h-full min-h-0 flex-col bg-white dark:bg-slate-950">
      <div role="group" aria-label="Controls" className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-slate-200 px-3 py-2 dark:border-slate-700">
        <Tooltip content={navOpen ? "Hide the list" : "Show the list"}>
          <button
            type="button"
            aria-label={navOpen ? "Hide the list" : "Show the list"}
            aria-expanded={navOpen}
            onClick={() => changeNavOpen(!navOpen)}
            className="rounded-lg p-1.5 text-slate-700 hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-plum-500 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <Icon name="sidebar" />
          </button>
        </Tooltip>
        <h1 className="sr-only">Demo gallery</h1>
        <h2 className="max-w-[16rem] truncate text-sm font-semibold text-slate-800 dark:text-slate-100">
          {entry.title}
        </h2>
        <label className={LABEL}>
          {entry.personaLabel ?? "Persona"}
          <select value={persona.id} onChange={(e) => pickPersona(e.target.value)} className={FIELD}>
            {entry.personas.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        {persona.steps.length > 0 && (
          <label className={LABEL}>
            {entry.stepLabel ?? "Start on"}
            <select value={state.step} onChange={(e) => setState((s) => ({ ...s, step: e.target.value }))} className={FIELD}>
              {persona.steps.map((label, i) => (
                <option key={label} value={String(i)}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        )}
        {shownControls.map((o) => (
          <label key={o.id} className={LABEL}>
            {o.label}
            <select value={state.options[o.id]} onChange={(e) => setState((s) => ({ ...s, options: { ...s.options, [o.id]: e.target.value } }))} className={FIELD}>
              {o.choices.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
        ))}
        <PillFilter ariaLabel="Colour scheme" variant="segmented" size="sm" options={THEME_OPTIONS} value={theme ?? "light"} onChange={(id) => setState((s) => ({ ...s, theme: id }))} />
        <PillFilter ariaLabel="Device" variant="segmented" size="sm" options={DEVICE_OPTIONS} value={device} onChange={pickDevice} />
        {device !== "desktop" && model && (
          <>
            <label className={LABEL}>
              Model
              <select value={model.name} onChange={(e) => setModelName((cur) => ({ ...cur, [device]: e.target.value }))} className={FIELD}>
                {MODELS_BY_CLASS[device].map((m) => (
                  <option key={m.name} value={m.name}>
                    {m.name} ({m.width} x {m.height})
                  </option>
                ))}
              </select>
            </label>
            <div className="flex items-center gap-2">
              <PillFilter ariaLabel="Zoom" variant="segmented" size="sm" options={ZOOM_OPTIONS} value={zoom} onChange={setZoom} />
              <span className="text-xs text-slate-600 dark:text-slate-400" aria-live="polite">
                {Math.round(scale * 100)}%
              </span>
            </div>
          </>
        )}
      </div>

      <div className="flex min-h-0 flex-1">
        {navOpen && (
          <>
            <nav aria-label="Gallery" style={{ width: navWidth }} className="flex min-h-0 shrink-0 flex-col overflow-y-auto p-3">
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search the gallery"
                aria-label="Search the gallery"
                className={`${FIELD} w-full max-w-none`}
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
                          <Icon name="chevron" className={`h-4 w-4 shrink-0 transition-transform ${open ? "" : "-rotate-90"}`} />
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
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize the list"
              aria-valuemin={NAV_MIN}
              aria-valuemax={NAV_MAX}
              aria-valuenow={navWidth}
              tabIndex={0}
              onPointerDown={onResizeStart}
              onPointerMove={onResizeMove}
              onPointerUp={onResizeEnd}
              onPointerCancel={onResizeEnd}
              onKeyDown={onResizeKey}
              className="w-1.5 shrink-0 cursor-col-resize touch-none bg-slate-200 hover:bg-plum-400 focus:bg-plum-500 focus:outline-none dark:bg-slate-700 dark:hover:bg-plum-500"
            />
          </>
        )}

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {/* The frame is fitted to this pane; at 100% a device larger than the pane scrolls here, so it takes the keyboard too. */}
          <div ref={paneRef} role="region" aria-label="Preview" tabIndex={0} className="min-h-0 flex-1 overflow-auto bg-slate-100 dark:bg-slate-900">
            {theme &&
              (size ? (
                <div className="flex min-h-full w-max min-w-full" style={{ padding: PREVIEW_PADDING }}>
                  <div className="m-auto shrink-0" style={{ width: size.width * scale, height: size.height * scale }}>
                    <iframe
                      key={`${entry.id}-${persona.id}`}
                      title={`${entry.title}: ${persona.label}`}
                      src={frameUrl({ entry: entry.id, persona: persona.id, step: state.step, theme, device, model: model?.name, options: shownOptions })}
                      data-scale={scale}
                      style={{ width: size.width, height: size.height, transform: `scale(${scale})`, transformOrigin: "0 0" }}
                      className="block max-w-none rounded-lg border border-slate-300 bg-white dark:border-slate-600"
                    />
                  </div>
                </div>
              ) : (
                <iframe
                  key={`${entry.id}-${persona.id}`}
                  title={`${entry.title}: ${persona.label}`}
                  src={frameUrl({ entry: entry.id, persona: persona.id, step: state.step, theme, device, model: model?.name, options: shownOptions })}
                  className="block h-full w-full border-0 bg-white"
                />
              ))}
          </div>
          <p className="line-clamp-2 border-t border-slate-200 px-3 py-1.5 text-xs text-slate-600 dark:border-slate-700 dark:text-slate-400">
            <span className="text-slate-700 dark:text-slate-300">{persona.description}</span>
            {" "}
            <span>
              Drawn as of <time dateTime={persona.now}>{persona.now.slice(0, 10)}</time>, not today. The data is invented.
            </span>
            {entry.note && <span className="ml-1 text-slate-700 dark:text-slate-300">{entry.note}</span>}
          </p>
        </div>
      </div>
    </div>
  );
}
