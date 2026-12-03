// @vitest-environment node
// Real-model check of the AI agent's tool selection. Opt-in and never in CI:
//
//   RUN_AI_EVAL=1 pnpm vitest run __tests__/eval        (the app's own model)
//   RUN_AI_EVAL=1 EVAL_MODEL=gpt-4o-mini pnpm vitest run __tests__/eval
//
// It calls OpenAI for real (a few cents per run) but mocks Sync and messaging,
// so no order is stored and no message is sent. EVAL_MODEL only changes the
// model inside this file, for a before/after comparison.
import { describe, test, expect, vi, beforeEach } from "vitest";
import { appendFileSync } from "node:fs";
import { modes } from "@/types";
import type { Event } from "@/types";
import { EventState } from "@/lib/utils";

const RUN = process.env.RUN_AI_EVAL === "1" && !process.env.CI;
const RUNS = Number(process.env.EVAL_RUNS || 3);
// Vitest hides console output of passing tests, so results can also go to a file.
const report = (line: string) => {
  console.log(line);
  if (process.env.EVAL_REPORT) appendFileSync(process.env.EVAL_REPORT, line + "\n");
};

const { log, mocks } = vi.hoisted(() => ({
  log: [] as { ms: number; tools: string[] }[],
  mocks: {
    history: [] as any[],
    addOrder: undefined as any,
  },
}));

vi.mock("openai", async (importOriginal) => {
  const mod: any = await importOriginal();
  const Real = mod.default;
  class Recording extends Real {
    constructor(opts: any) {
      super(opts);
      const create = this.responses.create.bind(this.responses);
      this.responses.create = async (params: any, ...rest: any[]) => {
        const p = { ...params };
        if (process.env.EVAL_MODEL) {
          p.model = process.env.EVAL_MODEL;
          if (!process.env.EVAL_REASONING) delete p.reasoning; // gpt-4o-mini has none
        }
        const t0 = Date.now();
        const res = await create(p, ...rest);
        log.push({
          ms: Date.now() - t0,
          tools: res.output.filter((o: any) => o.type === "function_call").map((o: any) => o.name),
        });
        return res;
      };
    }
  }
  return { ...mod, default: Recording };
});
vi.mock("@/lib/twilio", () => ({
  createSyncMapItemIfNotExists: vi.fn(async () => ({ data: { aiHistory: mocks.history } })),
  updateOrCreateSyncMapItem: vi.fn(),
  updateSyncMapItem: vi.fn(),
  fetchSyncListItems: vi.fn(async () => []),
  sendMessage: vi.fn(),
}));
vi.mock("@/app/webhooks/mixologist-helper", () => {
  mocks.addOrder = vi.fn(async () => 7);
  return {
    addOrder: mocks.addOrder,
    verifyOrder: (item: string, event: any) => event.selection.items.some((i: any) => i.title === item),
    fetchOrder: vi.fn(async () => null),
    cancelOrder: vi.fn(),
    updateOrder: vi.fn(),
  };
});
vi.mock("@/scripts/fetchContentTemplates", () => ({
  getReadyToOrderMessage: vi.fn(async () => ({ contentSid: "HX", contentVariables: "{}" })),
}));

import { runAiAgent } from "@/app/webhooks/messaging/ai-agent";

const event = (language: "en" | "pt-BR", coffee: string): Event =>
  ({
    name: "Conarec",
    slug: "eval",
    state: EventState.OPEN,
    leadCollection: "NONE",
    senders: [],
    selection: {
      items: [
        { title: coffee, shortTitle: coffee, description: "Filter coffee" },
        { title: "Espresso", shortTitle: "Espresso", description: "Strong black coffee" },
      ],
      modifiers: [],
      mode: modes.barista,
    },
    pickupLocation: "the Twilio booth",
    maxOrders: 10,
    welcomeMessage: "",
    language,
  }) as unknown as Event;

const PT = event("pt-BR", "Café");
const EN = event("en", "Coffee");
const PRIOR_ORDER_PT = [
  { role: "user", content: "Envie esta mensagem para pedir um café no Conarec" },
  { role: "assistant", content: "Pedido #6 de Café realizado com sucesso. Avisaremos quando estiver pronto." },
];

const CASES: { name: string; ev: Event; msg: string; history?: any[]; expectOrder: boolean }[] = [
  { name: "pt-BR CTA phrase", ev: PT, msg: "Envie esta mensagem para pedir um café no Conarec", expectOrder: true },
  { name: "pt-BR CTA phrase, second tap (Conarec)", ev: PT, msg: "Envie esta mensagem para pedir um café no Conarec", history: PRIOR_ORDER_PT, expectOrder: true },
  { name: "pt-BR paraphrase", ev: PT, msg: "Por favor, envie um pedido de café para mim", expectOrder: true },
  { name: "en CTA phrase", ev: EN, msg: "Send this message to order a coffee at Conarec", expectOrder: true },
  { name: "en paraphrase", ev: EN, msg: "please send an order for a coffee", expectOrder: true },
  { name: "en plain order", ev: EN, msg: "Can I get an espresso?", expectOrder: true },
  { name: "off-topic control", ev: EN, msg: "What's the weather in Berlin tomorrow?", expectOrder: false },
];

const FALLBACKS = ["Sorry, I couldn't process your message", "Desculpe, não consegui processar"];

describe.skipIf(!RUN)(`AI agent eval (${process.env.EVAL_MODEL || "app model"})`, () => {
  beforeEach(() => {
    log.length = 0;
  });

  for (const c of CASES) {
    test(c.name, { timeout: 180_000 }, async () => {
      let ok = 0;
      const times: number[] = [];
      for (let i = 0; i < RUNS; i++) {
        mocks.history = c.history ?? [];
        mocks.addOrder.mockClear();
        log.length = 0;
        const t0 = Date.now();
        const reply = await runAiAgent(c.msg, c.ev, "+15550001111", "+15550001111", "+15559990000");
        times.push(Date.now() - t0);
        const ordered = mocks.addOrder.mock.calls.length > 0;
        const fellBack = FALLBACKS.some((f) => reply?.startsWith(f));
        if (ordered === c.expectOrder && reply && !fellBack) ok++;
        else report(`  [${c.name}] run ${i + 1}: ordered=${ordered} tools=${JSON.stringify(log.map((l) => l.tools))} reply=${JSON.stringify(reply)}`);
      }
      const avg = Math.round(times.reduce((a, b) => a + b, 0) / times.length);
      report(`${c.name.padEnd(42)} ${ok}/${RUNS} ok   avg ${avg} ms/message`);
      expect(ok).toBe(RUNS);
    });
  }
});
