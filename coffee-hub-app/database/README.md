# Coffee Hub — Banco de dados

Banco online no **Supabase** (Postgres + Auth + Storage), projeto
`coffee-hub`, região South America (São Paulo) `sa-east-1`, plano
gratuito. Base, Cantinho do Café, bucket de fotos e filtro de
palavras ofensivas já aplicados em 2026-12-29.

## Arquivos

- **`schema.sql`** — estado final local 1.4.0: tabelas (`profiles`,
  `recipes`, `opinions`, `favorites`, `journey_entries`,
  `cantinho_posts`), índices, perfil automático no cadastro, Row
  Level Security (leitura pública do que é público, escrita só do
  dono, favoritos e trajetória privados, uma opinião por pessoa por
  receita), bucket público `fotos` (JPG/PNG/WebP até 3 MB já
  reprocessados, sem listagem pública, escrita só na própria pasta),
  filtro de palavras ofensivas, ledger privado anti-spam, campos
  imutáveis e validação de slug/foto/payload. Para recriar do zero:
  rode este arquivo e depois o seed.
- **`seed.sql`** — as 7 receitas clássicas oficiais (pode rodar de
  novo sem duplicar; receitas oficiais não contam no anti-spam).
- **`migration-2026-12-29-cantinho.sql`** — já aplicada: Cantinho,
  bucket de fotos, foto na receita e filtro de ofensas.
- **`migration-2026-12-31-anti-spam.sql`** — **preparada localmente,
  ainda NÃO aplicada**, idempotente: ledger privado append-only
  (apagar/recriar não reseta cota), limites em janela móvel de 24h
  (receitas 5/dia e 60s; Cantinho 10/dia e 30s; opiniões novas
  20/dia e 15s, sem contar edição; trajetória 20/dia e 15s;
  favoritos 300/dia; uploads 30/dia e 10s, máx. 30 fotos órfãs e
  300 MB vivos por usuário), timestamps/autoria imutáveis via API,
  slug só oficial, foto só na própria pasta, payload limitado, nome
  de perfil saneado e bucket `fotos` com 3 MB, sem GIF, sem listagem
  pública e sem UPDATE de objeto.

## Pendências

Aplicar a migration somente com aprovação do Juiz/nozami, junto da
publicação do frontend 1.4.0, depois de conferir se não há linhas
inválidas de slug/foto/payload e testar o trigger de Storage.
Cloudflare e Brevo estão pausados: confirmação de e-mail continua
desligada, recuperação por e-mail não é oferecida e Turnstile
aguarda site key pública (a secret fica só no Supabase).
