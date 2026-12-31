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

   Turnstile: a site key é PÚBLICA e pode ficar aqui quando a conta
   Cloudflare for criada. A secret key do Turnstile NUNCA vai no
   frontend: ela fica só nas configurações do Supabase Auth.
   Enquanto turnstileSiteKey estiver vazio, o site não carrega o
   widget nem bloqueia login/cadastro por captcha.

   emailConfirmationEnabled e passwordRecoveryEnabled refletem o
   estado REAL do Supabase/SMTP. Enquanto Brevo estiver pausado, os
   dois ficam false: o site não promete e-mail de confirmação nem
   recuperação por e-mail. Só mude para true depois de configurar e
   testar o SMTP e ligar a opção correspondente no Supabase.
   ===================================================================== */
window.COFFEE_HUB_CONFIG = {
  supabaseUrl: "https://hbrqadxomfyyblxohmms.supabase.co",
  supabasePublishableKey: "sb_publishable_vJ-SxOCVCB7AKb5ellrMag_1q8Ny8ST",
  turnstileSiteKey: "", // pública; preencher após criar o widget no Cloudflare
  emailConfirmationEnabled: false, // Brevo/SMTP pausado: não prometer confirmação
  passwordRecoveryEnabled: false // idem: recuperação por e-mail ainda não ativa
};
