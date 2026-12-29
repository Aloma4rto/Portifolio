# Coffee Hub — plano do banco de dados online (gratuito e seguro)

> **Status:** plano para a próxima etapa. Nada foi implementado ainda: nenhuma
> conta foi criada, nenhuma chave foi gerada e o código dos aplicativos não
> foi alterado. Primeiro você testa a versão Linux; depois a gente implementa
> junto, seguindo o roteiro da seção 5.
>
> **Consulta de preços e limites feita em 27 de dezembro de 2026**, nas
> páginas oficiais de cada serviço (links no fim do documento). Planos
> gratuitos mudam com o tempo — antes de criar a conta, vale conferir de novo.

## Resumo em 30 segundos

- **Recomendação: Supabase** (Postgres + login + regras de segurança no banco),
  na região **São Paulo (`sa-east-1`)**.
- Ele resolve exatamente o que falta hoje: vários usuários com login, dados
  sincronizados entre Android e Linux, e permissões iguais para barista e
  consumidor — sem você precisar manter um servidor próprio.
- De quebra, você pratica **SQL de verdade** (tabelas, chaves, relacionamentos
  e políticas de acesso), o que conta muito no portfólio e nos estudos de ADS.
- O preço dessa escolha no plano gratuito: o projeto **pausa após ~1 semana
  sem atividade** (dá para reativar pelo painel) e o envio de e-mails de
  login é bem limitado (detalhes honestos na seção 6).

---

## 1. Comparação das opções gratuitas

Comparei as três opções que fazem sentido para um app sem servidor próprio,
feito por um estudante, que precisa de login + dados compartilhados entre
celular e desktop.

| Critério | **Supabase** (recomendado) | **Firebase** (Google) | **Neon** |
|---|---|---|---|
| Tipo de banco | **PostgreSQL** (relacional, SQL) | Cloud Firestore (**NoSQL**, documentos JSON) | **PostgreSQL** (relacional, SQL) |
| Login incluído | Sim — Supabase Auth (e-mail/senha, Google etc.), **50.000 usuários ativos/mês** no gratuito | Sim — Firebase Authentication, **50.000 usuários ativos/mês** no gratuito | Sim — Managed Better Auth, até **60.000 usuários ativos/mês por projeto** no gratuito |
| Limites do gratuito que importam aqui | **500 MB** de banco por projeto, **2 projetos ativos**, 5 GB de transferência/mês, 1 GB de arquivos, requisições de API ilimitadas | **1 GiB** armazenado, **50.000 leituras e 20.000 escritas por dia**, 10 GiB de transferência/mês | **1 GB** de banco por projeto (20 GB somando todos), **100 CU-hours** de computação/mês por projeto, 5 GB de transferência/mês |
| Pausa por inatividade | **Sim** — projeto gratuito pausa após ~1 semana de pouca atividade; reativa pelo painel | Não pausa; se estourar a cota do dia, o serviço para até a cota resetar (meia-noite no horário do Pacífico) | Não pausa o projeto; o banco "dorme" após 5 min ocioso e acorda sozinho na próxima consulta |
| Região no Brasil | **São Paulo (`sa-east-1`)** disponível | **São Paulo (`southamerica-east1`)** disponível para o Firestore | **São Paulo (`aws-sa-east-1`)** para Postgres e Auth; alguns serviços extras (Functions, Object Storage, Realtime) ainda não chegaram nessa região |
| Segurança para app sem servidor | Feito para isso: a chave pública vai no app e quem manda é a **Row Level Security (RLS)** dentro do Postgres | Feito para isso também: **Security Rules** no Firestore | O banco é ótimo, mas o acesso direto do app (sem expor a string de conexão, que é secreta) é um caminho menos maduro/documentado que o do Supabase — risco de precisar de uma camada de API própria |
| Facilidade para o seu nível | Alta: você já experimentou, a documentação é boa e o painel mostra as tabelas; o conceito novo é só a RLS | Alta para começar (SDK muito amigável), mas modelar relações (receita → opiniões → favoritos) em documentos exige truques, e **não ensina SQL** | Média: Postgres você aproveita, mas o ecossistema de backend (Auth/Data API) é mais novo e com menos exemplos prontos para app mobile/desktop |
| Saída / portabilidade | É Postgres padrão: dá para exportar com `pg_dump` e levar para outro lugar | Dados em formato proprietário do Firestore; sair exige converter documentos | É Postgres padrão: exportação com `pg_dump`, igual ao Supabase |

**Fontes oficiais consultadas em 27/12/2026:** páginas de preços e limites do
[Supabase](https://supabase.com/llms-full.txt),
[Firebase](https://firebase.google.com/pricing) e
[Neon](https://neon.com/pricing), mais a documentação de regiões e limites
listada no fim. Os números acima vieram dessas páginas — não de blogs.

### Leitura rápida da tabela

- **Firebase** é o mais "piloto automático", mas cobra o preço em aprendizado:
  nada de SQL, e consultas relacionais simples ("média de notas por receita",
  "uma opinião por pessoa em cada receita") viram malabarismo com documentos
  duplicados. Para um portfólio de quem está aprendendo SQL, é um desvio.
- **Neon** tem o plano gratuito mais generoso e não pausa — é um plano B
  excelente. O problema é prático: o Coffee Hub é um app **sem servidor**; a
  string de conexão do Postgres é um segredo que **nunca** pode ir dentro do
  APK/.deb. O Supabase foi desenhado exatamente para esse cenário (chave
  pública + RLS); no Neon, esse caminho ainda é mais novo e menos guiado.
- **Supabase** junta as três coisas que importam aqui: Postgres/SQL de
  verdade, login pronto e um modelo de segurança pensado para app cliente.
  Os limites gratuitos (500 MB, 50 mil usuários ativos/mês) são folga de
  sobra para o Coffee Hub por muito tempo.

---

## 2. Recomendação: Supabase, região São Paulo

**Por que ele combina com este projeto:**

1. **Multiusuário de verdade, sem servidor seu.** O Supabase Auth cuida de
   cadastro, login e senha (hash, recuperação etc.). Você nunca guarda senha
   de ninguém — isso é trabalho do serviço de autenticação.
2. **Permissões iguais para barista e consumidor, garantidas no banco.**
   O tipo de perfil (`barista`/`consumidor`) é só um campo do perfil; as
   regras de acesso (RLS) tratam todo usuário logado igual: todo mundo lê o
   que é público e só mexe no que é seu. Ninguém "fura" isso editando o app,
   porque a regra mora no banco, não no celular.
3. **Aprendizado de SQL com retorno imediato.** Tabelas, chaves estrangeiras,
   `unique`, `check`, índices e políticas de RLS são exatamente a base que
   você está estudando — e ficam visíveis no GitHub como um arquivo
   `schema.sql` bem comentado. Isso é portfólio forte para estágio.
4. **Latência boa no Brasil.** Criando o projeto em **South America
   (São Paulo) `sa-east-1`**, as consultas viajam pouco. Atenção: a região é
   escolhida na criação e **não dá para trocar depois** sem criar outro
   projeto — por isso ela é o primeiro passo do roteiro.
5. **Continuidade com o que você já viu.** Você já experimentou o Supabase;
   reaproveitar essa familiaridade deixa a implementação mais rápida e
   menos frustrante.
6. **Sem prender você.** Por baixo é PostgreSQL padrão. Se um dia quiser
   sair, exporta com `pg_dump` e leva tabelas e dados para Neon, um Postgres
   próprio ou outro provedor (seção 6).

**O que ele não resolve sozinho** (para não criar expectativa errada):
e-mails de confirmação/recuperação em escala (o remetente embutido é só para
teste — seção 6), backup automático no plano gratuito e a pausa por
inatividade. Tudo isso tem contorno conhecido, descrito adiante.

---

## 3. Desenho do banco

Hoje os dados vivem no `localStorage`, nestas chaves: `profile`,
`userRecipes`, `favorites`, `opinions`, `journey` e `theme`. O desenho
abaixo é a tradução direta disso para tabelas — com uma diferença importante:
agora **cada linha tem um dono** (o usuário logado), e é isso que permite
várias pessoas usarem o mesmo banco sem pisar nos dados uma da outra.

> O tema claro/escuro **continua local** de propósito: é preferência do
> aparelho, não precisa sincronizar nem ir para o banco.

### As tabelas, em linguagem simples

**`profiles` — quem é a pessoa** (um por usuário logado)

| Campo | Tipo | Para quê |
|---|---|---|
| `id` | `uuid` (chave primária) | Mesmo id do usuário no Supabase Auth |
| `display_name` | texto, até 60 | Nome que aparece nas receitas e opiniões |
| `profile_type` | `barista` ou `consumidor` | Só um rótulo — **não** muda permissão nenhuma |
| `bio` | texto, até 300 | O "sobre você" atual |
| `created_at` / `updated_at` | data/hora | Controle básico |

O e-mail e a senha **não** ficam aqui: ficam no schema `auth`, gerenciado
pelo Supabase, e nunca são expostos para o app.

**`recipes` — receitas clássicas e publicadas**

| Campo | Tipo | Para quê |
|---|---|---|
| `id` | `uuid` (chave primária) | Identificador único |
| `author_id` | `uuid` → `profiles.id` | Quem publicou; **nulo** nas 7 clássicas oficiais |
| `slug` | texto único, opcional | `espresso`, `v60` etc. — faz a ponte com os ids atuais do app e ajuda na migração dos favoritos/opiniões locais |
| `is_official` | sim/não | Marca as receitas clássicas; usuário comum não consegue criar receita "oficial" |
| `title` / `method` / `prep_time` | texto com limite | Nome, método e tempo (ex.: "5 min") |
| `difficulty` | `Fácil`, `Média` ou `Difícil` | Mesmas opções do formulário atual |
| `description` | texto, até 240 | Descrição curta |
| `ingredients` / `steps` | lista de textos (`text[]`) | Uma linha do formulário = um item da lista, igual ao app hoje |
| `created_at` / `updated_at` | data/hora | Ordenação e controle |

**`opinions` — nota e comentário em uma receita**

| Campo | Tipo | Para quê |
|---|---|---|
| `id` | `uuid` (chave primária) | Identificador único |
| `recipe_id` | `uuid` → `recipes.id` | Qual receita |
| `author_id` | `uuid` → `profiles.id` | Quem opinou |
| `rating` | inteiro de 1 a 5 | A nota em estrelas |
| `comment` | texto, 1–400 | O comentário |
| `created_at` / `updated_at` | data/hora | Controle |

Regra de ouro: **`unique (recipe_id, author_id)`** — uma opinião por pessoa
em cada receita. Se a pessoa opinar de novo, o app atualiza a opinião dela
em vez de duplicar (isso também evita inflar a média).

**`favorites` — favoritos de cada pessoa** (privado)

Chave primária composta `(user_id, recipe_id)`: a própria chave impede
favoritar duas vezes a mesma receita. Mais `created_at`.

**`journey_entries` — trajetória** (privada, por enquanto)

`id`, `user_id` → `profiles.id`, `entry_date` (a data do marco), `title`
(até 90), `description` (até 300), `created_at`/`updated_at`. Começa
privada porque é um diário pessoal; se um dia você quiser "trajetória
pública no perfil", é adicionar uma coluna `is_public` e ajustar uma
política — fica como evolução anotada, não como complicação agora.

### Relacionamentos, resumindo

- Um **perfil** publica **várias receitas** e **várias opiniões**.
- Uma **receita** recebe **várias opiniões** e é favoritada por **várias
  pessoas** (a tabela `favorites` é a ponte).
- Apagar uma receita apaga junto as opiniões e favoritos dela
  (`on delete cascade`) — nada fica órfão apontando para o vazio.
- Apagar a conta apaga o perfil e, em cascata, o conteúdo da pessoa.
  (Se um dia preferir manter as receitas como "autor removido", troca-se o
  `cascade` por `set null` — decisão de produto, fácil de mudar agora.)

### SQL pronto para colar

Este é o script que a gente roda **uma vez** no SQL Editor do Supabase na
etapa de implementação. Ele cria as tabelas, liga a Row Level Security em
todas, define as políticas e já deixa o gatilho que cria o perfil quando
alguém se cadastra. Guarde este arquivo no repositório como
`supabase/schema.sql` — ele é parte do portfólio.

```sql
-- ============================================================
-- Coffee Hub — schema inicial (Postgres / Supabase)
-- Rode uma vez no SQL Editor do Supabase.
-- ============================================================

-- ---------- Tabelas ----------

create table public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default '' check (char_length(display_name) <= 60),
  profile_type text not null default 'barista'
               check (profile_type in ('barista', 'consumidor')),
  bio          text not null default '' check (char_length(bio) <= 300),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create table public.recipes (
  id          uuid primary key default gen_random_uuid(),
  author_id   uuid references public.profiles (id) on delete cascade,
  slug        text unique,
  is_official boolean not null default false,
  title       text not null check (char_length(title) between 1 and 80),
  method      text not null check (char_length(method) between 1 and 40),
  prep_time   text not null default '' check (char_length(prep_time) <= 30),
  difficulty  text not null check (difficulty in ('Fácil', 'Média', 'Difícil')),
  description text not null default '' check (char_length(description) <= 240),
  ingredients text[] not null check (cardinality(ingredients) between 1 and 30),
  steps       text[] not null check (cardinality(steps) between 1 and 30),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  -- Receita oficial não tem autor; receita de usuário sempre tem.
  check ((is_official and author_id is null)
      or (not is_official and author_id is not null))
);

create table public.opinions (
  id         uuid primary key default gen_random_uuid(),
  recipe_id  uuid not null references public.recipes (id) on delete cascade,
  author_id  uuid not null references public.profiles (id) on delete cascade,
  rating     int  not null check (rating between 1 and 5),
  comment    text not null check (char_length(comment) between 1 and 400),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (recipe_id, author_id)  -- uma opinião por pessoa em cada receita
);

create table public.favorites (
  user_id    uuid not null references public.profiles (id) on delete cascade,
  recipe_id  uuid not null references public.recipes (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, recipe_id)
);

create table public.journey_entries (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  entry_date  date not null,
  title       text not null check (char_length(title) between 1 and 90),
  description text not null default '' check (char_length(description) <= 300),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Índices para as consultas mais comuns (por autor, por receita, por data)
create index recipes_author_idx        on public.recipes (author_id);
create index opinions_recipe_idx       on public.opinions (recipe_id);
create index opinions_author_idx       on public.opinions (author_id);
create index favorites_recipe_idx      on public.favorites (recipe_id);
create index journey_user_date_idx     on public.journey_entries (user_id, entry_date desc);

-- ---------- updated_at automático ----------

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger profiles_touch  before update on public.profiles
  for each row execute function public.touch_updated_at();
create trigger recipes_touch   before update on public.recipes
  for each row execute function public.touch_updated_at();
create trigger opinions_touch  before update on public.opinions
  for each row execute function public.touch_updated_at();
create trigger journey_touch   before update on public.journey_entries
  for each row execute function public.touch_updated_at();

-- ---------- Perfil automático no cadastro ----------

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name, profile_type)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'display_name', ''),
    case when new.raw_user_meta_data ->> 'profile_type' = 'consumidor'
         then 'consumidor' else 'barista' end
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- Row Level Security: ligar em TODAS as tabelas ----------

alter table public.profiles        enable row level security;
alter table public.recipes         enable row level security;
alter table public.opinions        enable row level security;
alter table public.favorites       enable row level security;
alter table public.journey_entries enable row level security;

-- Permissões mínimas: primeiro tira tudo, depois devolve só o necessário.
revoke all on public.profiles, public.recipes, public.opinions,
              public.favorites, public.journey_entries
  from anon, authenticated;

grant select on public.profiles, public.recipes, public.opinions to anon;
grant select, insert, update, delete
  on public.profiles, public.recipes, public.opinions,
     public.favorites, public.journey_entries
  to authenticated;

-- ---------- Políticas (quem pode fazer o quê) ----------
-- (select auth.uid()) = id do usuário logado; nulo se ninguém estiver logado.

-- Perfis: nome/tipo/bio são públicos; cada um só cria e edita o próprio.
create policy "perfis são públicos para leitura"
  on public.profiles for select to anon, authenticated using (true);
create policy "cada um cria o próprio perfil"
  on public.profiles for insert to authenticated
  with check (id = (select auth.uid()));
create policy "cada um edita o próprio perfil"
  on public.profiles for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- Receitas: leitura pública; publicar/editar/apagar só o autor,
-- e ninguém cria receita "oficial" pelo app.
create policy "receitas são públicas para leitura"
  on public.recipes for select to anon, authenticated using (true);
create policy "logado publica receita em seu nome"
  on public.recipes for insert to authenticated
  with check (author_id = (select auth.uid()) and not is_official);
create policy "autor edita a própria receita"
  on public.recipes for update to authenticated
  using (author_id = (select auth.uid()))
  with check (author_id = (select auth.uid()) and not is_official);
create policy "autor apaga a própria receita"
  on public.recipes for delete to authenticated
  using (author_id = (select auth.uid()));

-- Opiniões: leitura pública; escrever/editar/apagar só as próprias.
create policy "opiniões são públicas para leitura"
  on public.opinions for select to anon, authenticated using (true);
create policy "logado opina em seu nome"
  on public.opinions for insert to authenticated
  with check (author_id = (select auth.uid()));
create policy "autor edita a própria opinião"
  on public.opinions for update to authenticated
  using (author_id = (select auth.uid()))
  with check (author_id = (select auth.uid()));
create policy "autor apaga a própria opinião"
  on public.opinions for delete to authenticated
  using (author_id = (select auth.uid()));

-- Favoritos: privados — só o dono vê e mexe.
create policy "favoritos são privados"
  on public.favorites for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Trajetória: privada — só o dono vê e mexe.
create policy "trajetória é privada"
  on public.journey_entries for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
```

### O que cada política significa (uma frase cada)

- **Perfis públicos para leitura** — qualquer pessoa, mesmo sem login, pode
  ver nome, tipo e bio (é o que aparece como autor da receita); e-mail
  nunca entra aqui.
- **Cada um cria/edita o próprio perfil** — logado, você só altera a linha
  cujo `id` é o seu; tentar editar o perfil de outra pessoa é recusado
  pelo banco.
- **Receitas públicas para leitura** — o catálogo (clássicas + publicadas)
  é visível sem login, igual a uma vitrine.
- **Logado publica em seu nome** — para publicar precisa estar logado, a
  receita nasce ligada ao seu id e **nunca** como oficial.
- **Autor edita/apaga a própria receita** — ninguém altera nem remove a
  receita de outra pessoa, e as clássicas oficiais ficam intocáveis pelo app.
- **Opiniões públicas para leitura** — notas e comentários aparecem para
  todo mundo, com o nome do autor vindo do perfil.
- **Logado opina em seu nome / autor edita/apaga a própria** — opinião é
  sempre de quem está logado; combinada com o `unique`, cada pessoa tem no
  máximo uma opinião por receita, editável por ela mesma.
- **Favoritos privados** — sua lista de favoritos só existe para você;
  nem outro usuário logado consegue lê-la.
- **Trajetória privada** — seu diário de marcos só você vê e edita.

Detalhe que vale ouro no portfólio: repare que **nenhuma política olha o
`profile_type`**. Barista e consumidor têm exatamente as mesmas permissões,
como você desenhou o Coffee Hub desde o começo — e isso está garantido no
banco, não só escondido na interface.

---

## 4. Segurança na prática

### As duas chaves (o conceito mais importante)

O Supabase trabalha com dois tipos de chave — e confundir os dois é o erro
de segurança mais comum em projetos de estudante:

| Chave | Onde pode viver | O que ela faz |
|---|---|---|
| **Publishable** (`sb_publishable_...`; em projetos antigos, a `anon`) | **Pode** ir no app e no GitHub | Identifica o projeto, mas **não** libera nada sozinha: quem decide o que cada um acessa são as políticas de RLS + o login do usuário |
| **Secret** (`sb_secret_...`; antiga `service_role`) | **Nunca** no app, **nunca** no GitHub | Ignora a RLS e tem acesso total ao banco — é a chave-mestra. Só existiria num servidor controlado por você, que o Coffee Hub nem tem |

Regra simples: **o Coffee Hub só usa a chave publishable.** A secret você
nem precisa copiar para lugar nenhum nesta etapa. Se um dia ela vazar em
algum commit, o conserto é revogar/rotacionar no painel imediatamente —
apagar o commit depois não basta, porque o histórico do Git guarda.

> Mudança recente que vale saber: o Supabase está aposentando os nomes
> `anon`/`service_role` em favor de publishable/secret (previsão de
> desligamento das antigas no início de 2027). Num projeto novo, use os
> nomes novos desde o começo.

### O que pode e o que não pode ir para o GitHub

**Pode (e deve, é portfólio):**

- O código do app com a **URL do projeto** e a **chave publishable**
  (elas são públicas por desenho; a proteção é a RLS).
- `supabase/schema.sql` com tabelas e políticas — mostra que você pensou
  em segurança.
- `.env.example` com os **nomes** das variáveis e valores de mentira.

**Nunca pode:**

- Chave secret/`service_role`, senha do banco, string de conexão do
  Postgres, tokens pessoais do Supabase ou do GitHub.
- Arquivo `.env` de verdade, dumps do banco com dados de usuários,
  senhas de teste reais.

Para isso, o `.gitignore` do repositório ganha linhas como:

```gitignore
.env
.env.*
!.env.example
*.dump
*.backup
```

E um hábito que vale para a vida toda: **antes do primeiro `git push`,
rode `git status` e leia a lista de arquivos.** Nove em cada dez vazamentos
de estudante acontecem porque um `.env` entrou no commit sem querer.

### Validação em duas camadas

- **No app** (experiência): os `maxlength` que os formulários já têm,
  nota entre 1 e 5, campos obrigatórios — resposta rápida para o usuário.
- **No banco** (segurança de verdade): os `check` do schema repetem esses
  limites. Mesmo que alguém monte uma requisição manual fora do app, o
  Postgres recusa título gigante, nota 99 ou comentário vazio.
- **Na exibição**: o app já escapa HTML ao mostrar textos (`esc()` no
  `app.js`) — isso continua valendo e impede que um comentário malicioso
  vire código na tela de outra pessoa (XSS).

### Anti-abuso básico (sem exagerar no MVP)

- **Login obrigatório para escrever**: sem conta, só leitura do público.
  Isso já corta a maior parte do spam anônimo.
- **Uma opinião por pessoa por receita** (o `unique`) e limites de tamanho
  em tudo — ninguém enche o banco com texto infinito.
- **Limites de autenticação do próprio Supabase**: tentativas de login e
  envios de e-mail têm teto por hora configurável no painel; deixe os
  padrões e não afrouxe sem motivo.
- **Quando abrir para o público de verdade**: ativar confirmação de e-mail
  com SMTP próprio e, se aparecer cadastro robô, o CAPTCHA que o Supabase
  Auth suporta. Para a fase de portfólio/teste com amigos, isso é exagero.
- **Acompanhar o uso no painel** de vez em quando: tamanho do banco,
  usuários ativos e transferência. Com 500 MB e textos curtos, você tem
  espaço para dezenas de milhares de receitas e opiniões.

---

## 5. Roteiro de implementação (etapas pequenas, nesta ordem)

A ideia é nunca ficar com o app quebrado: cada etapa termina com algo
testável, e o app atual continua funcionando até a troca ser ligada.

### Etapa 0 — Você testa o Linux (agora)

Instalar o `.deb` no Mint, abrir pelo menu do Cinnamon, usar um pouco e
anotar o que estranhar. Banco de dados nenhum entra ainda.

### Etapa 1 — Você cria o projeto no Supabase (~10 min, comigo guiando)

1. Criar a conta no Supabase (se ainda não tiver) e um projeto novo,
   ex.: `coffee-hub`.
2. **Região: South America (São Paulo) `sa-east-1`** — não dá para mudar
   depois.
3. Definir a senha do banco e guardá-la no seu gerenciador de senhas
   (ela **não** vai para o código nem para o chat).
4. Me passar só duas informações públicas: a **URL do projeto** e a
   **chave publishable**. Nada além disso é necessário.

### Etapa 2 — Criar as tabelas (você cola, eu explico)

No SQL Editor do painel, colar o `schema.sql` da seção 3 e executar.
Depois, conferir no Table Editor se as 5 tabelas existem e se a RLS está
ligada em todas. Em seguida, semear as 7 receitas clássicas a partir do
`SEED_RECIPES` que já existe no `app.js` (scriptzinho de importação, para
não digitar tudo de novo nem criar divergência entre app e banco), com
`is_official = true` e os `slug` atuais (`espresso`, `v60`, ...).

### Etapa 3 — Login no app (eu codifico, você testa)

- Adicionar a biblioteca oficial `@supabase/supabase-js` ao projeto
  (dependência no `package.json`, com um passo de empacotamento simples —
  a gente decide junto entre isso e carregar via CDN com versão fixa;
  para portfólio, dependência declarada é o caminho mais limpo).
- Nova tela simples de **entrar / criar conta** (e-mail + senha, nome e
  tipo de perfil no cadastro), reaproveitando o visual atual.
- Sessão persistente: logou uma vez, continua logado ao reabrir o app,
  no Android e no Linux.
- Durante o desenvolvimento, testar com 2 contas suas (ex.: uma "barista"
  e uma "consumidora") para provar que as permissões são iguais e que
  ninguém mexe nos dados do outro.

### Etapa 4 — Trocar a camada de dados (eu codifico)

Hoje tudo passa pelo objeto `store` (`store.get`/`store.set` no
`localStorage`) e pelo `state` em memória. A troca é cirúrgica, sem
reescrever a interface:

- Criar um módulo de acesso a dados (ex.: `www/db.js`) com funções como
  `listRecipes()`, `publishRecipe()`, `toggleFavorite()`,
  `saveOpinion()`, `listJourney()`, `saveProfile()` — por dentro, elas
  chamam o Supabase; por fora, devolvem os mesmos formatos que as telas
  já usam.
- As telas de renderização (`renderRecipes`, `openRecipe`,
  `renderJourney`...) continuam quase iguais: elas leem do `state`.
  O que muda é **de onde o `state` é preenchido** (banco, de forma
  assíncrona, com um estado de "carregando") e **para onde as ações
  salvam** (em vez de `store.set(...)`, chamam o `db.js` e atualizam a
  tela com a resposta).
- Os pontos exatos de troca no `app.js` atual são poucos e conhecidos:
  favoritar, enviar opinião, publicar receita, adicionar/remover marco
  da trajetória e salvar perfil.
- O `store` não some: ele continua guardando o **tema** e um cache de
  leitura (última lista de receitas vista), para o app abrir rápido e
  mostrar algo útil mesmo sem internet — com aviso honesto de "você está
  offline, mostrando a última versão salva". Escrita offline com fila de
  sincronização fica fora do MVP; é complexidade que não se paga agora.
- Médias de nota: no começo, calculadas no app a partir das opiniões
  carregadas (como hoje). Se crescer, vira uma consulta agregada no banco.

### Etapa 5 — Migrar seus dados locais de teste

No primeiro login em cada aparelho, se houver dados no `localStorage`, o
app oferece: **"Importar dados deste aparelho para sua conta?"**

- Perfil local → atualiza `profiles` (nome, tipo, bio).
- Receitas suas → inseridas em `recipes` com você como autor; o app
  guarda o mapa "id local → id novo".
- Favoritos e opiniões nas clássicas → ligados pelo `slug`
  (`v60` → receita oficial correspondente); nas suas receitas, pelo mapa
  de ids acima. Opinião importada usa `upsert` para respeitar o
  "uma por pessoa por receita".
- Trajetória → inserida em `journey_entries`.
- Antes de importar, o app oferece baixar um **backup JSON** dos dados
  locais. Depois de importar, marca a migração como feita (por usuário)
  para não duplicar, e os dados locais antigos podem ser limpos com a
  sua confirmação.

### Etapa 6 — Testar nos dois apps (roteiro de conferência)

1. **Web/navegador primeiro** (ciclo rápido): cadastro, login, publicar,
   opinar, favoritar, trajetória, sair e entrar de novo.
2. **Teste de segurança com 2 contas**: com a conta B, tentar (pela
   interface e, se quiser ver a RLS trabalhando, por uma requisição
   manual) editar a receita da conta A e ler os favoritos/trajetória
   dela — tudo tem que ser recusado ou vir vazio.
3. **Linux**: gerar `.deb`/AppImage novos, instalar no Mint, logar com a
   mesma conta e conferir se receitas/favoritos/trajetória estão lá.
4. **Android**: gerar o APK pelo GitHub Actions, instalar, logar e
   repetir a conferência. Publicar algo no celular e ver aparecer no
   desktop (e vice-versa) é o teste que prova a sincronização.
5. **Sem login**: abrir o app deslogado e confirmar que só o público
   aparece (receitas, opiniões, perfis) e que escrever pede login.

### Etapa 7 — Atualizar o portfólio

Atualizar os READMEs (o que mudou, diagrama simples das tabelas, como
rodar com o próprio projeto Supabase usando `.env.example`), subir os
zips novos para o GitHub e, se quiser, uma captura de tela do app logado
nos dois sistemas. O `schema.sql` comentado entra no repositório.

---

## 6. Riscos e limitações honestos (e o caminho de saída)

**Do plano gratuito do Supabase, sem maquiagem:**

1. **Pausa por inatividade.** Projeto gratuito com pouca atividade por
   ~1 semana é pausado; enquanto pausado, o app não alcança o banco.
   Não apaga nada: você reativa pelo painel (o Supabase mantém o projeto
   restaurável por um bom período — confira o prazo vigente no painel).
   Para portfólio, o risco prático é um recrutador abrir o app bem na
   semana em que ele dormiu. Contornos: usar o app de vez em quando
   (algumas consultas por dia costumam manter o projeto acordado, sem
   garantia), deixar o cache offline mostrando as receitas clássicas, e
   anotar no README que é um projeto gratuito que pode precisar de
   reativação. Se um dia virar produto com usuários reais, o plano Pro
   (a partir de US$ 25/mês na consulta de 27/12/2026) elimina a pausa.
2. **E-mails de login bem limitados.** O remetente embutido do Supabase é
   para teste: envia só **2 e-mails por hora** e apenas para endereços da
   equipe do projeto. Ou seja: você consegue testar cadastro/confirmação,
   mas um amigo se cadastrando **não** receberia o e-mail de confirmação.
   Saídas, em ordem de esforço: (a) na fase de teste, desligar a
   confirmação de e-mail (aceita cadastro com e-mail não verificado —
   ok para portfólio, ruim para produto); (b) configurar um SMTP próprio
   gratuito de um provedor de e-mail transacional e ligar a confirmação;
   (c) oferecer login com Google. A gente decide isso na Etapa 3, com os
   olhos abertos — não é detalhe que possa ficar escondido.
3. **Sem backup automático no gratuito.** Se algo apagar dados, não há
   "voltar no tempo" do provedor. Contorno simples e suficiente aqui:
   exportar um `pg_dump` de vez em quando e guardar fora do Supabase
   (e o `schema.sql` no GitHub reconstrói a estrutura do zero).
4. **Tetos que um dia chegam**: 500 MB de banco, 5 GB de transferência/
   mês, 2 projetos ativos, CPU/RAM compartilhadas modestas. Para textos
   curtos de receitas e opiniões, isso é folga para muito uso de
   portfólio; fotos de receitas, se entrarem um dia, devem ir para o
   Storage (1 GB no gratuito) com imagens comprimidas — nunca dentro da
   tabela como texto gigante.
5. **Dependência de um provedor.** Preços e limites gratuitos podem mudar
   (já mudaram em todos os três comparados). É o risco normal de qualquer
   serviço gratuito — e é por isso que o desenho usa Postgres padrão e
   SQL portável, sem recursos exóticos.

**Caminho de saída, se um dia precisar trocar:**

- **Dados**: `pg_dump` exporta tabelas e conteúdo em formato padrão do
  Postgres; importa em Neon, num Postgres seu no Linux, ou em outro
  Supabase. As políticas de RLS vão junto no dump do schema (elas usam
  `auth.uid()`, que é específico do Supabase — num Postgres puro, esse
  trecho precisa ser adaptado, mas as tabelas e os dados não).
- **Usuários**: contas e hashes de senha vivem no Auth do Supabase;
  migrar login entre provedores é a parte chata em qualquer troca
  (geralmente pede que as pessoas redefinam a senha). Para o tamanho
  atual do projeto, isso é um inconveniente futuro aceitável, não um
  bloqueio.
- **Código**: como o acesso fica concentrado no módulo `db.js`
  (Etapa 4), trocar de provedor significa reescrever esse módulo, não o
  app inteiro. Essa é outra razão para isolar a camada de dados desde já.

---

## Fontes oficiais consultadas (27 de dezembro de 2026)

**Supabase**

- Preços e limites dos planos: <https://supabase.com/llms-full.txt>
  (resumo oficial dos planos; página de preços em supabase.com/pricing)
- Plano gratuito para projetos pessoais (500 MB, 2 projetos, pausa):
  <https://supabase.com/kb/faqs/platform/free-postgres-for-side-projects>
- Regiões disponíveis (inclui São Paulo `sa-east-1`):
  <https://supabase.com/docs/guides/platform/regions>
- Chaves publishable/secret (e aposentadoria de anon/service_role):
  <https://supabase.com/docs/guides/getting-started/api-keys>
- Row Level Security: <https://supabase.com/docs/guides/database/postgres/row-level-security>
- Como proteger os dados (RLS + chave publishable):
  <https://supabase.com/docs/guides/database/secure-data>
- Limites de e-mail do Auth (2/hora no remetente embutido):
  <https://supabase.com/docs/guides/auth/rate-limits> e
  <https://supabase.com/docs/guides/auth/auth-smtp>

**Firebase**

- Preços (Spark/Blaze, cotas do Firestore e do Auth):
  <https://firebase.google.com/pricing>
- Cotas gratuitas do Firestore:
  <https://firebase.google.com/docs/firestore/quotas>
- Planos Spark e Blaze:
  <https://firebase.google.com/docs/projects/billing/firebase-pricing-plans>

**Neon**

- Preços: <https://neon.com/pricing>
- Limites por plano (Free: 1 GB/projeto, 100 CU-hours, Auth 60k MAU):
  <https://neon.com/docs/introduction/plans>
- Regiões (inclui São Paulo `aws-sa-east-1` e disponibilidade por serviço):
  <https://neon.com/docs/introduction/regions>
