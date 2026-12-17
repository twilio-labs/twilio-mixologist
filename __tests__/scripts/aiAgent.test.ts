import { describe, test, expect, vi, beforeEach } from "vitest";
import { modes } from "@/types";
import type { Event } from "@/types";
import { EventState } from "@/lib/utils";

// OpenAI is mocked: these tests check what we send and how we handle the
// answer, never the model's behaviour, so CI never spends tokens.
const { create, sync } = vi.hoisted(() => ({
  create: vi.fn(),
  sync: {
    createSyncMapItemIfNotExists: vi.fn(),
    updateOrCreateSyncMapItem: vi.fn(),
  },
}));

vi.mock("openai", () => ({
  default: class {
    responses = { create };
  },
}));
vi.mock("@/lib/twilio", () => ({
  createSyncMapItemIfNotExists: sync.createSyncMapItemIfNotExists,
  updateOrCreateSyncMapItem: sync.updateOrCreateSyncMapItem,
  fetchSyncListItems: vi.fn().mockResolvedValue([]),
  updateSyncMapItem: vi.fn(),
  sendMessage: vi.fn(),
}));
vi.mock("@/app/webhooks/mixologist-helper", () => ({
  addOrder: vi.fn(),
  cancelOrder: vi.fn(),
  fetchOrder: vi.fn(),
  updateOrder: vi.fn(),
  verifyOrder: vi.fn(),
}));
vi.mock("@/scripts/fetchContentTemplates", () => ({ getReadyToOrderMessage: vi.fn() }));

import { runAiAgent } from "@/app/webhooks/messaging/ai-agent";

const EVENT = {
  name: "Test Event",
  slug: "test-event",
  state: EventState.OPEN,
  leadCollection: "NONE",
  senders: [],
  selection: { items: [{ title: "Espresso", shortTitle: "Espresso", description: "" }], modifiers: [], mode: modes.barista },
  pickupLocation: "the booth",
  maxOrders: 10,
  welcomeMessage: "",
} as unknown as Event;

const text = (t: string) => ({
  output: [{ type: "message", content: [{ type: "output_text", text: t }] }],
});
const toolCall = (name: string) => ({
  output: [{ type: "function_call", name, arguments: "{}", call_id: `call-${name}` }],
});
const FALLBACK = "Sorry, I couldn't process your message. Please try again.";

const run = () => runAiAgent("a coffee please", EVENT, "+15550001111", "+15550001111", "+15559990000");

beforeEach(() => {
  vi.clearAllMocks();
  process.env.OPENAI_API_KEY = "test-key";
  sync.createSyncMapItemIfNotExists.mockResolvedValue({ data: { aiHistory: [] } });
});

describe("runAiAgent request", () => {
  test("uses gpt-6-luna without reasoning, and log_feedback is gone", async () => {
    create.mockResolvedValueOnce(text("Hi!"));
    await run();
    const req = create.mock.calls[0][0];
    expect(req.model).toBe("gpt-6-luna");
    expect(req.reasoning).toEqual({ effort: "none" });
    expect(req.tools.map((t: any) => t.name)).toEqual([
      "place_order",
      "edit_order",
      "get_order_status",
      "show_menu",
    ]);
    expect(req.instructions).not.toContain("log_feedback");
  });

  test("a normal reply is returned and stored in the history", async () => {
    create.mockResolvedValueOnce(text("Here you go"));
    expect(await run()).toBe("Here you go");
    expect(sync.updateOrCreateSyncMapItem).toHaveBeenCalled();
  });

  test("tool calls are answered and the follow-up uses the same settings", async () => {
    create.mockResolvedValueOnce(toolCall("unknown_tool")).mockResolvedValueOnce(text("Done"));
    expect(await run()).toBe("Done");
    expect(create).toHaveBeenCalledTimes(2);
    const followUp = create.mock.calls[1][0];
    expect(followUp.model).toBe("gpt-6-luna");
    expect(followUp.reasoning).toEqual({ effort: "none" });
    expect(followUp.input).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "function_call_output", call_id: "call-unknown_tool" }),
      ]),
    );
  });
});

describe("runAiAgent never leaves the attendee without a reply", () => {
  test("the tool loop stops after 5 rounds with a fallback reply", async () => {
    create.mockResolvedValue(toolCall("unknown_tool"));
    expect(await run()).toBe(FALLBACK);
    // the first request, plus one follow-up for each of the 5 rounds
    expect(create).toHaveBeenCalledTimes(6);
    expect(sync.updateOrCreateSyncMapItem).not.toHaveBeenCalled();
  });

  test("an OpenAI error gives a fallback reply instead of throwing", async () => {
    create.mockRejectedValueOnce(new Error("400 model not found"));
    expect(await run()).toBe(FALLBACK);
    expect(sync.updateOrCreateSyncMapItem).not.toHaveBeenCalled();
  });

  test("an error on a follow-up request also gives the fallback reply", async () => {
    create.mockResolvedValueOnce(toolCall("unknown_tool")).mockRejectedValueOnce(new Error("timeout"));
    expect(await run()).toBe(FALLBACK);
  });

  test("the fallback reply follows the event language", async () => {
    create.mockRejectedValueOnce(new Error("boom"));
    const reply = await runAiAgent("um café", { ...EVENT, language: "pt-BR" } as Event, "+1", "+1", "+2");
    expect(reply).toBe("Desculpe, não consegui processar sua mensagem. Por favor, tente novamente.");
  });
});
