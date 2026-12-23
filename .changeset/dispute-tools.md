---
"abacatepay-mcp": minor
---

Tools de disputas (MED no Pix e chargeback no cartão).

- `listDisputes` lista as disputas com motivo, prazo e se cada uma aceita evidência pela API, com filtro por `status` e `paymentMethodKind`.
- `getDispute` traz a venda contestada, a cobrança e o cliente.
- `listDisputeEvidence` mostra o status de cada evidência e o motivo quando ela falha.

As três pedem a permissão `DISPUTE:READ` na chave de API.
