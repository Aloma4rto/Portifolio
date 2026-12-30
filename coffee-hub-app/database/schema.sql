-- ============================================================
-- Coffee Hub — schema completo (Postgres / Supabase)
-- STATUS: base aplicada em 2026-12-29 no projeto Supabase coffee-hub
-- (regiao Sao Paulo, sa-east-1). Este arquivo reflete o estado FINAL
-- (inclui Cantinho do Café, bucket de fotos e filtro de palavras
-- ofensivas). Num projeto que já tem a base, aplique só a
-- migration-2026-12-29-cantinho.sql. Para recriar do zero em outro
-- projeto: rode este arquivo uma vez no SQL Editor, depois o seed.sql.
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
  image_path  text not null default '' check (char_length(image_path) <= 300),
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

create table public.cantinho_posts (
  id         uuid primary key default gen_random_uuid(),
  author_id  uuid not null references public.profiles (id) on delete cascade,
  caption    text not null default '' check (char_length(caption) <= 280),
  image_path text not null check (char_length(image_path) between 1 and 300),
  created_at timestamptz not null default now()
);

-- Índices para as consultas mais comuns (por autor, por receita, por data)
create index recipes_author_idx        on public.recipes (author_id);
create index opinions_recipe_idx       on public.opinions (recipe_id);
create index opinions_author_idx       on public.opinions (author_id);
create index favorites_recipe_idx      on public.favorites (recipe_id);
create index journey_user_date_idx     on public.journey_entries (user_id, entry_date desc);
create index cantinho_created_idx      on public.cantinho_posts (created_at desc);
create index cantinho_author_idx       on public.cantinho_posts (author_id);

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

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'fotos', 'fotos', true, 5242880,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Leitura pública das fotos (o bucket já é público; a política
-- deixa a intenção explícita e cobre listagem via API).
drop policy if exists "fotos são públicas para leitura" on storage.objects;
create policy "fotos são públicas para leitura"
  on storage.objects for select to anon, authenticated
  using (bucket_id = 'fotos');

-- Enviar só logado e só dentro da própria pasta: <uid>/arquivo.
drop policy if exists "logado envia foto na própria pasta" on storage.objects;
create policy "logado envia foto na própria pasta"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'fotos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "dono atualiza a própria foto" on storage.objects;
create policy "dono atualiza a própria foto"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'fotos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'fotos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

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
