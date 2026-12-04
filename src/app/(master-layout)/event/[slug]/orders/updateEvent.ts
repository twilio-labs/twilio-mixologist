import type { EventState } from "@/lib/utils";

export type EventUpdate = {
  state?: EventState;
  deliveredCount?: number;
};

/**
 * Saves an event's state or counters. Throws if the server doesn't accept the
 * update: fetch only rejects on network errors, not when the API answers 401,
 * 404 or 500, so the status has to be checked here.
 */
export async function putEventUpdate(slug: string, update: EventUpdate) {
  const res = await fetch(`/api/event/${slug}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(update),
  });
  if (!res.ok) {
    throw new Error(`Updating event ${slug} failed with status ${res.status}`);
  }
}
