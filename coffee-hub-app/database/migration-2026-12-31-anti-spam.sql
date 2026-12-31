-- ============================================================
-- Coffee Hub — migration 2026-12-31: anti-spam e segurança P0
--
-- STATUS: PREPARADA LOCALMENTE, AINDA NÃO APLICADA no Supabase.
-- Aplicar somente com aprovação do nozami/Juiz, junto da publicação
-- do frontend 1.4.0. É idempotente: rodar de novo não duplica
-- triggers, índices, constraints nem o backfill do ledger.
--
-- O que esta migration faz:
--   1. Slug só oficial; foto de usuário só na própria pasta, sem URL
--      externa/..; payload de ingredientes/passos limitado.
--   2. Ledger privado append-only de criações: apagar/recriar não
--      reseta cota nem intervalo (janela móvel de 24h).
--   3. Timestamps e autoria/dono/receita imutáveis via API; seed
--      oficial preservado.
--   4. Nome de perfil saneado no cadastro sem derrubar a conta.
--   5. Limites: receitas 5/dia (60s), Cantinho 10/dia (30s),
--      opiniões novas 20/dia (15s; editar não consome cota nova),
--      trajetória 20/dia (15s), favoritos 300/dia, uploads 30/dia
--      (10s, máx. 30 órfãos e 300 MB vivos por usuário).
--   6. Bucket fotos: 3 MB, JPG/PNG/WebP (sem GIF), sem listagem
--      pública e sem UPDATE de objeto.
--
-- Cloudflare/Turnstile e Brevo/confirmação de e-mail NÃO fazem parte
-- desta migration e continuam pausados.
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

-- ---------- Slug, foto e payload de receita/Cantinho ----------
-- Receita de usuário não pode ter slug (slug é só da receita oficial)
-- nem apontar para URL externa ou foto de outra pessoa. Ingredientes:
-- até 30 itens, 160 caracteres por item e 3.000 no total. Passos:
-- até 30 itens, 600 por item e 8.000 no total.
-- Se já existirem linhas inválidas, a criação da constraint falha de
-- propósito: corrija/remova essas linhas antes de aplicar, em vez de
-- deixar conteúdo inseguro passar silenciosamente.

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conname = 'recipes_user_slug_null'
      and conrelid = 'public.recipes'::regclass
  ) then
    alter table public.recipes
      add constraint recipes_user_slug_null
      check (is_official or slug is null);
  end if;

  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conname = 'recipes_user_image_path_own'
      and conrelid = 'public.recipes'::regclass
  ) then
    alter table public.recipes
      add constraint recipes_user_image_path_own
      check (
        is_official
        or image_path = ''
        or public.is_own_photo_path(image_path, author_id)
      );
  end if;

  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conname = 'recipes_ingredients_payload'
      and conrelid = 'public.recipes'::regclass
  ) then
    alter table public.recipes
      add constraint recipes_ingredients_payload
      check (public.text_array_payload_ok(ingredients, 160, 3000));
  end if;

  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conname = 'recipes_steps_payload'
      and conrelid = 'public.recipes'::regclass
  ) then
    alter table public.recipes
      add constraint recipes_steps_payload
      check (public.text_array_payload_ok(steps, 600, 8000));
  end if;

  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conname = 'cantinho_image_path_own'
      and conrelid = 'public.cantinho_posts'::regclass
  ) then
    alter table public.cantinho_posts
      add constraint cantinho_image_path_own
      check (public.is_own_photo_path(image_path, author_id));
  end if;
end;
$$;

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

-- ---------- Bucket de fotos: 3 MB, sem GIF, sem listagem pública ----------
-- Bucket público dispensa SELECT amplo para baixar por URL conhecida:
-- getPublicUrl só monta a URL e o download público não passa pela
-- policy. SELECT amplo permitiria listar todos os objetos, então ele
-- sai. Fica SELECT só da própria pasta porque delete/remove do dono
-- precisa de SELECT + DELETE. UPDATE sai: o app nunca substitui foto
-- no mesmo caminho (upload sempre com nome novo e upsert=false).
-- 3 MB é o teto do objeto já reprocessado no navegador (até 1600px,
-- com tentativas menores); o arquivo original escolhido pode ter até
-- 5 MB no cliente, mas o que sobe precisa caber em 3 MB.

update storage.buckets
set public = true,
    file_size_limit = 3145728,
    allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']
where id = 'fotos';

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
