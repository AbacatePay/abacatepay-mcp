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

  server.tool(
    "createDisputeEvidence",
    "Passo 1 de 3 para enviar um arquivo de evidência (comprovante de entrega, conversa com o cliente, nota fiscal) numa disputa: reserva o envio e devolve o uploadUrl com as instruções. Esta tool não sobe o arquivo: o passo 2 é um PUT no uploadUrl, feito por você ou pela pessoa, e o passo 3 é confirmDisputeEvidence. Só funciona em MED de Pix da Woovi com canSubmitEvidence true (veja em getDispute). Cada chamada gasta um dos 20 envios da disputa, mesmo sem confirmar, e o link dura poucos minutos: tenha o arquivo pronto antes de chamar. A chave precisa da permissão DISPUTE:RESPOND.",
    {
      apiKey: apiKeyParam(),
      disputeId: z.string().describe("ID da disputa (dsp_...)."),
      fileName: z
        .string()
        .min(1)
        .max(255)
        .describe("Nome do arquivo com a extensão (.jpg, .jpeg, .png ou .pdf), que precisa combinar com o contentType."),
      contentType: z.enum(["image/jpeg", "image/png", "application/pdf"]),
      fileSize: z
        .number()
        .int()
        .min(1)
        .max(10485760)
        .describe("Tamanho exato em bytes, até 10 MB. Meça o arquivo (ex.: wc -c < arquivo), não estime: se for diferente, o upload é recusado."),
    },
    async (params, extra) => {
      const p = params as any;
      try {
        const res = await makeAbacatePayRequest<any>({
          path: "/disputes/evidence",
          apiKey: p.apiKey,
          sessionId: extra.sessionId,
          method: "POST",
          body: JSON.stringify({
            disputeId: p.disputeId,
            fileName: p.fileName,
            contentType: p.contentType,
            fileSize: p.fileSize,
          }),
        });
        const d = res.data;
        // O caminho vai como marcador: o fileName vem de fora e, dentro do comando, poderia virar shell.
        return {
          content: [
            {
              type: "text",
              text:
                `Envio reservado: ${d.id}. O arquivo ainda não foi enviado.\n\n` +
                `1. Em até ${d.expiresIn} segundos, suba o arquivo com exatamente ${d.fileSize} bytes:\n` +
                `curl --fail -X PUT '${d.uploadUrl}' -H 'Content-Type: ${d.contentType}' --data-binary '@CAMINHO_DO_ARQUIVO'\n` +
                `Mande o arquivo puro no corpo (não multipart/form-data) e não mande a chave de API: o link já é a autorização.\n\n` +
                `2. Depois que o upload der certo, chame confirmDisputeEvidence com id="${d.id}".`,
            },
          ],
        };
      } catch (e) {
        return toolError(e);
      }
    }
  );

  server.tool(
    "confirmDisputeEvidence",
    "Passo 3 de 3 para enviar uma evidência: confirma que o arquivo já subiu no uploadUrl e coloca a evidência na fila para a Woovi. Chame só depois de o PUT dar certo; não há tool para retirar a evidência depois. QUEUED ainda não é entregue: acompanhe em listDisputeEvidence até SENT ou FAILED. Pode repetir sem risco: se a evidência já saiu de PENDING_UPLOAD, só devolve o status atual. Se o link expirou antes do upload, comece de novo em createDisputeEvidence. A chave precisa da permissão DISPUTE:RESPOND.",
    {
      apiKey: apiKeyParam(),
      id: z.string().describe("ID da evidência (devi_...), devolvido por createDisputeEvidence."),
    },
    async (params, extra) => {
      const p = params as any;
      try {
        const res = await makeAbacatePayRequest<any>({
          path: "/disputes/evidence/confirm",
          apiKey: p.apiKey,
          sessionId: extra.sessionId,
          method: "POST",
          body: JSON.stringify({ id: p.id }),
        });
        const d = res.data;
        const pending = d.status === "QUEUED" || d.status === "SENDING";
        const next = pending
          ? `\nA Woovi ainda não recebeu: acompanhe em listDisputeEvidence com disputeId="${d.disputeId}".`
          : "";
        return { content: [{ type: "text", text: `Evidência ${describeEvidence(d)}${next}` }] };
      } catch (e) {
        return toolError(e);
      }
    }
  );
}
