# Firebase do PDV — passo a passo para o Rogerio

O PDV usa um projeto Firebase **próprio** (não o do TurismoOS e não o banco
antigo `jc-2-826f3-default-rtdb`). O sistema grava tudo num documento do
Firestore, coleção `pdv_state`, documento `state` (produção) e
`state_preview` (preview). Quem acessa é a API do próprio PDV, com a chave
da conta de serviço — por isso o cliente não precisa de conta no Firebase.

## 1. Criar o projeto no Firebase

1. Abre https://console.firebase.google.com logado com
   `rogerionegocios682@gmail.com`.
2. Clica em **Adicionar projeto** (Add project).
3. Nome: `pdv-elegance` (ou outro nome que preferir). Aceita os termos e
   clica em **Continuar**.
4. Google Analytics: pode **desativar** (não precisa). Clica em
   **Criar projeto** e aguarda.

## 2. Criar o banco Firestore

1. No menu esquerdo, clica em **Firestore Database**.
2. Clica em **Criar banco de dados** (Create database).
3. Escolhe **Iniciar no modo de produção** (Start in production mode) —
   as regras ficam fechadas para o público, e é assim que deve ficar:
   só a API do PDV, com a chave, consegue ler e gravar.
4. Local: escolhe `southamerica-east1 (São Paulo)` se aparecer; senão
   `us-central`. Clica em **Ativar** (Enable).

Não precisa criar coleção nem documento na mão: o sistema cria sozinho na
primeira gravação.

## 3. Baixar a chave da conta de serviço

1. No canto superior esquerdo, clica na engrenagem ⚙️ ao lado de
   "Visão geral do projeto" → **Configurações do projeto**.
2. Aba **Contas de serviço** (Service accounts).
3. Clica em **Gerar nova chave privada** (Generate new private key) →
   **Gerar chave**. Baixa um arquivo `.json`.
4. **Não manda esse arquivo no chat nem para ninguém.** Ele é a senha do
   banco. Guarda no computador até o passo 4.

## 4. Colar a chave na Vercel

1. Abre https://vercel.com, entra no time **Herculano Gestor** e abre o
   projeto **gestor-pdv**.
2. **Settings** (Configurações) → **Environment Variables**
   (Variáveis de ambiente).
3. Adiciona uma variável:
   - Nome: `FIREBASE_SERVICE_ACCOUNT`
   - Valor: abre o arquivo `.json` baixado, copia **todo o conteúdo** e
     cola aqui.
   - Ambientes: marca **Production** e **Preview**.
4. Clica em **Save** (Salvar).
5. Depois, em **Deployments**, abre o último deploy e clica em
   **Redeploy** (Reimplantar) para a variável valer. Se o merge desta
   versão ainda não tiver sido feito, o deploy do merge já pega a
   variável.

## 5. Conferir

1. Abre o PDV e entra pelo botão **Acesso Master** — no primeiro acesso,
   cria a tua senha master.
2. Cadastra uma loja de teste em **Novo cadastro**, volta ao Painel Master
   e ativa a loja.
3. Se aparecer o aviso "Banco compartilhado ainda não configurado", a
   variável não foi aplicada: confere o nome exato
   `FIREBASE_SERVICE_ACCOUNT`, se marcou Production e Preview, e faz
   Redeploy.

## Observações

- `AUTH_SECRET` é opcional: sem ela, o sistema deriva o segredo das
  sessões da própria chave do Firebase. Se um dia trocar a chave, todo
  mundo precisa entrar de novo (normal).
- O documento único do Firestore tem limite de 1 MB. Com muitas lojas e
  vendas, no futuro vale separar um documento por loja — o desenho atual
  já isola os dados por loja dentro do documento.
