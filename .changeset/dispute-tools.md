---
"abacatepay-mcp": minor
---

Tools de disputas (MED no Pix e chargeback no cartão).

- `listDisputes` lista as disputas com motivo, prazo e se cada uma aceita evidência pela API, com filtro por `status` e `paymentMethodKind`.
- `getDispute` traz a venda contestada, a cobrança e o cliente.
- `listDisputeEvidence` mostra o status de cada evidência e o motivo quando ela falha.
- `createDisputeEvidence` reserva o envio de um arquivo para uma MED de Pix da Woovi e devolve o `uploadUrl` com as instruções do `PUT`. Quem sobe o arquivo é o cliente: ele não passa pelo servidor MCP.
- `confirmDisputeEvidence` avisa que o arquivo subiu e coloca a evidência na fila para a Woovi.

As três primeiras pedem a permissão `DISPUTE:READ` na chave de API, e as duas de envio, `DISPUTE:RESPOND`.
