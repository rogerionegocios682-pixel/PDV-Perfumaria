# Catálogo Digital — pedidos para retirada na loja

Módulo do PDV Gestão (Herculano Gestor) para o vendedor compartilhar um link
exclusivo da loja. O cliente monta o pedido sem conta, escolhe o local de
retirada e paga **presencialmente na loja**. Sem gateway de pagamento.

## Como funciona

1. **Administrador** abre **Catálogo Digital** no menu, clica em
   *Ativar catálogo e gerar link* e configura os locais de retirada
   (sem local cadastrado, vale a própria loja das Configurações).
2. **Vendedor** copia o link ou compartilha pelo WhatsApp
   (`/catalogo/<token-opaco>`).
3. **Cliente** abre o link sem login: vê só produtos ativos com preço
   válido (foto, categoria, descrição, disponibilidade e numeração),
   busca, filtra por categoria, monta o carrinho, escolhe a loja de
   retirada, informa nome e WhatsApp e toca em **ENVIAR PEDIDO**.
4. O servidor valida produtos, preços atuais e estoque (incluindo
   numeração), grava o pedido (`PED-0001`, status *Aguardando
   confirmação*, pagamento *Pendente*) e mostra a confirmação.
   **Enviar não gera venda nem baixa estoque.**
5. No painel, a loja acompanha: Confirmado → Em separação → Pronto para
   retirada. Na retirada, **Registrar pagamento e finalizar retirada**
   cria a venda no caixa aberto pelo fluxo normal do PDV (baixa de
   estoque e movimento de caixa uma única vez) e marca o pedido como
   pago/retirado.

## Segurança

- O token do link é opaco (48 hex) e só abre o catálogo público e o
  envio do próprio pedido. Não é login e não dá acesso a PDV, estoque,
  relatórios, cadastros ou pedidos de terceiros.
- A API pública nunca expõe custo, fornecedor, usuários nem o token.
- Preço e total são sempre recalculados no servidor; local de retirada
  só entre os cadastrados e ativos; rate limit por IP e por telefone;
  honeypot anti-spam; reenvio do mesmo aparelho devolve o mesmo pedido.
- Desativar o catálogo ou gerar novo link invalida o link anterior.
- Permissões personalizadas: `catalog.view/share/orders` (vendedor),
  `catalog.updateStatus` (caixa/supervisor), `catalog.configure`
  crítica (só administrador). Validação também no servidor, por
  diferença de estado — inclusive integridade do pedido para o dono:
  sem retirada sem pagamento, sem venda duplicada, núcleo imutável.
- Isolamento por empresa: o token resolve uma única loja; produto de
  outra loja é recusado.

## Dados

Tudo fica no documento da loja no Supabase (`data.catalog`):
configuração, locais de retirada e pedidos. Sem banco de produtos
separado — o catálogo lê o cadastro atual.

## Limitações

- Estoque não é reservado no envio; a disponibilidade é conferida no
  envio e de novo na venda da retirada (se acabar antes, o pagamento
  avisa estoque insuficiente).
- Sem notificação automática: a loja vê pedidos novos ao abrir o módulo
  ou tocar em *Atualizar pedidos* (badge no menu mostra aguardando).
- Rate limit em memória por instância serverless (proteção razoável,
  não é WAF).

## Complemento: Pix, comprovantes e fechamento

### Configurar o Pix da loja
Menu **Catálogo Digital → Pix da loja** (só administrador): chave Pix,
beneficiário, banco e cidade. Sem esse cadastro, a opção Pix não aparece
para o cliente e nenhuma chave é inventada. Com cadastro, o cliente vê
chave, beneficiário, banco, QR Code com o valor exato do pedido, botão de
copiar a chave e Pix copia e cola (payload EMV gerado da chave cadastrada).

### Fluxo do cliente
Na finalização escolhe **PIX** ou **Pagamento na loja**. No Pix pode
anexar o comprovante (JPG/PNG comprimido ou PDF até 1 MB) no envio ou
depois, com o token do próprio pedido recebido na confirmação — sem
acesso a pedidos de terceiros. Status financeiros: Aguardando pagamento,
Comprovante enviado, Pagamento em análise, Pagamento aprovado,
Pagamento recusado e Reembolso. **Comprovante enviado não confirma o
pagamento.**

### Conferência na loja
Quem tem a permissão `catalog.approvePayment` (supervisor e caixa por
padrão; administrador pode liberar/bloquear por usuário) vê o
comprovante, coloca em análise, aprova (registrando usuário, data/hora,
valor, forma e identificação da transação) ou recusa com motivo — o
cliente pode reenviar. Reembolso de Pix aprovado cancela a venda ligada
e devolve o estoque.

### Financeiro e fechamento
- Pix aprovado registra a venda **origem Catálogo Digital, forma PIX**,
  uma única vez, com baixa de estoque. Com caixa aberto entra nele; com
  caixa fechado fica **pendente de conciliação** (nunca retroativo em
  caixa encerrado) e é conciliada num caixa aberto pelo painel do
  catálogo, sem duplicar.
- Pagamento presencial usa o caixa aberto e a forma escolhida
  (dinheiro/Pix/cartão), venda vinculada ao pedido.
- Pedido aguardando pagamento, com comprovante pendente ou recusado
  **não entra** no faturamento nem no fechamento.
- Fechamento (tela, PDF e impressão) mostra resumo por origem
  (PDV, Catálogo Digital, total geral), resumo por forma (dinheiro,
  Pix, débito, crédito, outras), detalhe PDV dinheiro/Pix/cartão e
  catálogo Pix/presencial dinheiro/cartão, pedidos do catálogo pagos e
  pendentes, e a origem de cada venda. Pix não soma como dinheiro
  físico de gaveta.
- Total de vendas pagas = vendas PDV pagas + vendas Catálogo pagas.

### Segurança
Comprovante validado no front e no servidor (tipo, tamanho e assinatura
do arquivo), guardado dentro do pedido da empresa, sem URL pública:
só usuários autorizados da loja leem e o cliente só anexa com o token
do próprio pedido. Aprovação duplicada e segunda venda do mesmo pedido
são bloqueadas no servidor; cliente nunca aprova o próprio pagamento;
isolamento entre empresas preservado.

### Limitações do complemento
- Comprovante fica embutido no documento da loja (imagem comprimida,
  PDF até 1 MB); lojas com volume muito alto de pedidos Pix podem
  precisar de armazenamento de arquivos separado no futuro.
- Pedido Pix não aprovado não vira pagamento presencial no painel:
  o cliente paga o Pix, ou a loja cancela e ele faz novo pedido.
- Reembolso após o fechamento do caixa da venda não reescreve o
  fechamento encerrado; aparece como venda cancelada nos relatórios.
