# Coffee Hub — site web + aplicativo desktop Linux

Hub digital para **baristas e amantes de café**: receitas clássicas com
proporções e passo a passo e foto de cada uma, publicação de receita
própria (com foto opcional), opiniões com nota de 1 a 5, favoritos,
trajetória em linha do tempo, o **Cantinho do Café** (feed de fotos da
experiência diária com café) e perfil de barista ou consumidor
(mesmas permissões para os dois).

Ao abrir, uma animação simples mostra a xícara enchendo de café e a
folha de latte art se desenhando (toque/clique para pular). A estética é **clássica, de cafeteria antiga (anos 50–80)**: o **tema
escuro preto/marrom é o padrão** — o claro continua disponível no botão
de tema e a escolha fica salva — com animações leves de fluidez entre
telas e cartões.

> Foco atual: **site web funcional para todos**, com login e banco
> online (Supabase). O aplicativo Linux (Mint/Cinnamon) compartilha o
> mesmo frontend; a versão mobile fica para depois.

## Estrutura do projeto

```
coffee-hub-app/
├── frontend/        # a interface (HTML/CSS/JS puro) — é o que você edita
│   ├── index.html   # telas + animação de entrada
│   ├── styles.css   # tema escuro padrão, tema claro, animações
│   ├── app.js       # telas + acesso ao Supabase (login e dados)
│   ├── apis.js      # Pwned Passwords, IBGE, BrasilAPI e Open-Meteo
│   ├── config.js    # URL + chave publishable (pública) do Supabase
│   ├── config.example.js  # formato da config, com placeholders
│   └── assets/      # ícone + fotos das receitas clássicas (recipes/, fontes em FONTES.md)
├── web/             # como rodar/publicar a versão web (serve o frontend)
├── desktop-linux/   # aplicativo Linux Mint/Cinnamon (Electron)
│   └── electron/main.cjs  # a janela do app
├── backend/         # Supabase como backend (sem servidor próprio)
├── database/        # schema.sql (estado final) + seed.sql + migrations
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
  `sudo apt install ./coffee-hub_1.5.0_amd64.deb`
- **AppImage (portátil):** permita executar como programa
  (Propriedades → Permissões) e dê dois cliques.

Pelo GitHub Actions, sem gerar localmente: aba **Actions** do
repositório → baixe o artefato `coffee-hub-linux`.

## Estado atual e próximos passos

- **Banco online no ar**: projeto Supabase `coffee-hub` na região
  South America (São Paulo), com tabelas, Row Level Security e as 7
  receitas clássicas aplicadas (`database/schema.sql` e `seed.sql`).
- **Login e dados compartilhados**: cadastro/login, publicar receita,
  opiniões (uma por pessoa por receita), favoritos e trajetória
  privados e perfil — tudo no banco, igual no site e no app Linux.
  Visitante sem login lê receitas e opiniões; escrever pede login.
  Só o tema claro/escuro continua salvo no aparelho.
- **Segurança**: no código vai apenas a chave *publishable*, que é
  pública por desenho; quem protege os dados são o login e as regras
  RLS no banco. Chave secreta e senha do banco nunca vão para o GitHub.
- **Versão 1.3.0 publicada**: cartões de receita menores com foto,
  "Publicar receita" e "Minha trajetória" só para quem está logado,
  botão de tema só com ícone (sol/lua), **Cantinho do Café** com
  foto + legenda, **filtro de palavras ofensivas** no cliente e no
  banco e verificação de e-mail válido/senha com letras e números.
- **Versão 1.4.0 publicada/aplicada**: segurança anti-spam com
  ledger privado, fotos sem EXIF, Storage sem listagem pública,
  Pwned Passwords e “Café do dia” (IBGE + BrasilAPI + Open-Meteo).
  Turnstile e confirmação/recuperação por e-mail seguem desligados
  enquanto Cloudflare/Brevo estiverem pausados.
- **Versão 1.5.0 publicada**: quick wins de design — caderno de
  cafeteria antiga editado como revista contemporânea, fundo
  chapado, foto maior, metadados tipográficos, paleta sem teal,
  Cantinho como diário fotográfico com compositor recolhido e Auth
  sem caixa pesada. Sem masthead estrutural.
- **Versão 1.5.1**: Cantinho do Café vira a aba principal do site,
  abrindo primeiro no desktop e no celular; Receitas fica em
  seguida.
- Próximos passos: testar com contas reais e, depois, retomar
  Cloudflare/Brevo e a versão mobile quando nozami decidir.
