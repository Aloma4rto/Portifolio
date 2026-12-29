# Coffee Hub — Web

A versão web **é o próprio `frontend/` servido como site** — não há
uma cópia separada dos arquivos. O mesmo HTML/CSS/JS roda no
navegador e no aplicativo Linux (Electron).

Os dados vivem no **Supabase** (projeto `coffee-hub`, região São
Paulo `sa-east-1`): login por e-mail/senha, receitas e opiniões
públicas para leitura, favoritos e trajetória privados, e escrita
só do dono — tudo garantido por Row Level Security no banco
(ver `../database/`).

A chave em `frontend/config.js` é a **publishable**, pública por
desenho: ela pode ir para o GitHub e para o site publicado, porque
quem protege os dados são o login e as regras RLS. Chave
secret/service_role e senha do banco **nunca** entram no código.

## Rodar localmente

Na raiz do projeto:

```bash
npm install
npm run web        # http://localhost:5173
```

Ou sirva a pasta `frontend/` com qualquer servidor estático:

```bash
cd frontend
python3 -m http.server 5173
```

## Publicar

Qualquer hospedagem de site estático serve, sem etapa de build:
aponte a pasta publicada para `frontend/`. O caminho planejado é o
**GitHub Pages** a partir do repositório do projeto, publicando só a
pasta `frontend/` (workflow ainda a criar/aprovar). Depois de
publicar, confira no painel do Supabase (Authentication → URL
Configuration) se a URL do site está permitida para os links de
confirmação de e-mail, e decida se a confirmação de e-mail fica
ligada ou desligada para o público.
