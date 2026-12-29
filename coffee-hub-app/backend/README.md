# Coffee Hub — Backend (Supabase)

**Não existe servidor próprio** — e isso é de propósito. O backend é o
**Supabase** (Postgres + login + regras de segurança no banco), no plano
gratuito, região South America (São Paulo) `sa-east-1`.

- **Banco e regras:** `../database/` — `schema.sql` (tabelas + Row Level
  Security) e `seed.sql` (7 receitas clássicas), já aplicados no projeto
  `coffee-hub` em 2026-12-29.
- **Quem acessa:** o frontend (`../frontend/app.js`) usa a biblioteca
  oficial `@supabase/supabase-js` com a URL do projeto e a chave
  *publishable* de `../frontend/config.js`. Essa chave é pública por
  desenho: quem protege os dados são o login e as políticas RLS —
  leitura pública do que é público, escrita só do dono, favoritos e
  trajetória privados.
- **Segredos:** a chave secreta (`service_role`) e a senha do banco
  nunca entram no app nem no GitHub.
- **Plano completo** (comparação de opções, limites do gratuito e
  segurança): `../docs/banco-de-dados-plano.md`.
