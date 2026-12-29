/* =====================================================================
   Coffee Hub — configuração pública do Supabase
   ---------------------------------------------------------------------
   A URL do projeto e a chave publishable são PÚBLICAS por desenho:
   elas identificam o projeto no navegador, mas não liberam acesso
   sozinhas. Quem protege os dados são o login (Supabase Auth) e as
   regras de Row Level Security (RLS) dentro do banco — ver database/.

   Por isso este arquivo pode ir para o GitHub e para o site publicado
   (GitHub Pages precisa dele para o site funcionar).

   NUNCA coloque aqui a chave secret/service_role, a senha do banco ou
   qualquer outro segredo. Segredo em código de site/GitHub = vazamento.
   ===================================================================== */
window.COFFEE_HUB_CONFIG = {
  supabaseUrl: "https://hbrqadxomfyyblxohmms.supabase.co",
  supabasePublishableKey: "sb_publishable_vJ-SxOCVCB7AKb5ellrMag_1q8Ny8ST"
};
