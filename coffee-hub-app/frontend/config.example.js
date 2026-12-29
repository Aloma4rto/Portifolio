/* =====================================================================
   Coffee Hub — configuração de EXEMPLO (banco de dados online)
   ---------------------------------------------------------------------
   O app carrega o `config.js` (ao lado deste arquivo), que já vem
   preenchido com a URL e a chave publishable do projeto Coffee Hub.
   Este exemplo mostra o formato para quem for rodar com outro projeto
   Supabase: copie para `config.js` e troque os valores.

   A chave publishable é PÚBLICA por desenho e pode ir no código do
   site e no GitHub: ela só identifica o projeto; quem protege os
   dados são o login (Supabase Auth) e as regras de Row Level
   Security (RLS) dentro do banco — ver database/.

   NUNCA coloque aqui a chave secret/service_role, a senha do banco ou
   qualquer segredo. Segredo em código de site/GitHub = vazamento.
   ===================================================================== */
window.COFFEE_HUB_CONFIG = {
  supabaseUrl: "https://SEU-PROJETO.supabase.co", // placeholder
  supabasePublishableKey: "sb_publishable_PLACEHOLDER" // placeholder
};
