# Coffee Hub — aplicativo desktop Linux + web

Hub digital para **baristas e amantes de café**: receitas clássicas com
proporções e passo a passo, publicação de receita própria, opiniões com
nota de 1 a 5, favoritos, trajetória em linha do tempo e perfil de
barista ou consumidor (mesmas permissões para os dois).

Ao abrir, uma animação simples mostra a xícara enchendo de café e a
folha de latte art se desenhando (toque/clique para pular). A estética é **clássica, de cafeteria antiga (anos 50–80)**: o **tema
escuro preto/marrom é o padrão** — o claro continua disponível no botão
de tema e a escolha fica salva — com animações leves de fluidez entre
telas e cartões.

> Foco atual: **versão Linux (Mint/Cinnamon)**. A versão mobile fica
> para depois; o frontend já é responsivo para quando ela voltar.

## Estrutura do projeto

```
coffee-hub-app/
├── frontend/        # a interface (HTML/CSS/JS puro) — é o que você edita
│   ├── index.html   # telas + animação de entrada
│   ├── styles.css   # tema escuro padrão, tema claro, animações
│   ├── app.js       # telas + camada de dados isolada (objeto `store`)
│   ├── config.example.js  # formato da config do banco (sem chaves)
│   └── assets/      # ícone
├── web/             # como rodar/publicar a versão web (serve o frontend)
├── desktop-linux/   # aplicativo Linux Mint/Cinnamon (Electron)
│   └── electron/main.cjs  # a janela do app
├── backend/         # integração futura: hoje não há servidor próprio;
│                    # o caminho é Supabase (ver README da pasta)
├── database/        # schema.sql + seed.sql prontos para a próxima etapa
├── docs/            # plano do banco de dados e documentação
├── resources/       # ícones do aplicativo (PNG)
├── .github/workflows/  # gerar .deb/AppImage na nuvem (GitHub Actions)
├── .env.example     # variáveis de exemplo (só placeholders)
└── package.json     # scripts e configuração do empacotamento Linux
```

## Como rodar

Pré-requisito: [Node.js](https://nodejs.org) 20 ou mais novo.

```bash
npm install
npm start        # janela do aplicativo (Linux)
npm run web      # ou no navegador: http://localhost:5173
```

## Instalar no Linux Mint / Cinnamon

Gere os pacotes com `npm run dist:linux` (saem em `dist/`) ou baixe os
prontos. Depois:

- **`.deb` (recomendado):** dois cliques → **Instalar pacote** →
  procure **Coffee Hub** no menu do Cinnamon. Pelo terminal:
  `sudo apt install ./coffee-hub_1.1.0_amd64.deb`
- **AppImage (portátil):** permita executar como programa
  (Propriedades → Permissões) e dê dois cliques.

Pelo GitHub Actions, sem gerar localmente: aba **Actions** do
repositório → baixe o artefato `coffee-hub-linux`.

## Estado atual e próximos passos

- **Dados locais**: receitas publicadas, opiniões, favoritos,
  trajetória e perfil ficam no próprio computador (`localStorage`),
  um perfil por aparelho, sem login.
- **Próxima etapa — banco de dados online, gratuito e seguro**
  (Supabase): o desenho já está pronto em `database/` e o plano
  completo em `docs/banco-de-dados-plano.md`. A camada de dados está
  isolada no objeto `store` (`frontend/app.js`) justamente para essa
  troca não exigir reescrever a interface. Nenhuma chave existe ainda;
  segredos nunca vão para o GitHub (ver `.gitignore` e `.env.example`).
- Depois: login com vários usuários, sincronização e a versão mobile.
