# Coffee Hub — Frontend

A interface do Coffee Hub em **HTML, CSS e JavaScript puro** (sem
framework e sem etapa de build): é o mesmo código na versão web e no
aplicativo Linux.

- `index.html` — telas (Receitas, detalhe, Publicar, Trajetória,
  Perfil/conta) e a animação de entrada da xícara com latte art.
  Carrega a biblioteca oficial `@supabase/supabase-js` via CDN, com
  versão fixa (2.121.0), antes do `config.js` e do `app.js`.
- `styles.css` — estética clássica de cafeteria antiga (anos 50–80),
  **tema escuro preto/marrom por padrão** (o claro fica no botão de
  tema) e as animações de fluidez. Para mudar cores, mexa nas
  variáveis no topo do arquivo.
- `app.js` — interface + integração com o Supabase (login, receitas,
  opiniões, favoritos, trajetória e perfil). O tema continua local
  (`localStorage`); os demais dados vêm do banco online.
- `config.js` — URL do projeto Supabase e chave **publishable**.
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
- Se a confirmação de e-mail estiver ligada no Supabase, o cadastro
  pede para confirmar o e-mail antes do primeiro login; o site avisa
  isso na tela, sem fingir que logou.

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
