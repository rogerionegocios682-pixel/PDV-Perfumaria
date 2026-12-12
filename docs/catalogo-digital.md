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
