# Coffee Hub — Banco de dados (próxima etapa)

Desenho pronto, **ainda não aplicado**: nenhum banco foi criado e não há
nenhuma credencial aqui. Hoje o app salva tudo localmente no aparelho.

## Arquivos

- **`schema.sql`** — tabelas (`profiles`, `recipes`, `opinions`,
  `favorites`, `journey_entries`), índices, gatilho que cria o perfil no
  cadastro e as regras de segurança (Row Level Security): leitura pública
  do que é público, escrita só do dono, favoritos e trajetória privados,
  uma opinião por pessoa por receita, e barista/consumidor com
  permissões iguais garantidas no banco.
- **`seed.sql`** — as 7 receitas clássicas oficiais, para rodar depois
  do schema (pode rodar de novo sem duplicar).

## Como vai ser aplicado (quando formos implementar)

1. Criar o projeto no Supabase na região **São Paulo (`sa-east-1`)**.
2. Colar `schema.sql` no SQL Editor e executar; depois `seed.sql`.
3. Ligar o app pela camada de dados (`frontend/db.js`, a criar) usando
   só a URL + chave pública — ver `../backend/` e
   `../docs/banco-de-dados-plano.md` para o roteiro completo e os
   cuidados de segurança.
