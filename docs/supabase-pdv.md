# Supabase do PDV — passo a passo para o Rogerio

O PDV usa um projeto Supabase **próprio e grátis** (Postgres). O sistema
grava tudo numa tabela criada automaticamente pelo código: `pdv_state_v2`
(produção) e `pdv_state_preview_v2` (preview). Quem acessa é a API do
próprio PDV, pela connection string — o cliente não precisa de conta no
Supabase. **Não precisa criar tabela na mão.**

## 1. Criar o projeto no Supabase

1. Abre https://supabase.com e clica em **Start your project**.
2. Entra com **GitHub** ou com o e-mail `rogerionegocios682@gmail.com`.
3. Clica em **New project**.
4. Nome: `pdv-elegance`.
5. **Database Password**: cria uma senha forte para o banco e **guarda
   essa senha** (anota num lugar seguro). Não manda a senha no chat.
6. Região: escolhe **South America (São Paulo)** se aparecer; senão, a
   mais perto.
7. Plano: **Free**. Clica em **Create new project** e aguarda ficar pronto.

## 2. Copiar a connection string (pooler)

1. No projeto criado, clica no botão **Connect** (no topo da página).
2. Escolhe a opção **Transaction pooler** (ou "Connection string" →
   modo **Transaction**).
3. Copia a URI, que é parecida com:
   `postgresql://postgres.xxxx:[YOUR-PASSWORD]@aws-0-sa-east-1.pooler.supabase.com:6543/postgres`
4. Troca `[YOUR-PASSWORD]` pela senha do banco que você criou no passo 1.
   Se a senha tiver caracteres especiais (`@`, `#`, `%` etc.), usa uma
   senha só com letras e números para não quebrar o endereço.

## 3. Colar na Vercel

1. Abre https://vercel.com, entra no time **Herculano Gestor** e abre o
   projeto **gestor-pdv**.
2. **Settings** (Configurações) → **Environment Variables**
   (Variáveis de ambiente).
3. Adiciona uma variável:
   - Nome: `SUPABASE_DATABASE_URL`
   - Valor: a URI completa do passo 2, já com a tua senha no lugar de
     `[YOUR-PASSWORD]`.
   - Ambientes: marca **Production** e **Preview**.
4. Clica em **Save** (Salvar).
5. Depois, em **Deployments**, abre o último deploy e clica em
   **Redeploy** (Reimplantar) para a variável valer. Se o merge desta
   versão ainda não tiver sido feito, o deploy do merge já pega a
   variável.

## 4. Conferir

1. Abre o PDV e entra pelo botão **Acesso Master** — no primeiro acesso,
   cria a tua senha master.
2. Cadastra uma loja de teste em **Novo cadastro**, volta ao Painel Master
   e ativa a loja.
3. Se aparecer o aviso "Banco compartilhado ainda não configurado", a
   variável não foi aplicada: confere o nome exato
   `SUPABASE_DATABASE_URL`, se marcou Production e Preview, se trocou
   `[YOUR-PASSWORD]` pela senha e faz Redeploy.

## Observações

- `AUTH_SECRET` é opcional: sem ela, o sistema deriva o segredo das
  sessões da própria connection string do Supabase. Se um dia trocar a
  senha do banco, todo mundo precisa entrar de novo (normal).
- No plano grátis, o Supabase pausa o projeto depois de cerca de 1 semana
  sem uso; basta abrir o painel e clicar para reativar. Com a loja usando
  o PDV no dia a dia, isso não acontece.
- O estado é um documento único por ambiente, com os dados isolados por
  loja dentro dele. Com muitas lojas e vendas, no futuro vale separar uma
  linha por loja.
