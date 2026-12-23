import { afterEach, describe, expect, test } from "bun:test";
import { z } from "zod";
import { collectTools, type CollectedTool } from "./helpers/harness.js";
import { restoreFetch, stubFetch } from "./helpers/fetch-stub.js";
import { registerDisputeTools } from "../../src/tools/disputes.js";
import { registerAllTools } from "../../src/tools/index.js";

const KEY = "abc_test_secret_123";
const BASE = "https://api.abacatepay.com/v2";
afterEach(() => restoreFetch());

/** Validates params the way the MCP server does before calling the handler. */
function accepts(tool: CollectedTool, params: Record<string, unknown>): boolean {
  return z.object(tool.schema as z.ZodRawShape).safeParse(params).success;
}

function tool(name: string): CollectedTool {
  const found = collectTools(registerDisputeTools).get(name);
  if (!found) throw new Error(`tool ${name} not registered`);
  return found;
}

const NO_MORE = { hasMore: false, next: null, before: null };

const dispute = {
  id: "dsp_1",
  status: "PENDING",
  amount: 10000,
  reason: "FRAUD",
  reasonLabel: "Fraude",
  paymentMethodKind: "PIX",
  attachments: [],
  canSubmitEvidence: true,
  expiresAt: "2026-12-15T23:59:59.000Z",
  createdAt: "2026-12-08T13:10:00.000Z",
  updatedAt: "2026-12-08T13:10:00.000Z",
};

const evidence = {
  id: "devi_1",
  disputeId: "dsp_1",
  status: "QUEUED",
  fileName: "comprovante.pdf",
  contentType: "application/pdf",
  fileSize: 48213,
  error: null,
  sentAt: null,
  createdAt: "2026-12-08T13:10:00.000Z",
  updatedAt: "2026-12-08T13:11:00.000Z",
};

test("the server exposes the dispute read tools", () => {
  const names = [...collectTools(registerAllTools).keys()];
  expect(names).toEqual(expect.arrayContaining(["listDisputes", "getDispute", "listDisputeEvidence"]));
});

describe("listDisputes", () => {
  test("sends the filters and shows the deadline and whether evidence is accepted", async () => {
    const calls = stubFetch({
      data: [dispute, { ...dispute, id: "dsp_0", paymentMethodKind: "CARD", canSubmitEvidence: false }],
      pagination: { hasMore: true, next: "dsp_0", before: null },
    });
    const out = await tool("listDisputes").handler(
      { apiKey: KEY, limit: 2, status: "PENDING", paymentMethodKind: "PIX" },
      {}
    );
    expect(calls[0].url).toBe(`${BASE}/disputes/list?limit=2&status=PENDING&paymentMethodKind=PIX`);
    expect(calls[0].init.method).toBe("GET");

    const text = out.content[0].text;
    expect(text).toContain(
      "1. dsp_1 — PENDING — R$ 100.00 — PIX — Fraude — prazo 2026-12-15T23:59:59.000Z — aceita evidência pela API"
    );
    expect(text).toContain("2. dsp_0 — PENDING — R$ 100.00 — CARD");
    expect(text).toContain("não aceita evidência pela API");
    expect(text).toContain('after="dsp_0"');
  });

  test("leaves out the fields the API returned as null", async () => {
    stubFetch({
      data: [
        { ...dispute, status: null, amount: null, reasonLabel: null, paymentMethodKind: null, expiresAt: null },
      ],
      pagination: NO_MORE,
    });
    const text = (await tool("listDisputes").handler({ apiKey: KEY }, {})).content[0].text;
    expect(text).toBe("1. dsp_1 — FRAUD — sem prazo — aceita evidência pela API");
  });

  test("no disputes", async () => {
    stubFetch({ data: [], pagination: NO_MORE });
    const out = await tool("listDisputes").handler({ apiKey: KEY }, {});
    expect(out.content[0].text).toBe("Nenhuma disputa.");
  });

  test("only offers the filters the route documents", () => {
    const list = tool("listDisputes");
    for (const status of ["PENDING", "ACCEPTED", "REJECTED", "EXPIRED"]) expect(accepts(list, { status })).toBe(true);
    expect(accepts(list, { status: "UNDER_DISPUTE" })).toBe(false);
    expect(accepts(list, { paymentMethodKind: "PIX_QRCODE" })).toBe(true);
    expect(accepts(list, { paymentMethodKind: "APPLE_PAY" })).toBe(false);
    for (const field of ["startDate", "endDate"]) expect(field in list.schema).toBe(false);
  });
});

describe("getDispute", () => {
  test("returns the disputed sale, the charge and the customer", async () => {
    const calls = stubFetch({
      data: {
        ...dispute,
        transaction: {
          id: "tran_1",
          amount: 10000,
          status: "UNDER_DISPUTE",
          method: "PIX",
          createdAt: "2026-12-01T10:00:00.000Z",
        },
        chargeId: "char_1",
        customerId: "cust_1",
      },
    });
    const out = await tool("getDispute").handler({ apiKey: KEY, id: "dsp_1" }, {});
    expect(calls[0].url).toBe(`${BASE}/disputes/get?id=dsp_1`);
    expect(calls[0].init.method).toBe("GET");
    for (const id of ["tran_1", "char_1", "cust_1"]) expect(out.content[0].text).toContain(id);
  });

  test("shows the reason when the API refuses", async () => {
    stubFetch({ success: false, data: null, error: "Dispute not found" }, 400);
    const out = await tool("getDispute").handler({ apiKey: KEY, id: "dsp_x" }, {});
    expect(out.content[0].text).toBe("HTTP 400: Dispute not found");
  });
});

describe("listDisputeEvidence", () => {
  test("shows when each file was sent or why it failed", async () => {
    const calls = stubFetch({
      data: [
        { ...evidence, id: "devi_2", status: "FAILED", error: "Evidence deadline has passed" },
        { ...evidence, status: "SENT", sentAt: "2026-12-08T13:12:00.000Z" },
      ],
      pagination: { hasMore: true, next: "devi_1", before: null },
    });
    const out = await tool("listDisputeEvidence").handler({ apiKey: KEY, disputeId: "dsp_1", limit: 2 }, {});
    expect(calls[0].url).toBe(`${BASE}/disputes/evidence/list?disputeId=dsp_1&limit=2`);
    expect(calls[0].init.method).toBe("GET");

    const text = out.content[0].text;
    expect(text).toContain("1. devi_2 — FAILED — comprovante.pdf — erro: Evidence deadline has passed");
    expect(text).toContain("2. devi_1 — SENT — comprovante.pdf — recebida em 2026-12-08T13:12:00.000Z");
    expect(text).toContain('after="devi_1"');
  });

  test("no evidence, and the dispute is required", async () => {
    const list = tool("listDisputeEvidence");
    expect(accepts(list, {})).toBe(false);

    stubFetch({ data: [], pagination: NO_MORE });
    const out = await list.handler({ apiKey: KEY, disputeId: "dsp_1" }, {});
    expect(out.content[0].text).toBe("Nenhuma evidência.");
  });
});
