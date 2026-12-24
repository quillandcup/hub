// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";

vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));

import EventZoomAttendees from "@/app/(admin)/admin/events/[slug]/EventZoomAttendees";
import type { EventZoomAttendance, ZoomAttendee } from "@/lib/event-zoom-attendance";

const EVENT = "evt_AAAAAAAAAAA1";
const person = (n: number, over: Partial<ZoomAttendee> = {}): ZoomAttendee => ({
  member_id: `mbr_AAAAAAAAAAA${n}`,
  member_name: `Member ${n}`,
  member_real_name: null,
  member_status: "active",
  minutes: 90,
  first_join: "2097-01-10T12:00:00Z",
  bought_ticket: false,
  is_host: false,
  ...over,
});

let calls: { url: string; method: string; body: unknown }[];
let zoom: EventZoomAttendance | { error: string };
let zoomOk: boolean;
let failAdds: boolean;
const loaded = (over: Partial<EventZoomAttendance> = {}): EventZoomAttendance => ({ hasZoomAttendance: true, minMinutes: 5, attendees: [], briefly: 0, ...over });

beforeEach(() => {
  calls = [];
  zoomOk = true;
  failAdds = false;
  zoom = loaded();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.endsWith("/zoom-attendees")) return { ok: zoomOk, json: async () => zoom } as Response;
      if (failAdds) return { ok: false, json: async () => ({ error: "nope" }) } as Response;
      return { ok: true, json: async () => ({ success: true }) } as Response;
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Attended on Zoom, not on the roster", () => {
  it("marks a buyer and a member with no ticket recorded, with their minutes, everyone checked", async () => {
    zoom = loaded({ attendees: [person(1, { bought_ticket: true, minutes: 120 }), person(2)] });
    render(<EventZoomAttendees eventId={EVENT} onAttendeesChanged={vi.fn()} />);

    expect(await screen.findByText("Attended on Zoom, not on the roster (2)")).toBeInTheDocument();
    expect(screen.getByText(/Bought a ticket · 120 min on Zoom/)).toBeInTheDocument();
    expect(screen.getByText(/No ticket recorded · 90 min on Zoom/)).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Add Member 1" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Add Member 2" })).toBeChecked();
    expect(screen.getByRole("button", { name: "Add 2 from Zoom" })).toBeInTheDocument();
  });

  it("states the minimum time and how many stayed less", async () => {
    zoom = loaded({ attendees: [person(1)], briefly: 3, minMinutes: 5 });
    render(<EventZoomAttendees eventId={EVENT} onAttendeesChanged={vi.fn()} />);

    expect(await screen.findByText(/at least 5 minutes \(3 stayed less and are not listed\)/)).toBeInTheDocument();
  });

  it("lists the host unchecked", async () => {
    zoom = loaded({ attendees: [person(1), person(2, { is_host: true })] });
    render(<EventZoomAttendees eventId={EVENT} onAttendeesChanged={vi.fn()} />);

    await screen.findByText(/Attended on Zoom/);
    expect(screen.getByRole("checkbox", { name: "Add Member 2" })).not.toBeChecked();
    expect(screen.getByText(/Hosts this session/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add 1 from Zoom" })).toBeInTheDocument();
  });

  it("is hidden when the event has no Zoom attendance", async () => {
    zoom = loaded({ hasZoomAttendance: false });
    const { container } = render(<EventZoomAttendees eventId={EVENT} onAttendeesChanged={vi.fn()} />);

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(container).toBeEmptyDOMElement();
  });

  it("says everyone is on the roster when all who attended already are", async () => {
    render(<EventZoomAttendees eventId={EVENT} onAttendeesChanged={vi.fn()} />);

    expect(await screen.findByText("Everyone who attended on Zoom is already on the roster.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /from Zoom/ })).not.toBeInTheDocument();
  });

  it("writes nothing until Add is clicked, then adds only the checked members and shows the count", async () => {
    zoom = loaded({ attendees: [person(1), person(2), person(3)] });
    const changed = vi.fn();
    render(<EventZoomAttendees eventId={EVENT} onAttendeesChanged={changed} />);

    await screen.findByText(/Attended on Zoom/);
    expect(calls.filter((c) => c.method === "POST")).toEqual([]);

    await userEvent.click(screen.getByRole("checkbox", { name: "Add Member 2" }));
    expect(screen.getByRole("button", { name: "Add 2 from Zoom" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("checkbox", { name: "Add Member 2" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Add Member 3" }));
    zoom = loaded();
    await userEvent.click(screen.getByRole("button", { name: "Add 2 from Zoom" }));

    expect(await screen.findByText("Added 2 members to the roster.")).toBeInTheDocument();
    const posts = calls.filter((c) => c.method === "POST");
    expect(posts.map((c) => c.url)).toEqual([`/api/admin/events/${EVENT}/attendees`, `/api/admin/events/${EVENT}/attendees`]);
    expect(posts.map((c) => c.body)).toEqual([{ memberId: "mbr_AAAAAAAAAAA1" }, { memberId: "mbr_AAAAAAAAAAA2" }]);
    expect(changed).toHaveBeenCalled();
  });

  it("says how many could not be added", async () => {
    zoom = loaded({ attendees: [person(1), person(2)] });
    failAdds = true;
    render(<EventZoomAttendees eventId={EVENT} onAttendeesChanged={vi.fn()} />);

    await userEvent.click(await screen.findByRole("button", { name: "Add 2 from Zoom" }));

    expect(await screen.findByText("Added 0 members to the roster, 2 could not be added.")).toBeInTheDocument();
  });

  it("shows the error when the list cannot be loaded", async () => {
    zoomOk = false;
    zoom = { error: "Failed to find the Zoom attendees" };
    render(<EventZoomAttendees eventId={EVENT} onAttendeesChanged={vi.fn()} />);

    expect(await screen.findByText("Failed to find the Zoom attendees")).toBeInTheDocument();
  });
});
