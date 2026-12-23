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

test("the server exposes the tools that send evidence", () => {
  const names = [...collectTools(registerAllTools).keys()];
  expect(names).toEqual(expect.arrayContaining(["createDisputeEvidence", "confirmDisputeEvidence"]));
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

describe("createDisputeEvidence", () => {
  const file = { disputeId: "dsp_1", fileName: "comprovante.pdf", contentType: "application/pdf", fileSize: 48213 };
  const uploadUrl = "https://files.example.com/dispute_dsp_1_devi_1_comprovante.pdf?X-Amz-Expires=300&X-Amz-Signature=abc";
  const reserved = {
    id: "devi_1",
    ...file,
    status: "PENDING_UPLOAD",
    uploadUrl,
    expiresIn: 300,
    createdAt: "2026-12-08T13:10:00.000Z",
  };

  test("reserves the upload and hands the PUT over to the client", async () => {
    const calls = stubFetch({ data: reserved });
    const out = await tool("createDisputeEvidence").handler({ apiKey: KEY, ...file }, {});

    // One call only: the server never uploads the file itself.
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${BASE}/disputes/evidence`);
    expect(calls[0].init.method).toBe("POST");
    expect(JSON.parse(String(calls[0].init.body))).toEqual(file);

    const text = out.content[0].text;
    expect(text).toContain(
      `curl --fail -X PUT '${uploadUrl}' -H 'Content-Type: application/pdf' --data-binary '@CAMINHO_DO_ARQUIVO'`
    );
    expect(text).toContain("300 segundos");
    expect(text).toContain("48213 bytes");
    expect(text).toContain('confirmDisputeEvidence com id="devi_1"');
    expect(text).toContain("ainda não foi enviado");
    expect(text).not.toContain(KEY);
  });

  test("the file name never reaches the shell command", async () => {
    stubFetch({ data: { ...reserved, fileName: "x___rm_-rf____.pdf" } });
    const out = await tool("createDisputeEvidence").handler(
      { apiKey: KEY, ...file, fileName: "x'; rm -rf ~; '.pdf" },
      {}
    );
    expect(out.content[0].text).not.toContain("rm -rf ~");
  });

  test("refuses what the API would refuse, before spending one of the 20 uploads", () => {
    const create = tool("createDisputeEvidence");
    expect(accepts(create, file)).toBe(true);
    expect(accepts(create, { ...file, fileSize: 10485760 })).toBe(true);
    for (const fileSize of [0, 10485761, 1.5]) expect(accepts(create, { ...file, fileSize })).toBe(false);
    expect(accepts(create, { ...file, contentType: "image/gif" })).toBe(false);
    expect(accepts(create, { ...file, fileName: "" })).toBe(false);
    expect(accepts(create, { ...file, fileName: `${"a".repeat(252)}.pdf` })).toBe(false);
  });

  test("shows the reason when the API refuses", async () => {
    stubFetch({ success: false, data: null, error: "Evidence deadline has passed" }, 400);
    const out = await tool("createDisputeEvidence").handler({ apiKey: KEY, ...file }, {});
    expect(out.content[0].text).toBe("HTTP 400: Evidence deadline has passed");
  });
});

describe("confirmDisputeEvidence", () => {
  test("a queued evidence is not reported as delivered", async () => {
    const calls = stubFetch({ data: evidence });
    const out = await tool("confirmDisputeEvidence").handler({ apiKey: KEY, id: "devi_1" }, {});
    expect(calls[0].url).toBe(`${BASE}/disputes/evidence/confirm`);
    expect(calls[0].init.method).toBe("POST");
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ id: "devi_1" });
    expect(out.content[0].text).toContain("devi_1 — QUEUED — comprovante.pdf");
    expect(out.content[0].text).toContain('listDisputeEvidence com disputeId="dsp_1"');
  });

  test("repeating it shows the final status, with nothing left to follow", async () => {
    stubFetch({ data: { ...evidence, status: "FAILED", error: "Upload link expired" } });
    const failed = await tool("confirmDisputeEvidence").handler({ apiKey: KEY, id: "devi_1" }, {});
    expect(failed.content[0].text).toBe("Evidência devi_1 — FAILED — comprovante.pdf — erro: Upload link expired");

    restoreFetch();
    stubFetch({ data: { ...evidence, status: "SENT", sentAt: "2026-12-08T13:12:00.000Z" } });
    const sent = await tool("confirmDisputeEvidence").handler({ apiKey: KEY, id: "devi_1" }, {});
    expect(sent.content[0].text).toBe(
      "Evidência devi_1 — SENT — comprovante.pdf — recebida em 2026-12-08T13:12:00.000Z"
    );
  });
});
