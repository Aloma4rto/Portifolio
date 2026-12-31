-- ============================================================
-- Coffee Hub — schema completo (Postgres / Supabase)
-- STATUS: base + Cantinho aplicados em 2026-12-29 no projeto Supabase
-- coffee-hub (regiao Sao Paulo, sa-east-1). Este arquivo reflete o
-- estado FINAL LOCAL 1.4.0, incluindo anti-spam com ledger,
-- campos imutáveis, foto/slug/payload validados e Storage sem
-- listagem pública da migration-2026-12-31-anti-spam.sql, que
-- AINDA NÃO foi aplicada no projeto existente.
-- Num projeto que já tem a base e o Cantinho, aplique só a migration
-- anti-spam. Para recriar do zero em outro projeto: rode este arquivo
-- uma vez no SQL Editor, depois o seed.sql.
-- Plano completo: docs/banco-de-dados-plano.md
-- ============================================================

-- ---------- Helpers puros de validação ----------
-- Funções sem acesso a tabelas. O EXECUTE público é mantido porque
-- constraints precisam avaliá-las durante inserts/updates do usuário;
-- elas não leem nem alteram dados.

create or replace function public.is_own_photo_path(path text, owner_id uuid)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select path is not null
     and owner_id is not null
     and path ~* (
       '^' || owner_id::text ||
       '/[a-z0-9][a-z0-9_-]*(\.[a-z0-9_-]+)*\.(jpg|jpeg|png|webp)$'
     );
$$;

create or replace function public.text_array_payload_ok(
  items text[],
  max_item_chars int,
  max_total_chars int
)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select items is not null
     and cardinality(items) between 1 and 30
     and coalesce((
       select bool_and(char_length(item) between 1 and max_item_chars)
       from pg_catalog.unnest(items) as item(item)
     ), false)
     and coalesce((
       select sum(char_length(item))
       from pg_catalog.unnest(items) as item(item)
     ), 0) <= max_total_chars;
$$;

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
  ingredients text[] not null
              constraint recipes_ingredients_payload
              check (public.text_array_payload_ok(ingredients, 160, 3000)),
  steps       text[] not null
              constraint recipes_steps_payload
              check (public.text_array_payload_ok(steps, 600, 8000)),
  image_path  text not null default '' check (char_length(image_path) <= 300),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  -- Receita oficial não tem autor; receita de usuário sempre tem.
  check ((is_official and author_id is null)
      or (not is_official and author_id is not null)),
  constraint recipes_user_slug_null
    check (is_official or slug is null),
  constraint recipes_user_image_path_own
    check (is_official or image_path = ''
           or public.is_own_photo_path(image_path, author_id))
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

create table public.cantinho_posts (
  id         uuid primary key default gen_random_uuid(),
  author_id  uuid not null references public.profiles (id) on delete cascade,
  caption    text not null default '' check (char_length(caption) <= 280),
  image_path text not null check (char_length(image_path) between 1 and 300),
  created_at timestamptz not null default now(),
  constraint cantinho_image_path_own
    check (public.is_own_photo_path(image_path, author_id))
);

-- Índices para as consultas mais comuns (por autor, por receita, por data)
create index recipes_author_idx        on public.recipes (author_id);
create index opinions_recipe_idx       on public.opinions (recipe_id);
create index opinions_author_idx       on public.opinions (author_id);
create index favorites_recipe_idx      on public.favorites (recipe_id);
create index journey_user_date_idx     on public.journey_entries (user_id, entry_date desc);
create index cantinho_created_idx      on public.cantinho_posts (created_at desc);
create index cantinho_author_idx       on public.cantinho_posts (author_id);
-- Índices do anti-spam: contar criações por usuário nas últimas 24h.
create index recipes_author_created_idx  on public.recipes (author_id, created_at desc);
create index cantinho_author_created_idx on public.cantinho_posts (author_id, created_at desc);
create index opinions_author_created_idx on public.opinions (author_id, created_at desc);
create index journey_user_created_idx    on public.journey_entries (user_id, created_at desc);
create index favorites_user_created_idx  on public.favorites (user_id, created_at desc);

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

-- Perfil automático: criado mais abaixo, depois do filtro de ofensas,
-- para sanear o nome sem derrubar o cadastro.

-- ---------- Row Level Security: ligar em TODAS as tabelas ----------

alter table public.profiles        enable row level security;
alter table public.recipes         enable row level security;
alter table public.opinions        enable row level security;
alter table public.favorites       enable row level security;
alter table public.journey_entries enable row level security;
alter table public.cantinho_posts  enable row level security;

-- Permissões mínimas: primeiro tira tudo, depois devolve só o necessário.
revoke all on public.profiles, public.recipes, public.opinions,
              public.favorites, public.journey_entries, public.cantinho_posts
  from anon, authenticated;

grant select on public.profiles, public.recipes, public.opinions,
                public.cantinho_posts to anon;
grant select, insert, update, delete
  on public.profiles, public.recipes, public.opinions,
     public.favorites, public.journey_entries
  to authenticated;
grant select, insert, delete on public.cantinho_posts to authenticated;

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

-- Cantinho do Café: feed público; publicar/apagar só o autor.
create policy "cantinho é público para leitura"
  on public.cantinho_posts for select to anon, authenticated using (true);
create policy "logado publica no cantinho em seu nome"
  on public.cantinho_posts for insert to authenticated
  with check (author_id = (select auth.uid()));
create policy "autor apaga o próprio post do cantinho"
  on public.cantinho_posts for delete to authenticated
  using (author_id = (select auth.uid()));

-- ---------- 3. Bucket de fotos (Storage) ----------
-- Bucket público: baixar por URL conhecida não precisa de SELECT
-- amplo; SELECT amplo só serviria para listar todos os objetos.
-- Fica SELECT da própria pasta (delete do dono precisa de
-- SELECT + DELETE), INSERT na própria pasta com caminho validado e
-- DELETE da própria pasta. Sem UPDATE: o app nunca substitui foto no
-- mesmo caminho. Teto de 3 MB para o objeto já reprocessado.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'fotos', 'fotos', true, 3145728,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "fotos são públicas para leitura" on storage.objects;
drop policy if exists "dono lê a própria pasta de fotos" on storage.objects;
create policy "dono lê a própria pasta de fotos"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'fotos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "logado envia foto na própria pasta" on storage.objects;
create policy "logado envia foto na própria pasta"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'fotos'
    and public.is_own_photo_path(name, (select auth.uid()))
  );

drop policy if exists "dono atualiza a própria foto" on storage.objects;

drop policy if exists "dono apaga a própria foto" on storage.objects;
create policy "dono apaga a própria foto"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'fotos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- ---------- 4. Filtro de palavras ofensivas no banco ----------
-- Mesma lista e mesma normalização do cliente (frontend/app.js):
-- minúsculas, sem acentos, letras trocadas (0=o, 4=a...) e
-- separadores (p.u.t.a, pu-ta) são desfeitos, mas a comparação é
-- por palavra inteira — "computador" e "disputa" passam.

create or replace function public.is_offensive_word(word text, bad text[])
returns boolean
language sql
immutable
as $$
  select word = any (bad)
      or (char_length(word) > 3 and right(word, 1) = 's'
          and left(word, -1) = any (bad))
      or regexp_replace(word, '(.)\1+', '\1', 'g') = any (bad);
$$;

create or replace function public.has_offensive_term(txt text)
returns boolean
language plpgsql
immutable
as $$
declare
  bad text[] := array[
    -- português
    'puta', 'puto', 'putaria', 'caralho', 'porra', 'merda', 'bosta',
    'foda', 'foder', 'fodido', 'fodida', 'cu', 'cuzao', 'buceta',
    'xoxota', 'xereca', 'piroca', 'viado', 'viadinho', 'bicha',
    'baitola', 'sapatao', 'traveco', 'arrombado', 'arrombada', 'corno',
    'corna', 'vadia', 'vagabunda', 'vagabundo', 'idiota', 'imbecil',
    'retardado', 'retardada', 'otario', 'otaria', 'babaca', 'escroto',
    'escrota', 'desgracado', 'desgracada', 'merdinha', 'bostinha',
    -- inglês (principais)
    'fuck', 'fucking', 'fucker', 'motherfucker', 'shit', 'shitty',
    'bitch', 'bastard', 'asshole', 'dick', 'pussy', 'cunt', 'whore',
    'slut', 'faggot', 'nigger', 'nigga', 'retard', 'dumbass', 'bullshit',
    'cock', 'piss'
  ];
  norm text;
  tokens text[];
  i int;
  j int;
  joined text;
begin
  if txt is null then
    return false;
  end if;
  norm := lower(txt);
  norm := translate(norm,
    'áàâãäéèêëíìîïóòôõöúùûüçñ',
    'aaaaaeeeeiiiiooooouuuucn');
  norm := translate(norm, '013457@$', 'oieastas');
  norm := regexp_replace(norm, '[^a-z]+', ' ', 'g');
  tokens := string_to_array(btrim(norm), ' ');
  if tokens is null or array_length(tokens, 1) is null then
    return false;
  end if;
  for i in 1 .. array_length(tokens, 1) loop
    if public.is_offensive_word(tokens[i], bad) then
      return true;
    end if;
    -- separadores dentro da palavra: p.u.t.a / pu-ta / mer da
    joined := tokens[i];
    for j in i + 1 .. least(i + 5, array_length(tokens, 1)) loop
      if char_length(tokens[j - 1]) > 2 and char_length(tokens[j]) > 2 then
        exit;
      end if;
      joined := joined || tokens[j];
      if char_length(joined) > 14 then
        exit;
      end if;
      if public.is_offensive_word(joined, bad) then
        return true;
      end if;
    end loop;
  end loop;
  return false;
end;
$$;

create or replace function public.reject_offensive_text()
returns trigger
language plpgsql
as $$
declare
  fields text[];
  f text;
begin
  if tg_table_name = 'profiles' then
    fields := array[new.display_name, new.bio];
  elsif tg_table_name = 'recipes' then
    fields := array[new.title, new.method, new.prep_time, new.description,
                    array_to_string(new.ingredients, ' '),
                    array_to_string(new.steps, ' ')];
  elsif tg_table_name = 'opinions' then
    fields := array[new.comment];
  elsif tg_table_name = 'journey_entries' then
    fields := array[new.title, new.description];
  elsif tg_table_name = 'cantinho_posts' then
    fields := array[new.caption];
  else
    fields := array[]::text[];
  end if;
  foreach f in array fields loop
    if public.has_offensive_term(f) then
      raise exception
        'Texto com palavra ofensiva não é permitido no Coffee Hub. Reescreva com outras palavras.'
        using errcode = 'check_violation';
    end if;
  end loop;
  return new;
end;
$$;

drop trigger if exists profiles_ofensivo_check on public.profiles;
create trigger profiles_ofensivo_check
  before insert or update on public.profiles
  for each row execute function public.reject_offensive_text();

drop trigger if exists recipes_ofensivo_check on public.recipes;
create trigger recipes_ofensivo_check
  before insert or update on public.recipes
  for each row execute function public.reject_offensive_text();

drop trigger if exists opinions_ofensivo_check on public.opinions;
create trigger opinions_ofensivo_check
  before insert or update on public.opinions
  for each row execute function public.reject_offensive_text();

drop trigger if exists journey_ofensivo_check on public.journey_entries;
create trigger journey_ofensivo_check
  before insert or update on public.journey_entries
  for each row execute function public.reject_offensive_text();

drop trigger if exists cantinho_ofensivo_check on public.cantinho_posts;
create trigger cantinho_ofensivo_check
  before insert or update on public.cantinho_posts
  for each row execute function public.reject_offensive_text();

-- ---------- 5. Segurança P0 / anti-spam (1.4.0, ainda não aplicado) ----------
-- Mesmo conteúdo da migration-2026-12-31-anti-spam.sql para um
-- projeto novo: perfil saneado, ledger privado, campos imutáveis,
-- limites por janela móvel e trava de upload/órfãos no Storage.

-- ---------- Perfil automático no cadastro ----------
-- Metadado de cadastro é entrada não confiável: nome é limpo,
-- truncado em 60 caracteres e, se for ofensivo, vira vazio em vez de
-- derrubar a criação da conta. Tipo inválido cai para barista.

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  metadata jsonb := case
    when pg_catalog.jsonb_typeof(new.raw_user_meta_data) = 'object'
      then new.raw_user_meta_data
    else '{}'::jsonb
  end;
  clean_name text;
begin
  clean_name := coalesce(metadata ->> 'display_name', '');
  clean_name := pg_catalog.regexp_replace(clean_name, '[[:cntrl:]]', ' ', 'g');
  clean_name := pg_catalog.regexp_replace(clean_name, '\s+', ' ', 'g');
  clean_name := pg_catalog.btrim(clean_name);
  clean_name := pg_catalog.left(clean_name, 60);
  if public.has_offensive_term(clean_name) then
    clean_name := '';
  end if;

  insert into public.profiles (id, display_name, profile_type)
  values (
    new.id,
    clean_name,
    case when metadata ->> 'profile_type' = 'consumidor'
         then 'consumidor' else 'barista' end
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

revoke all on function public.handle_new_user()
  from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- Ledger privado de criações ----------
-- Append-only para fins de anti-spam: apagar a receita/post/opinião/
-- marco/favorito/foto NÃO apaga o evento, então apagar e recriar não
-- reseta cota nem intervalo. Sem FK para profiles de propósito: o
-- evento continua existindo mesmo se o conteúdo (ou a conta) sumir,
-- até a retenção expirar. Não há leitura/escrita direta para anon ou
-- authenticated; só funções security definer abaixo gravam aqui.
-- Retenção: sem limpeza automática nesta etapa. A função privada de
-- poda no fim desta seção só aceita retenção de 30 dias ou mais e
-- deve ser chamada manualmente/agendada pelo administrador; a
-- sugestão operacional é manter 90 dias.

create table if not exists public.creation_events (
  id           bigint generated always as identity primary key,
  user_id      uuid not null,
  resource     text not null check (resource in (
                 'recipes', 'cantinho_posts', 'opinions',
                 'journey_entries', 'favorites', 'storage_upload',
                 'migration'
               )),
  action       text not null check (action in ('create', 'edit', 'backfill')),
  source_id    text,
  backfill_key text unique,
  created_at   timestamptz not null default now()
);

alter table public.creation_events enable row level security;
revoke all on public.creation_events from public, anon, authenticated;

create index if not exists creation_events_user_resource_created_idx
  on public.creation_events (user_id, resource, action, created_at desc);
create index if not exists creation_events_source_idx
  on public.creation_events (resource, action, source_id, created_at desc);
create index if not exists creation_events_created_idx
  on public.creation_events (created_at);

-- Backfill único das criações recentes já existentes, para a cota não
-- nascer zerada para quem acabou de publicar. O marcador + backfill_key
-- tornam a migration idempotente.
do $$
begin
  if exists (
    select 1 from public.creation_events
    where resource = 'migration' and action = 'backfill'
      and source_id = '2026-12-31-anti-spam'
  ) then
    return;
  end if;

  insert into public.creation_events
    (user_id, resource, action, source_id, backfill_key, created_at)
  select author_id, 'recipes', 'create', id::text,
         'recipes:' || id::text, created_at
  from public.recipes
  where author_id is not null
    and created_at > now() - interval '30 days'
  on conflict (backfill_key) do nothing;

  insert into public.creation_events
    (user_id, resource, action, source_id, backfill_key, created_at)
  select author_id, 'cantinho_posts', 'create', id::text,
         'cantinho_posts:' || id::text, created_at
  from public.cantinho_posts
  where created_at > now() - interval '30 days'
  on conflict (backfill_key) do nothing;

  insert into public.creation_events
    (user_id, resource, action, source_id, backfill_key, created_at)
  select author_id, 'opinions', 'create', id::text,
         'opinions:' || id::text, created_at
  from public.opinions
  where created_at > now() - interval '30 days'
  on conflict (backfill_key) do nothing;

  insert into public.creation_events
    (user_id, resource, action, source_id, backfill_key, created_at)
  select author_id, 'opinions', 'edit', id::text,
         'opinions-edit:' || id::text, updated_at
  from public.opinions
  where updated_at > created_at + interval '1 second'
    and updated_at > now() - interval '30 days'
  on conflict (backfill_key) do nothing;

  insert into public.creation_events
    (user_id, resource, action, source_id, backfill_key, created_at)
  select user_id, 'journey_entries', 'create', id::text,
         'journey_entries:' || id::text, created_at
  from public.journey_entries
  where created_at > now() - interval '30 days'
  on conflict (backfill_key) do nothing;

  insert into public.creation_events
    (user_id, resource, action, source_id, backfill_key, created_at)
  select user_id, 'favorites', 'create',
         user_id::text || ':' || recipe_id::text,
         'favorites:' || user_id::text || ':' || recipe_id::text,
         created_at
  from public.favorites
  where created_at > now() - interval '30 days'
  on conflict (backfill_key) do nothing;

  insert into public.creation_events
    (user_id, resource, action, source_id, backfill_key, created_at)
  select split_part(name, '/', 1)::uuid, 'storage_upload', 'create', name,
         'storage_upload:' || name, created_at
  from storage.objects
  where bucket_id = 'fotos'
    and created_at is not null
    and created_at > now() - interval '30 days'
    and split_part(name, '/', 1) ~*
      '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  on conflict (backfill_key) do nothing;

  insert into public.creation_events
    (user_id, resource, action, source_id, backfill_key)
  values (
    '00000000-0000-0000-0000-000000000000',
    'migration', 'backfill', '2026-12-31-anti-spam',
    'migration:2026-12-31-anti-spam'
  )
  on conflict (backfill_key) do nothing;
end;
$$;

create or replace function public.prune_creation_events(
  retention interval default interval '90 days'
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  removed bigint;
begin
  if retention < interval '30 days' then
    raise exception 'Retenção mínima do ledger é de 30 dias.'
      using errcode = '22023';
  end if;
  delete from public.creation_events
  where resource <> 'migration'
    and created_at < now() - retention;
  get diagnostics removed = row_count;
  return removed;
end;
$$;

revoke all on function public.prune_creation_events(interval)
  from public, anon, authenticated;

-- ---------- Campos imutáveis e timestamps do servidor ----------
-- Usuário via API não escolhe created_at/updated_at nem troca autor,
-- dono, receita ou slug depois. auth.uid() nulo = SQL Editor/serviço
-- administrativo confiável (seed oficial preservado); mesmo assim,
-- updated_at é forçado nas tabelas que têm essa coluna.

create or replace function public.guard_immutable_fields()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
begin
  if tg_op = 'INSERT' then
    if tg_table_name = 'profiles' then
      if actor is not null and new.id is distinct from actor then
        raise exception 'Perfil só pode ser criado para o próprio usuário.'
          using errcode = '42501';
      end if;
      new.created_at := now();
      new.updated_at := now();
    elsif tg_table_name = 'recipes' then
      if new.is_official then
        if actor is not null then
          raise exception 'Receita oficial não pode ser criada pelo aplicativo.'
            using errcode = '42501';
        end if;
        -- Seed/admin: preserva slug e timestamps informados/default.
      else
        if actor is not null and new.author_id is distinct from actor then
          raise exception 'Receita só pode ser publicada em seu próprio nome.'
            using errcode = '42501';
        end if;
        if new.slug is not null then
          raise exception 'Receita de usuário não pode ter slug.'
            using errcode = 'check_violation';
        end if;
        new.created_at := now();
        new.updated_at := now();
      end if;
    elsif tg_table_name = 'opinions' then
      if actor is not null and new.author_id is distinct from actor then
        raise exception 'Opinião só pode ser publicada em seu próprio nome.'
          using errcode = '42501';
      end if;
      new.created_at := now();
      new.updated_at := now();
    elsif tg_table_name = 'favorites' then
      if actor is not null and new.user_id is distinct from actor then
        raise exception 'Favorito só pode ser criado para o próprio usuário.'
          using errcode = '42501';
      end if;
      new.created_at := now();
    elsif tg_table_name = 'journey_entries' then
      if actor is not null and new.user_id is distinct from actor then
        raise exception 'Trajetória só pode ser criada para o próprio usuário.'
          using errcode = '42501';
      end if;
      new.created_at := now();
      new.updated_at := now();
    elsif tg_table_name = 'cantinho_posts' then
      if actor is not null and new.author_id is distinct from actor then
        raise exception 'Post do Cantinho só pode ser publicado em seu próprio nome.'
          using errcode = '42501';
      end if;
      new.created_at := now();
    end if;
    return new;
  end if;

  -- UPDATE
  if tg_table_name = 'profiles' then
    if actor is not null and new.id is distinct from old.id then
      raise exception 'Identidade do perfil não pode ser alterada.'
        using errcode = '42501';
    end if;
    new.created_at := old.created_at;
    new.updated_at := now();
  elsif tg_table_name = 'recipes' then
    if actor is not null and (
      new.id is distinct from old.id
      or new.author_id is distinct from old.author_id
      or new.slug is distinct from old.slug
      or new.is_official is distinct from old.is_official
    ) then
      raise exception 'Autor, slug e oficialidade da receita não podem ser alterados.'
        using errcode = '42501';
    end if;
    new.created_at := old.created_at;
    new.updated_at := now();
  elsif tg_table_name = 'opinions' then
    if actor is not null and (
      new.id is distinct from old.id
      or new.recipe_id is distinct from old.recipe_id
      or new.author_id is distinct from old.author_id
    ) then
      raise exception 'Opinião não pode mudar de receita ou autor.'
        using errcode = '42501';
    end if;
    new.created_at := old.created_at;
    new.updated_at := now();
  elsif tg_table_name = 'favorites' then
    if actor is not null and (
      new.user_id is distinct from old.user_id
      or new.recipe_id is distinct from old.recipe_id
    ) then
      raise exception 'Favorito não pode mudar de dono ou receita.'
        using errcode = '42501';
    end if;
    new.created_at := old.created_at;
  elsif tg_table_name = 'journey_entries' then
    if actor is not null and (
      new.id is distinct from old.id
      or new.user_id is distinct from old.user_id
    ) then
      raise exception 'Marco de trajetória não pode mudar de dono.'
        using errcode = '42501';
    end if;
    new.created_at := old.created_at;
    new.updated_at := now();
  elsif tg_table_name = 'cantinho_posts' then
    if actor is not null and (
      new.id is distinct from old.id
      or new.author_id is distinct from old.author_id
      or new.image_path is distinct from old.image_path
    ) then
      raise exception 'Post do Cantinho não pode mudar de autor ou foto.'
        using errcode = '42501';
    end if;
    new.created_at := old.created_at;
  end if;
  return new;
end;
$$;

revoke all on function public.guard_immutable_fields()
  from public, anon, authenticated;

drop trigger if exists aaa_guard_immutable_fields on public.profiles;
create trigger aaa_guard_immutable_fields
  before insert or update on public.profiles
  for each row execute function public.guard_immutable_fields();

drop trigger if exists aaa_guard_immutable_fields on public.recipes;
create trigger aaa_guard_immutable_fields
  before insert or update on public.recipes
  for each row execute function public.guard_immutable_fields();

drop trigger if exists aaa_guard_immutable_fields on public.opinions;
create trigger aaa_guard_immutable_fields
  before insert or update on public.opinions
  for each row execute function public.guard_immutable_fields();

drop trigger if exists aaa_guard_immutable_fields on public.favorites;
create trigger aaa_guard_immutable_fields
  before insert or update on public.favorites
  for each row execute function public.guard_immutable_fields();

drop trigger if exists aaa_guard_immutable_fields on public.journey_entries;
create trigger aaa_guard_immutable_fields
  before insert or update on public.journey_entries
  for each row execute function public.guard_immutable_fields();

drop trigger if exists aaa_guard_immutable_fields on public.cantinho_posts;
create trigger aaa_guard_immutable_fields
  before insert or update on public.cantinho_posts
  for each row execute function public.guard_immutable_fields();

-- ---------- Anti-spam baseado no ledger ----------
-- Limites por usuário em janela móvel de 24h:
--   recipes 5 (60s), cantinho_posts 10 (30s), opinions novas 20 (15s),
--   journey_entries 20 (15s), favorites 300 (sem intervalo),
--   storage_upload 30 (10s).
-- A contagem usa creation_events, não as linhas vivas: apagar e
-- recriar não libera cota. Advisory lock por usuário/recurso serializa
-- requisições simultâneas dentro da transação.

create or replace function public.enforce_creation_rate_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner_id uuid;
  daily_limit int;
  min_interval interval;
  recent_count bigint;
  latest_created timestamptz;
  wait_seconds int;
  limit_message text;
begin
  if tg_table_name = 'recipes' then
    if new.author_id is null or new.is_official then
      return new;
    end if;
    owner_id := new.author_id;
    daily_limit := 5;
    min_interval := interval '60 seconds';
    limit_message := 'Você atingiu o limite de 5 receitas publicadas em 24 horas. Tente de novo mais tarde.';
  elsif tg_table_name = 'cantinho_posts' then
    owner_id := new.author_id;
    daily_limit := 10;
    min_interval := interval '30 seconds';
    limit_message := 'Você atingiu o limite de 10 publicações no Cantinho em 24 horas. Tente de novo mais tarde.';
  elsif tg_table_name = 'opinions' then
    owner_id := new.author_id;
    daily_limit := 20;
    min_interval := interval '15 seconds';
    limit_message := 'Você atingiu o limite de 20 opiniões novas em 24 horas. Tente de novo mais tarde.';
  elsif tg_table_name = 'journey_entries' then
    owner_id := new.user_id;
    daily_limit := 20;
    min_interval := interval '15 seconds';
    limit_message := 'Você atingiu o limite de 20 marcos de trajetória em 24 horas. Tente de novo mais tarde.';
  elsif tg_table_name = 'favorites' then
    owner_id := new.user_id;
    daily_limit := 300;
    min_interval := interval '0 seconds';
    limit_message := 'Você atingiu o limite de favoritos em 24 horas. Tente de novo mais tarde.';
  else
    return new;
  end if;

  if owner_id is null then
    return new;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(
      'coffee-hub-rate:' || tg_table_name || ':' || owner_id::text));

  -- Upsert da própria opinião/favorito já existente é edição/repetição,
  -- não criação nova. O AFTER INSERT também não dispara no conflito,
  -- então nenhum evento novo é gravado nesses casos.
  if tg_table_name = 'opinions' and exists (
    select 1 from public.opinions
    where recipe_id = new.recipe_id and author_id = new.author_id
  ) then
    return new;
  end if;
  if tg_table_name = 'favorites' and exists (
    select 1 from public.favorites
    where user_id = new.user_id and recipe_id = new.recipe_id
  ) then
    return new;
  end if;

  select count(*), max(created_at)
    into recent_count, latest_created
  from public.creation_events
  where user_id = owner_id
    and resource = tg_table_name
    and action = 'create'
    and created_at > now() - interval '24 hours';

  if recent_count >= daily_limit then
    raise exception '%', limit_message using errcode = 'P0001';
  end if;

  if min_interval > interval '0 seconds'
     and latest_created is not null
     and latest_created > now() - min_interval then
    wait_seconds := greatest(1,
      ceil(extract(epoch from (latest_created + min_interval - now())))::int);
    raise exception 'Calma aí ☕ Aguarde % segundo(s) antes de publicar de novo.',
      wait_seconds using errcode = 'P0001';
  end if;

  return new;
end;
$$;

create or replace function public.record_creation_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner_id uuid;
  source text;
begin
  if tg_table_name = 'recipes' then
    if new.author_id is null or new.is_official then
      return new;
    end if;
    owner_id := new.author_id;
    source := new.id::text;
  elsif tg_table_name = 'cantinho_posts' then
    owner_id := new.author_id;
    source := new.id::text;
  elsif tg_table_name = 'opinions' then
    owner_id := new.author_id;
    source := new.id::text;
  elsif tg_table_name = 'journey_entries' then
    owner_id := new.user_id;
    source := new.id::text;
  elsif tg_table_name = 'favorites' then
    owner_id := new.user_id;
    source := new.user_id::text || ':' || new.recipe_id::text;
  else
    return new;
  end if;

  if owner_id is not null then
    insert into public.creation_events
      (user_id, resource, action, source_id, created_at)
    values (owner_id, tg_table_name, 'create', source,
            pg_catalog.clock_timestamp());
  end if;
  return new;
end;
$$;

-- Editar a própria opinião não consome cota de opinião nova. A
-- primeira edição daquela opinião é livre; edições seguintes esperam
-- 15s desde o último evento de edição no ledger (não de updated_at,
-- que o usuário não controla mais, mas também não é evidência).
create or replace function public.enforce_opinion_edit_rate_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  latest_edit timestamptz;
  wait_seconds int;
begin
  if new.rating = old.rating and new.comment = old.comment then
    return new;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('coffee-hub-rate:opinions-edit:' || old.id::text));

  select max(created_at) into latest_edit
  from public.creation_events
  where user_id = old.author_id
    and resource = 'opinions'
    and action = 'edit'
    and source_id = old.id::text;

  if latest_edit is not null
     and latest_edit > now() - interval '15 seconds' then
    wait_seconds := greatest(1,
      ceil(extract(epoch from (latest_edit + interval '15 seconds' - now())))::int);
    raise exception 'Calma aí ☕ Aguarde % segundo(s) antes de editar sua opinião de novo.',
      wait_seconds using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create or replace function public.record_opinion_edit_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.rating is distinct from old.rating
     or new.comment is distinct from old.comment then
    insert into public.creation_events
      (user_id, resource, action, source_id, created_at)
    values (old.author_id, 'opinions', 'edit', old.id::text,
            pg_catalog.clock_timestamp());
  end if;
  return new;
end;
$$;

-- ---------- Uploads de foto / órfãos no Storage ----------
-- A documentação do Supabase prevê trigger em storage.objects que
-- levanta erro para bloquear escrita. Aqui ele limita, por usuário:
-- 30 uploads/24h, 10s entre uploads, no máximo 30 objetos ainda não
-- referenciados por receita/Cantinho e 300 MB vivos na própria pasta.
-- Isso mitiga órfão sem Edge Function, mas não elimina abuso com
-- muitas contas nem substitui limpeza periódica de órfãos antigos.
-- metadata->>'size' pode vir ausente em alguns caminhos internos;
-- nesse caso o bucket (3 MB) continua sendo o teto por objeto e a
-- soma total é aproximada.

create or replace function public.enforce_storage_upload_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  recent_count bigint;
  latest_created timestamptz;
  wait_seconds int;
  unreferenced_count bigint;
  live_bytes bigint;
  new_bytes bigint := 0;
begin
  if new.bucket_id <> 'fotos' or actor is null then
    return new;
  end if;

  if not public.is_own_photo_path(new.name, actor) then
    raise exception 'Foto só pode ser enviada para a própria pasta, com nome simples e extensão JPG, PNG ou WebP.'
      using errcode = '42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('coffee-hub-rate:storage_upload:' || actor::text));

  select count(*), max(created_at)
    into recent_count, latest_created
  from public.creation_events
  where user_id = actor
    and resource = 'storage_upload'
    and action = 'create'
    and created_at > now() - interval '24 hours';

  if recent_count >= 30 then
    raise exception 'Você atingiu o limite de 30 envios de foto em 24 horas. Tente de novo mais tarde.'
      using errcode = 'P0001';
  end if;

  if latest_created is not null
     and latest_created > now() - interval '10 seconds' then
    wait_seconds := greatest(1,
      ceil(extract(epoch from (latest_created + interval '10 seconds' - now())))::int);
    raise exception 'Calma aí ☕ Aguarde % segundo(s) antes de enviar outra foto.',
      wait_seconds using errcode = 'P0001';
  end if;

  select count(*),
         coalesce(sum(case
           when metadata ->> 'size' ~ '^[0-9]+$'
             then (metadata ->> 'size')::bigint
           else 0
         end), 0)
    into unreferenced_count, live_bytes
  from storage.objects as obj
  where obj.bucket_id = 'fotos'
    and obj.name like actor::text || '/%'
    and not exists (
      select 1 from public.recipes as r where r.image_path = obj.name
    )
    and not exists (
      select 1 from public.cantinho_posts as c where c.image_path = obj.name
    );

  -- live_bytes acima é só dos não referenciados; soma o total vivo à parte.
  select coalesce(sum(case
           when metadata ->> 'size' ~ '^[0-9]+$'
             then (metadata ->> 'size')::bigint
           else 0
         end), 0)
    into live_bytes
  from storage.objects
  where bucket_id = 'fotos'
    and name like actor::text || '/%';

  if unreferenced_count >= 30 then
    raise exception 'Há fotos enviadas ainda não usadas na sua conta. Publique ou apague algumas antes de enviar outra.'
      using errcode = 'P0001';
  end if;

  if new.metadata ->> 'size' ~ '^[0-9]+$' then
    new_bytes := (new.metadata ->> 'size')::bigint;
  end if;
  if live_bytes + new_bytes > 314572800 then
    raise exception 'Você atingiu o limite de espaço de fotos da conta. Apague fotos antigas antes de enviar outra.'
      using errcode = 'P0001';
  end if;

  return new;
end;
$$;

create or replace function public.record_storage_upload_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner_text text := split_part(new.name, '/', 1);
begin
  if new.bucket_id = 'fotos'
     and owner_text ~*
       '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    insert into public.creation_events
      (user_id, resource, action, source_id, created_at)
    values (owner_text::uuid, 'storage_upload', 'create', new.name,
            pg_catalog.clock_timestamp());
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_creation_rate_limit()
  from public, anon, authenticated;
revoke all on function public.record_creation_event()
  from public, anon, authenticated;
revoke all on function public.enforce_opinion_edit_rate_limit()
  from public, anon, authenticated;
revoke all on function public.record_opinion_edit_event()
  from public, anon, authenticated;
revoke all on function public.enforce_storage_upload_limit()
  from public, anon, authenticated;
revoke all on function public.record_storage_upload_event()
  from public, anon, authenticated;

drop trigger if exists recipes_anti_spam_insert on public.recipes;
create trigger recipes_anti_spam_insert
  before insert on public.recipes
  for each row execute function public.enforce_creation_rate_limit();
drop trigger if exists recipes_record_creation_event on public.recipes;
create trigger recipes_record_creation_event
  after insert on public.recipes
  for each row execute function public.record_creation_event();

drop trigger if exists cantinho_anti_spam_insert on public.cantinho_posts;
create trigger cantinho_anti_spam_insert
  before insert on public.cantinho_posts
  for each row execute function public.enforce_creation_rate_limit();
drop trigger if exists cantinho_record_creation_event on public.cantinho_posts;
create trigger cantinho_record_creation_event
  after insert on public.cantinho_posts
  for each row execute function public.record_creation_event();

drop trigger if exists opinions_anti_spam_insert on public.opinions;
create trigger opinions_anti_spam_insert
  before insert on public.opinions
  for each row execute function public.enforce_creation_rate_limit();
drop trigger if exists opinions_record_creation_event on public.opinions;
create trigger opinions_record_creation_event
  after insert on public.opinions
  for each row execute function public.record_creation_event();
drop trigger if exists opinions_anti_spam_update on public.opinions;
create trigger opinions_anti_spam_update
  before update on public.opinions
  for each row execute function public.enforce_opinion_edit_rate_limit();
drop trigger if exists opinions_record_edit_event on public.opinions;
create trigger opinions_record_edit_event
  after update on public.opinions
  for each row execute function public.record_opinion_edit_event();

drop trigger if exists journey_anti_spam_insert on public.journey_entries;
create trigger journey_anti_spam_insert
  before insert on public.journey_entries
  for each row execute function public.enforce_creation_rate_limit();
drop trigger if exists journey_record_creation_event on public.journey_entries;
create trigger journey_record_creation_event
  after insert on public.journey_entries
  for each row execute function public.record_creation_event();

drop trigger if exists favorites_anti_spam_insert on public.favorites;
create trigger favorites_anti_spam_insert
  before insert on public.favorites
  for each row execute function public.enforce_creation_rate_limit();
drop trigger if exists favorites_record_creation_event on public.favorites;
create trigger favorites_record_creation_event
  after insert on public.favorites
  for each row execute function public.record_creation_event();

drop trigger if exists fotos_anti_spam_insert on storage.objects;
create trigger fotos_anti_spam_insert
  before insert on storage.objects
  for each row execute function public.enforce_storage_upload_limit();
drop trigger if exists fotos_record_upload_event on storage.objects;
create trigger fotos_record_upload_event
  after insert on storage.objects
  for each row execute function public.record_storage_upload_event();
