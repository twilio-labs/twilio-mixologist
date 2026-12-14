import type { Event } from "@/types";
import { EventState } from "@/types";
import { Privilege, getAuthenticatedRole } from "@/proxy";

// Modes the read API exposes. Adding a mode later is a one-line change.
export const EXPOSED_MODES: string[] = ["barista", "smoothie", "cocktail"];

// ENDED events are never exposed; CLOSED means "paused" and can reopen.
export const EXPOSED_STATES: string[] = [EventState.OPEN, EventState.CLOSED];

export const NO_STORE = { "Cache-Control": "no-store" };

export type PublicEvent = {
  slug: string;
  title: string;
  state: string;
  mode: string;
  items: { title: string; shortTitle: string; description: string }[];
  modifiers: string[];
};

export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...NO_STORE, "Content-Type": "application/json" },
  });
}

export function status(code: number, message: string) {
  return new Response(message, { status: code, headers: NO_STORE });
}

// Basic auth via the same check as POST /api/order, limited to admin and
// mixologist. Cookies are never consulted.
export function isAuthorized(request: Request) {
  const role = getAuthenticatedRole(request.headers.get("Authorization"));
  return role === Privilege.ADMIN || role === Privilege.MIXOLOGIST;
}

export function isExposed(event: Event | undefined | null): event is Event {
  return (
    !!event &&
    EXPOSED_STATES.includes(event.state) &&
    EXPOSED_MODES.includes(event.selection?.mode)
  );
}

const str = (v: unknown) => (typeof v === "string" ? v : "");

// Explicit allowlist: never spread the stored object (it holds senders,
// originalTitle, phone numbers, ...).
export function toPublicEvent(event: Event): PublicEvent {
  const items = Array.isArray(event.selection?.items)
    ? event.selection.items
    : [];
  const modifiers = Array.isArray(event.selection?.modifiers)
    ? event.selection.modifiers
    : [];
  const cleaned = modifiers
    .filter((m): m is string => typeof m === "string")
    .map((m) => m.trim())
    .filter(Boolean);

  return {
    slug: event.slug,
    title: str(event.name),
    state: event.state,
    mode: event.selection.mode,
    items: items.map((i) => ({
      title: str(i?.title),
      shortTitle: str(i?.shortTitle),
      description: str(i?.description),
    })),
    modifiers: [...new Set(cleaned)],
  };
}
