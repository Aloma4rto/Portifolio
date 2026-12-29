/* =====================================================================
   Coffee Hub — configuração de EXEMPLO (banco de dados online)
   ---------------------------------------------------------------------
   Este arquivo NÃO é carregado pelo app ainda: ele só mostra o formato
   da configuração para a etapa do banco de dados (Supabase).

   Como vai funcionar na implementação:
   1. Copie este arquivo para `config.js` (que fica fora do Git — veja
      o .gitignore) ou gere o config.js no build a partir de variáveis
      de ambiente.
   2. Preencha com a URL do projeto e a chave PÚBLICA (publishable/anon)
      do Supabase. Essa chave pode ir no app: quem protege os dados são
      as regras de segurança (RLS) dentro do banco — ver database/.
   3. NUNCA coloque aqui a chave secreta (service_role), a senha do
      banco ou qualquer segredo. Segredo em app/GitHub = vazamento.
   ===================================================================== */
window.COFFEE_HUB_CONFIG = {
  supabaseUrl: "https://SEU-PROJETO.supabase.co", // placeholder
  supabasePublishableKey: "sb_publishable_PLACEHOLDER" // placeholder
};
