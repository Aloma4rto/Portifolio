# Coffee Hub — Frontend

A interface do Coffee Hub em **HTML, CSS e JavaScript puro** (sem
framework e sem etapa de build): é o mesmo código na versão web e no
aplicativo Linux.

- `index.html` — telas (Receitas, detalhe, Publicar, Trajetória,
  Perfil/conta) e a animação de entrada da xícara com latte art.
  Carrega a biblioteca oficial `@supabase/supabase-js` via CDN, com
  versão fixa (2.121.0), antes do `config.js` e do `app.js`.
- `styles.css` — caderno de cafeteria antiga editado como revista
  contemporânea: fundo chapado, filetes simples, foto maior e
  borda dupla só como assinatura. **Tema escuro preto/marrom por
  padrão** (o claro fica no botão de tema). Para mudar cores, mexa
  nas variáveis no topo do arquivo.
- `app.js` — interface + integração com o Supabase (login, receitas,
  opiniões, favoritos, trajetória e perfil). O tema continua local
  (`localStorage`); os demais dados vêm do banco online.
- `apis.js` — APIs públicas sem chave secreta: Pwned Passwords,
  IBGE Localidades, BrasilAPI (feriados) e Open-Meteo (clima).
  A lógica é testável em Node (`npm test` na raiz) e não guarda
  senha, hash completo nem coordenada precisa.
- `config.js` — URL do projeto Supabase, chave **publishable**,
  `turnstileSiteKey` (pública; vazia por enquanto) e as flags
  `emailConfirmationEnabled`/`passwordRecoveryEnabled` (ambas
  `false` enquanto Brevo/SMTP estiver pausado).
  Essa chave é pública por desenho e pode ir para o GitHub/site:
  quem protege os dados são o login e as regras de Row Level
  Security (RLS) no banco. **Nunca** coloque aqui a chave
  secret/service_role nem a senha do banco.
- `config.example.js` — o mesmo formato, com placeholders, para quem
  for rodar com outro projeto Supabase.
- `assets/` — ícone.

## Como funciona

- **Visitante (deslogado):** lê as receitas (clássicas + publicadas)
  e as opiniões, com busca.
- **Logado:** publica receitas, opina (uma opinião por pessoa por
  receita, editável), favorita (privado), registra a trajetória
  (privada) e edita o perfil. Barista e consumidor têm as mesmas
  permissões — garantido pelas políticas RLS, não só pela tela.
- Com as flags de e-mail em `false`, o cadastro entra direto e o
  site **não** oferece reenvio de confirmação nem “esqueci minha
  senha”. O código dessas telas continua preparado para quando o
  SMTP for configurado/testado e as flags forem ligadas junto do
  Supabase.
- **1.4.0 publicada/aplicada**: Turnstile configurável (desligado
  sem site key), fotos reprocessadas sem EXIF (original até 5 MB;
  upload JPG/PNG/WebP até 3 MB, maior dimensão 1600px; GIF não é
  aceito), foto de usuário validada como caminho próprio, payload
  limitado e anti-spam no banco.
- **Trio de APIs publicado**: cadastro e nova senha consultam o
  Pwned Passwords enviando só 5 caracteres do hash SHA-1; senha
  vazada é barrada. Se a consulta falhar, o fluxo segue apenas com
  a regra local e avisa discretamente (fail-open aprovado pelo
  Juiz). Na home, “Café do dia” usa UF/cidades do IBGE, feriados
  da BrasilAPI e clima do Open-Meteo, com atribuição visível,
  cache local com TTL e cidade manual como fallback. Sem
  geolocalização silenciosa e sem salvar coordenada precisa.
- **1.5.0 publicada**: quick wins de design aprovados — menos
  gradiente/textura/sombra/tags, foto 4:3 maior, metadados em
  linha, paleta sem teal, botões em caixa normal, microcopy
  brasileira, compositor do Cantinho recolhido e Auth simples.
  Sidebar continua; masthead é fase estrutural separada.
- **1.5.1**: Cantinho do Café é a aba principal e abre primeiro;
  Receitas fica em seguida no menu desktop e mobile.

## Rodar localmente

Sirva esta pasta com qualquer servidor estático, por exemplo:

```bash
cd frontend
python3 -m http.server 5173
# abra http://localhost:5173
```

Na raiz do projeto, `npm run web` também serve o site. Abrir o
`index.html` direto pelo arquivo pode falhar por causa do login/CDN;
prefira o servidor estático.
