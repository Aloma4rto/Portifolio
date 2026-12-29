-- ============================================================
-- Coffee Hub — seed das 7 receitas classicas (oficiais)
-- STATUS: aplicado em 2026-12-29 no projeto Supabase coffee-hub
-- (regiao Sao Paulo, sa-east-1), depois do schema.sql. Pode rodar
-- de novo: receitas ja existentes (mesmo slug) sao mantidas.
-- ============================================================

insert into public.recipes
  (slug, is_official, author_id, title, method, prep_time, difficulty, description, ingredients, steps)
values
  ('espresso', true, null, 'Espresso clássico', 'Espresso', '2 min', 'Média',
   'A base de tudo: dose dupla, crema dourada e corpo intenso.',
   array['18 g de café moído fino', '36 g de bebida na xícara (proporção 1:2)', 'Água a 93 °C'],
   array['Distribua e compacte o café no porta-filtro.', 'Extraia por 25–30 segundos.', 'Confira: 36 g na xícara, crema uniforme. Sirva na hora.']),
  ('cappuccino', true, null, 'Cappuccino', 'Espresso + leite', '5 min', 'Média',
   'Partes iguais de espresso, leite vaporizado e espuma.',
   array['1 dose de espresso (30 ml)', '60 ml de leite vaporizado', '60 ml de espuma de leite', 'Cacau em pó (opcional)'],
   array['Extraia o espresso numa xícara de 180 ml.', 'Vaporize o leite até 65 °C, com espuma aveludada.', 'Despeje o leite e finalize com a espuma. Polvilhe cacau se quiser.']),
  ('latte', true, null, 'Café latte', 'Espresso + leite', '5 min', 'Fácil',
   'Suave e cremoso — o queridinho do latte art.',
   array['1 dose dupla de espresso (60 ml)', '180 ml de leite vaporizado', '1 cm de microespuma'],
   array['Extraia o espresso numa xícara de 240 ml.', 'Vaporize o leite criando microespuma brilhante.', 'Despeje em fio fino e desenhe sua folha de latte art.']),
  ('v60', true, null, 'V60 coado', 'V60', '4 min', 'Média',
   'Xícara limpa e aromática, ótima para cafés especiais.',
   array['20 g de café moagem média', '300 g de água a 94 °C (1:15)', 'Filtro de papel enxaguado'],
   array['Despeje 40 g de água e aguarde 40 s (pré-infusão).', 'Despeje o restante em espiral, em 2–3 etapas.', 'Termine por volta de 3 min. Agite a jarra e sirva.']),
  ('prensa', true, null, 'Prensa francesa', 'Prensa francesa', '6 min', 'Fácil',
   'Corpo pesado e preparo sem mistério.',
   array['30 g de café moagem grossa', '450 g de água a 95 °C (1:15)'],
   array['Junte café e água, mexa e tampe sem pressionar.', 'Aguarde 4 minutos.', 'Pressione devagar e sirva tudo de uma vez.']),
  ('moka', true, null, 'Cafeteira italiana (moka)', 'Moka', '8 min', 'Fácil',
   'O cafezinho forte de casa, direto no fogão.',
   array['Café moagem média-fina até o filtro', 'Água quente até a válvula'],
   array['Encha a base com água quente até a válvula.', 'Coloque o café sem compactar e feche bem.', 'Fogo baixo; desligue quando começar a borbulhar.']),
  ('cold-brew', true, null, 'Cold brew', 'Imersão fria', '12–18 h', 'Fácil',
   'Doçura natural e quase nada de acidez, servido gelado.',
   array['80 g de café moagem grossa', '800 g de água em temperatura ambiente (1:10)'],
   array['Misture café e água num pote fechado.', 'Deixe de 12 a 18 horas fora da geladeira.', 'Coe, guarde na geladeira e sirva com gelo.'])
on conflict (slug) do nothing;
