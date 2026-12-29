-- ============================================================
-- Coffee Hub — schema inicial (Postgres / Supabase)
-- STATUS: aplicado em 2026-12-29 no projeto Supabase coffee-hub
-- (regiao Sao Paulo, sa-east-1). Para recriar do zero em outro
-- projeto: rode uma vez no SQL Editor do Supabase, depois o seed.sql.
-- Plano completo: docs/banco-de-dados-plano.md
-- ============================================================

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
