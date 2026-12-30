-- ============================================================
-- Coffee Hub — migration 2026-12-29: Cantinho do Café + fotos
-- + filtro de palavras ofensivas no banco
--
-- STATUS: NÃO APLICADA ainda. Para aplicar (com aprovação do
-- nozami): Supabase > SQL Editor > colar este arquivo inteiro
-- e rodar uma vez. É idempotente no que dá: rodar de novo não
-- quebra (if not exists / drop policy if exists / on conflict).
--
-- O que ela faz:
--   1. recipes.image_path — caminho da foto opcional da receita.
--   2. Tabela cantinho_posts (foto + legenda) com RLS:
--      leitura pública; publicar/apagar só o autor.
--   3. Bucket público de Storage "fotos" (máx. 5 MB, só imagens)
--      para receitas e Cantinho: leitura pública; enviar/apagar
--      só na própria pasta (<uid>/...).
--   4. Filtro de palavras ofensivas NO BANCO: função
--      has_offensive_term + triggers que rejeitam insert/update
--      com termo ofensivo em profiles, recipes, opinions,
--      journey_entries e cantinho_posts. Mesma lista do cliente
--      (frontend/app.js), para não dar para burlar pelo cliente.
-- ============================================================

-- ---------- 1. Foto opcional na receita ----------

alter table public.recipes
  add column if not exists image_path text not null default ''
  check (char_length(image_path) <= 300);

-- ---------- 2. Cantinho do Café ----------

create table if not exists public.cantinho_posts (
  id         uuid primary key default gen_random_uuid(),
  author_id  uuid not null references public.profiles (id) on delete cascade,
  caption    text not null default '' check (char_length(caption) <= 280),
  image_path text not null check (char_length(image_path) between 1 and 300),
  created_at timestamptz not null default now()
);

create index if not exists cantinho_created_idx
  on public.cantinho_posts (created_at desc);
create index if not exists cantinho_author_idx
  on public.cantinho_posts (author_id);

alter table public.cantinho_posts enable row level security;

revoke all on public.cantinho_posts from anon, authenticated;
grant select on public.cantinho_posts to anon;
grant select, insert, delete on public.cantinho_posts to authenticated;

drop policy if exists "cantinho é público para leitura" on public.cantinho_posts;
create policy "cantinho é público para leitura"
  on public.cantinho_posts for select to anon, authenticated using (true);

drop policy if exists "logado publica no cantinho em seu nome" on public.cantinho_posts;
create policy "logado publica no cantinho em seu nome"
  on public.cantinho_posts for insert to authenticated
  with check (author_id = (select auth.uid()));

drop policy if exists "autor apaga o próprio post do cantinho" on public.cantinho_posts;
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
