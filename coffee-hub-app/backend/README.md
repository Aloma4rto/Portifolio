# Coffee Hub — Backend (integração futura)

**Hoje não existe servidor próprio** — e isso é de propósito. O app salva
os dados localmente no aparelho (`localStorage`), através da camada de
dados isolada no objeto `store`, em `frontend/app.js`.

## O caminho planejado: Supabase (backend como serviço)

Em vez de manter um servidor, a próxima etapa usa o **Supabase**
(Postgres + login + regras de segurança no banco), gratuito e sem
infraestrutura para cuidar:

- **Banco e regras:** `../database/` (schema + Row Level Security).
- **Plano completo** (comparação de opções, limites do gratuito,
  segurança e roteiro em etapas): `../docs/banco-de-dados-plano.md`.
- **Configuração:** `../frontend/config.example.js` e `../.env.example`
  mostram o formato — só placeholders. Nenhuma chave real existe ainda,
  e a chave secreta (`service_role`) nunca entra no app nem no GitHub;
  quem protege os dados são as regras (RLS) dentro do banco.

## Onde a integração entra no código

1. Criar `frontend/db.js` falando com o Supabase, com funções como
   `listRecipes()`, `publishRecipe()`, `listOpinions()`,
   `toggleFavorite()`, `listJourney()` etc.
2. As telas (em `frontend/app.js`) passam a chamar o `db.js` em vez de
   `store.set(...)`; o objeto `state` vira o cache do que veio do banco.
3. O `store` continua guardando o tema claro/escuro e um cache local.

A interface não precisa ser reescrita — foi para isso que a camada de
dados ficou isolada desde o começo.
