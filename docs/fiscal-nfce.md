# Módulo Fiscal — NFC-e (65) / NF-e (55)

Foco: **NFC-e para bares e restaurantes, SEFAZ-PE**. NF-e (55) preparada
como segunda etapa (mesma infraestrutura; exige CPF/CNPJ do destinatário).

## Como funciona

- Configuração, documentos, logs e segredos ficam **no servidor**, por
  empresa (`loja.fiscal` / `loja.fiscalSecrets`), fora do estado
  sincronizável do PDV — o frontend não consegue forjar uma autorização.
- Segredos (certificado A1 + senha, CSC, token do provedor) são guardados
  **cifrados (AES-256-GCM)** com a variável `FISCAL_SECRET_KEY` da Vercel
  (mínimo 16 caracteres). Sem essa variável, nenhum segredo é guardado.
  Segredos nunca voltam para a tela.
- A emissão chama um **provedor fiscal contratado** (API REST JSON,
  Bearer token da empresa), que assina com o A1 e transmite à SEFAZ.
  Documento só vira **AUTORIZADA** com cStat 100 + chave de 44 dígitos +
  protocolo no retorno. Rejeição, denegação, pendência e contingência
  off-line (tpEmis=9, só NFC-e) têm status próprios e reprocessamento
  idempotente (mesma venda nunca gera dois documentos vivos).
- Contrato esperado do provedor:
  - `POST {base}/nfce` e `POST {base}/nfe` → `{ cStat, xMotivo, chaveAcesso, protocolo, xml, qrCodeUrl }`
  - `POST {base}/cancelar` `{ chaveAcesso, protocolo, justificativa, modelo }`
  - `GET {base}/consultar/{chaveAcesso}`
  - Adaptar os nomes de campos ao provedor escolhido (Focus NFe,
    PlugNotas, Nuvem Fiscal etc.) em `api/fiscal.mjs` (`providerRequest`
    / `interpretProviderResult`) antes de ligar em produção.
- `FISCAL_PROVIDER_MOCK=1` ativa um provedor simulado **só para
  homologação/testes** (retornos marcados MOCK, sem valor fiscal) e é
  recusado em ambiente de produção. Nunca ativar em produção.

## Requisitos para emitir de verdade (por empresa)

1. CNPJ ativo e **credenciamento NFC-e na SEFAZ-PE** (inscrição estadual).
2. **Certificado digital A1** da empresa (arquivo .pfx + senha).
3. **CSC e idCSC** gerados no portal da SEFAZ-PE.
4. **Provedor fiscal contratado** (plano por documento/mês) com API
   NFC-e/NF-e, homologação e produção; token da empresa.
5. `FISCAL_SECRET_KEY` configurada na Vercel (Production + Preview).
6. Cadastro tributário de cada produto validado pelo **contador**
   (NCM, CEST, CFOP, CSOSN/CST, origem, alíquotas PIS/COFINS/ICMS).
   O sistema não preenche tributário automaticamente.
7. Série e próximo número conferidos (não reutilizar numeração já usada
   em outro emissor na mesma série).

## Fluxo no PDV

Venda fechada → (automático, se ativado) sincroniza e emite NFC-e →
status/chave/QR no comprovante → imprimir DANFE (térmica 58/80mm,
AirPrint/A4, compartilhar) ou enviar chave/consulta por WhatsApp.
Histórico, filtros, cancelamento (justificativa ≥15 caracteres, dentro
do prazo configurado), consulta, XML e reprocessamento ficam no menu
**Fiscal NFC-e**. Permissões: `fiscal.emit/view/reprint` (vendedor e
caixa), `fiscal.cancel` (supervisor/admin), `admin.fiscalSettings`
(só admin).
