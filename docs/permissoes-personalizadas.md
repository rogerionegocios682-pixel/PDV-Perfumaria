# Permissões Personalizadas por usuário

## Perfis (mapeamento)
- **Administrador** → `ADMIN`
- **Supervisor** → `MANAGER` (Gerente)
- **Vendedor** → `SELLER` (vendedor cadastrado) e `CASHIER` (operador de caixa)

## Regras
1. O perfil define as permissões padrão.
2. O administrador pode liberar (`customPermissions[key] = true`) ou bloquear
   (`false`) individualmente, na tela de Usuários ou de Vendedores, seção
   **PERMISSÕES PERSONALIZADAS** (módulos PDV e Vendas, Caixa, Estoque,
   Promoções, Relatórios, Administração).
3. Bloqueio explícito prevalece sobre o padrão do perfil.
4. Permissões administrativas críticas (cadastrar/editar/bloquear usuários,
   alterar perfis, gerenciar permissões, configurações da empresa e fiscais)
   nunca são concedidas a Vendedor/Supervisor por personalização — o editor
   mostra "Só administrador" e o servidor remove esses overrides ao gravar.
5. Só o Administrador altera permissões/perfis; ninguém altera as próprias.
6. Limite de desconto individual (`discountLimitPercent`): cadastro novo de
   Vendedor nasce com 0%, Supervisor com 20% sugerido, Administrador sem
   limite. A regra global da loja (`settings.maxDiscountPercent`), se
   definida, limita todos. Cadastros antigos sem limite gravado mantêm o
   comportamento anterior até o administrador editar.
7. Validação no front (PDV mostra o limite e bloqueia antes de finalizar) e
   no backend: `POST /api/state` compara o estado atual com o enviado e
   recusa com 403 qualquer mudança sem permissão (venda com desconto acima
   do limite, cancelamento, sangria, produto, estoque, usuários etc.),
   mesmo por requisição direta.
8. Auditoria: cada alteração de permissão/limite gera log
   `ALTERACAO_PERMISSAO` com administrador, usuário afetado, permissão,
   valor anterior, novo valor e data/hora (tela Histórico).
9. Aplicação imediata: o backend lê o cadastro atual a cada gravação; no
   aparelho do funcionário, vale na próxima sincronização/login.

## Limitações honestas
- Não existe módulo de **Promoções** nem **configurações fiscais** no sistema
  atual: essas permissões estão no catálogo como "preparadas" e passam a
  valer quando os módulos existirem. Nenhum módulo novo foi criado.
- Imprimir/exportar relatórios e comprovantes são ações locais no navegador:
  o front esconde/bloqueia, mas não há como o servidor impedir um print
  direto do navegador.
- A leitura de dados continua sendo o documento inteiro da loja (arquitetura
  atual): relatórios são filtrados por permissão na tela, mas um usuário
  técnico com o token ainda recebe o `data` da própria loja. Separar leitura
  por permissão exigiria mudar a arquitetura de sincronização.
- Vendedores antigos: as permissões antigas (`Seller.permissions`) são
  convertidas em personalizações na primeira edição; o campo antigo é
  mantido para compatibilidade.
