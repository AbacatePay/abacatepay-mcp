import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { makeAbacatePayRequest } from "../http/api.js";
import { apiKeyParam, buildQuery, paginationHint, toolError } from "./shared.js";

/** ACCEPTED e REJECTED são do ponto de vista da loja, e o nome sozinho sugere o contrário. */
const DISPUTE_STATUS_DESC =
  "Status: PENDING está em aberto, ACCEPTED a loja ganhou, REJECTED a loja perdeu, EXPIRED é legado.";

function describeDispute(d: any): string {
  return [
    d.id,
    d.status,
    typeof d.amount === "number" ? `R$ ${(d.amount / 100).toFixed(2)}` : null,
    d.paymentMethodKind,
    d.reasonLabel ?? d.reason,
    d.expiresAt ? `prazo ${d.expiresAt}` : "sem prazo",
    d.canSubmitEvidence ? "aceita evidência pela API" : "não aceita evidência pela API",
  ]
    .filter(Boolean)
    .join(" — ");
}

function describeEvidence(e: any): string {
  return [
    e.id,
    e.status,
    e.fileName,
    e.sentAt ? `recebida em ${e.sentAt}` : null,
    e.error ? `erro: ${e.error}` : null,
  ]
    .filter(Boolean)
    .join(" — ");
}

export function registerDisputeTools(server: McpServer) {
  server.tool(
    "listDisputes",
    `Lista as disputas da loja (MED no Pix ou chargeback no cartão), da mais recente para a mais antiga, com motivo, prazo para enviar evidências (em UTC) e se a disputa aceita evidência pela API. ${DISPUTE_STATUS_DESC} Para totais e taxa de chargeback de um período, use getDisputesReport. A chave precisa da permissão DISPUTE:READ.`,
    {
      apiKey: apiKeyParam(),
      after: z.string().optional(),
      before: z.string().optional(),
      limit: z.number().min(1).max(100).optional(),
      id: z.string().optional().describe("ID da disputa (dsp_...)."),
      status: z.enum(["PENDING", "ACCEPTED", "REJECTED", "EXPIRED"]).optional(),
      paymentMethodKind: z
        .enum(["PIX", "PIX_QRCODE", "CARD", "BOLETO"])
        .optional()
        .describe("Forma de pagamento da venda contestada."),
    },
    async (params, extra) => {
      const p = params as any;
      try {
        const res = await makeAbacatePayRequest<any>({
          path: `/disputes/list${buildQuery({
            after: p.after,
            before: p.before,
            limit: p.limit,
            id: p.id,
            status: p.status,
            paymentMethodKind: p.paymentMethodKind,
          })}`,
          apiKey: p.apiKey,
          sessionId: extra.sessionId,
          method: "GET",
        });
        const rows =
          res.data?.map((d: any, i: number) => `${i + 1}. ${describeDispute(d)}`).join("\n") || "Nenhuma disputa.";
        return { content: [{ type: "text", text: `${rows}${paginationHint(res.pagination)}` }] };
      } catch (e) {
        return toolError(e);
      }
    }
  );

  server.tool(
    "getDispute",
    `Busca uma disputa pelo id, com a venda contestada (transaction), a cobrança (chargeId) e o cliente (customerId). Valores em centavos; expiresAt é o prazo para enviar evidências, em UTC. ${DISPUTE_STATUS_DESC} A chave precisa da permissão DISPUTE:READ.`,
    {
      apiKey: apiKeyParam(),
      id: z.string().describe("ID da disputa (dsp_...)."),
    },
    async (params, extra) => {
      const p = params as any;
      try {
        const res = await makeAbacatePayRequest<any>({
          path: `/disputes/get${buildQuery({ id: p.id })}`,
          apiKey: p.apiKey,
          sessionId: extra.sessionId,
          method: "GET",
        });
        return { content: [{ type: "text", text: JSON.stringify(res.data, null, 2) }] };
      } catch (e) {
        return toolError(e);
      }
    }
  );

  server.tool(
    "listDisputeEvidence",
    "Lista as evidências de uma disputa, da mais recente para a mais antiga. Status: PENDING_UPLOAD espera o arquivo e a confirmação, QUEUED está na fila para a Woovi, SENDING está sendo enviada, SENT a Woovi recebeu, FAILED não foi enviada (o motivo vem junto). A chave precisa da permissão DISPUTE:READ.",
    {
      apiKey: apiKeyParam(),
      disputeId: z.string().describe("ID da disputa (dsp_...)."),
      after: z.string().optional(),
      before: z.string().optional(),
      limit: z.number().min(1).max(100).optional(),
    },
    async (params, extra) => {
      const p = params as any;
      try {
        const res = await makeAbacatePayRequest<any>({
          path: `/disputes/evidence/list${buildQuery({
            disputeId: p.disputeId,
            after: p.after,
            before: p.before,
            limit: p.limit,
          })}`,
          apiKey: p.apiKey,
          sessionId: extra.sessionId,
          method: "GET",
        });
        const rows =
          res.data?.map((e: any, i: number) => `${i + 1}. ${describeEvidence(e)}`).join("\n") || "Nenhuma evidência.";
        return { content: [{ type: "text", text: `${rows}${paginationHint(res.pagination)}` }] };
      } catch (e) {
        return toolError(e);
      }
    }
  );
}
