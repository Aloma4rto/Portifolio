# Coffee Hub — Frontend

A interface do Coffee Hub em **HTML, CSS e JavaScript puro** (sem
framework): é o mesmo código na versão web e no aplicativo Linux.

- `index.html` — telas (Receitas, detalhe, Publicar, Trajetória,
  Perfil) e a animação de entrada da xícara com latte art.
- `styles.css` — estética clássica de cafeteria antiga (anos 50–80),
  **tema escuro preto/marrom por padrão** (o claro fica
  no botão de tema) e as animações de fluidez. Para mudar cores, mexa
  nas variáveis no topo do arquivo; as animações ficam nos blocos
  marcados como "Fluidez"/"cascata".
- `app.js` — receitas, opiniões, favoritos, trajetória, perfil e a
  **camada de dados isolada** (objeto `store`, hoje `localStorage`).
  É ali que o banco online vai plugar depois, sem reescrever as telas
  — o cabeçalho do arquivo explica o caminho.
- `config.example.js` — formato da configuração do banco (só
  placeholders, nenhuma chave real).
- `assets/` — ícone.

Rodar: na raiz do projeto, `npm run web` (ou abra `index.html`).
