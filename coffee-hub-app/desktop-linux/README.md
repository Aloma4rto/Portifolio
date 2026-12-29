# Coffee Hub — Desktop Linux (Mint / Cinnamon)

Aplicativo desktop Linux do Coffee Hub, empacotado com
[Electron](https://www.electronjs.org) + electron-builder. A interface é
o `../frontend/` compartilhado; aqui fica só a janela do aplicativo
(`electron/main.cjs`).

- **Estética clássica de cafeteria antiga (anos 50–80)** e **tema
  escuro preto/marrom por padrão** (dá para trocar para o claro
  no botão de tema; a escolha fica salva), sem flash branco ao abrir.
- Animações leves de fluidez: transição entre telas, cartões entrando
  em cascata, hover/clique suaves — respeitando "reduzir movimento"
  do sistema.

## Rodar e gerar os pacotes

Na raiz do projeto (Node.js 20+):

```bash
npm install
npm start            # abre a janela do aplicativo
npm run dist:linux   # gera dist/*.deb e dist/*.AppImage
```

## Instalar no Linux Mint

- **`.deb` (recomendado):** dois cliques no arquivo → **Instalar
  pacote** → procure **Coffee Hub** no menu do Cinnamon. Pelo terminal:
  `sudo apt install ./coffee-hub_1.1.0_amd64.deb`
- **AppImage (portátil):** botão direito → Propriedades → Permissões →
  permitir executar como programa, depois dois cliques.

Sem gerar localmente: suba o projeto para o GitHub — o workflow em
`.github/workflows/linux.yml` gera os pacotes na nuvem (aba **Actions**
→ baixe o artefato `coffee-hub-linux`).

## Limitações atuais

- Sem cadastro/login e sem vários usuários: um perfil por computador.
- Dados locais, sem sincronização — o banco online é a próxima etapa
  (ver `../backend/` e `../database/`).
