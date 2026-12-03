import { describe, test, expect, vi, afterEach } from "vitest";
import { putEventUpdate } from "@/app/(master-layout)/event/[slug]/orders/updateEvent";
import { EventState } from "@/lib/utils";

afterEach(() => vi.unstubAllGlobals());

const respond = (status: number) =>
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status })));

describe("putEventUpdate", () => {
  test("resolves when the API accepts the update", async () => {
    respond(200);
    await expect(putEventUpdate("e", { state: EventState.CLOSED })).resolves.toBeUndefined();
    expect(fetch).toHaveBeenCalledWith(
      "/api/event/e",
      expect.objectContaining({ method: "PUT", body: JSON.stringify({ state: EventState.CLOSED }) }),
    );
  });

  test.each([401, 404, 500])("throws when the API answers %i (fetch itself doesn't)", async (status) => {
    respond(status);
    await expect(putEventUpdate("e", { deliveredCount: 3 })).rejects.toThrow(`status ${status}`);
  });

  test("throws on a network error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(putEventUpdate("e", { deliveredCount: 3 })).rejects.toThrow("Failed to fetch");
  });
});
