// @vitest-environment node
import { beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findSyncMapItems: vi.fn(),
  getEvent: vi.fn(),
}));
vi.mock("@/lib/twilio", () => ({
  findSyncMapItems: mocks.findSyncMapItems,
  createSyncMapItemIfNotExists: vi.fn(),
  createSyncListIfNotExists: vi.fn(),
  updateSyncMapItem: vi.fn(),
  getSyncService: vi.fn(),
}));
vi.mock("@/app/webhooks/mixologist-helper", () => ({
  getEvent: mocks.getEvent,
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn() }));

process.env.NEXT_PUBLIC_EVENTS_MAP = "events";
process.env.MIXOLOGIST_LOGIN = "mix:secret";
process.env.ADMIN_LOGIN = "adm:secret2";
process.env.KIOSK_LOGIN = "kiosk:secret3";

const { GET: list } = await import("@/app/api/event/route");
const { GET: single } = await import("@/app/api/event/[slug]/route");

const auth = (creds: string) => ({
  Authorization: `Basic ${Buffer.from(creds).toString("base64")}`,
});
const MIX = auth("mix:secret");

function ev(slug: string, name: string, state: string, mode: string, sel = {}) {
  return {
    slug,
    name,
    state,
    senders: ["+15555550123"],
    selection: {
      mode,
      items: [
        {
          title: "Irish Lovers",
          shortTitle: "Irish",
          description: "Espresso",
          originalTitle: "Orig",
        },
      ],
      modifiers: ["Oat milk"],
      ...sel,
    },
  };
}

const stored = [
  ev("z", "Zed", "OPEN", "cocktail"),
  ev("a", "Alpha", "CLOSED", "barista"),
  ev("done", "Done", "ENDED", "barista"),
  ev("tea", "Tea", "OPEN", "tea"),
  ev("waf", "Waffles", "OPEN", "waffles"),
];

const listReq = (qs = "", headers: Record<string, string> = MIX) =>
  new Request(`https://x.test/api/event${qs}`, { headers });
const oneReq = (headers: Record<string, string> = MIX) =>
  new Request("https://x.test/api/event/a", { headers });
const props = (slug: string) => ({ params: Promise.resolve({ slug }) });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.findSyncMapItems.mockResolvedValue(stored.map((data) => ({ data })));
  mocks.getEvent.mockImplementation(async (slug: string) => {
    const e = stored.find((s) => s.slug === slug);
    return e && e.state !== "ENDED" ? e : null;
  });
});

describe("auth", () => {
  test.each([
    ["none", {}],
    ["wrong", auth("mix:nope")],
    ["kiosk role", auth("kiosk:secret3")],
  ])("401 for %s credentials", async (_n, headers) => {
    const l = await list(listReq("", headers));
    const s = await single(oneReq(headers), props("a"));
    expect(l.status).toBe(401);
    expect(s.status).toBe(401);
    expect(await l.text()).not.toContain("Alpha");
    expect(mocks.findSyncMapItems).not.toHaveBeenCalled();
  });

  test("admin is allowed", async () => {
    expect((await list(listReq("", auth("adm:secret2")))).status).toBe(200);
  });
});

describe("GET /api/event", () => {
  test("filters hidden events, sorts by title, includes CLOSED", async () => {
    const res = await list(listReq());
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const { events } = await res.json();
    expect(events.map((e: any) => e.slug)).toEqual(["a", "z"]);
    expect(events[0].state).toBe("CLOSED");
    expect(events[0].title).toBe("Alpha");
    expect(events[0].mode).toBe("barista");
  });

  test("never leaks senders or originalTitle", async () => {
    const body = await (await list(listReq())).text();
    expect(body).not.toContain("senders");
    expect(body).not.toContain("+1555");
    expect(body).not.toContain("originalTitle");
  });

  test("?state= narrows the list", async () => {
    const { events } = await (await list(listReq("?state=OPEN"))).json();
    expect(events.map((e: any) => e.slug)).toEqual(["z"]);
  });

  test.each(["?state=ENDED", "?state=bogus", "?foo=1"])(
    "400 for %s",
    async (qs) => {
      expect((await list(listReq(qs))).status).toBe(400);
    },
  );

  test("normalises missing items/modifiers and cleans modifiers", async () => {
    mocks.findSyncMapItems.mockResolvedValue([
      { data: ev("m", "M", "OPEN", "smoothie", { items: undefined, modifiers: undefined }) },
      {
        data: ev("n", "N", "OPEN", "smoothie", {
          items: [{ title: "T" }],
          modifiers: [" Oat ", "", "  ", "Oat", "Shot", "Oat milk", "Shot"],
        }),
      },
    ]);
    const { events } = await (await list(listReq())).json();
    expect(events[0].items).toEqual([]);
    expect(events[0].modifiers).toEqual([]);
    expect(events[1].items).toEqual([
      { title: "T", shortTitle: "", description: "" },
    ]);
    expect(events[1].modifiers).toEqual(["Oat", "Shot", "Oat milk"]);
  });
});

describe("GET /api/event/{slug}", () => {
  test("returns a bare event", async () => {
    const res = await single(oneReq(), props("a"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      slug: "a",
      title: "Alpha",
      state: "CLOSED",
      mode: "barista",
      items: [{ title: "Irish Lovers", shortTitle: "Irish", description: "Espresso" }],
      modifiers: ["Oat milk"],
    });
  });

  test.each(["tea", "waf", "done", "unknown"])("404 for %s", async (slug) => {
    expect((await single(oneReq(), props(slug))).status).toBe(404);
  });
});
