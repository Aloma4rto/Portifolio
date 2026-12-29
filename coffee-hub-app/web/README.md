# Coffee Hub — Web

A versão web **é o próprio `frontend/` servido como site** — não há uma
cópia separada dos arquivos. O mesmo HTML/CSS/JS roda no navegador, no
aplicativo Linux (Electron).

## Rodar localmente

Na raiz do projeto:

```bash
npm install
npm run web        # http://localhost:5173
```

Ou simplesmente abra `frontend/index.html` no navegador.

## Publicar

Qualquer hospedagem de site estático serve (GitHub Pages, Netlify,
Vercel...): aponte a pasta publicada para `frontend/`. Não há etapa de
build.

> Hoje os dados ficam salvos no navegador/aparelho (`localStorage`).
> A sincronização entre aparelhos chega com o banco online — ver
> `../backend/` e `../database/`.
