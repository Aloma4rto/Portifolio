"use strict";
/* =====================================================================
   Coffee Hub — site web (e base compartilhada do app Linux).
   HTML/CSS/JavaScript puro, sem build: funciona como arquivos
   estáticos (ex.: GitHub Pages servindo a pasta frontend/).

   DADOS: Supabase (Postgres + Auth), projeto coffee-hub em São Paulo.
   - Visitante deslogado lê receitas, opiniões e o Cantinho do Café
     (leitura pública). "Publicar receita" e "Minha trajetória" nem
     aparecem no menu para visitante.
   - Logado publica receitas (com foto opcional), opina (uma opinião
     por pessoa por receita), favorita (privado), registra a trajetória
     (privada), publica foto+legenda no Cantinho e edita o perfil.
     Barista e consumidor têm as mesmas permissões.
   - Textos com palavras ofensivas são barrados aqui no cliente e
     também no banco (trigger) — ver database/migration-2026-12-29-cantinho.sql.
   - Fotos enviadas vão para o bucket público "fotos" do Storage,
     na pasta do próprio usuário (<uid>/...).
   - Quem garante isso é o banco: Row Level Security (RLS) nas
     tabelas — ver database/schema.sql. A chave em config.js é a
     publishable, pública por desenho; nunca coloque chave
     secret/service_role nem senha de banco neste código.
   - Segurança 1.4.0 (local, ainda não publicada): código de reenvio
     de confirmação e recuperação preparado, mas DESLIGADO por
     config.js enquanto Brevo/SMTP estiver pausado; Turnstile
     configurável desligado sem site key; fotos reprocessadas sem
     EXIF. Migration anti-spam ainda não foi aplicada.
   - APIs públicas sem chave (apis.js): Pwned Passwords no cadastro/
     nova senha e “Café do dia” com IBGE, BrasilAPI e Open-Meteo.
     Cidade escolhida e caches resumidos ficam só neste navegador;
     nenhuma coordenada precisa é salva.
   - O tema claro/escuro continua local (localStorage): é preferência
     do aparelho. Dados locais antigos de versões anteriores NÃO são
     apagados nem migrados automaticamente nesta etapa.
   ===================================================================== */

/* ---------- Tema (local) ---------- */
var store = {
  get: function (key, fallback) {
    try { var v = localStorage.getItem("coffeehub:" + key); return v ? JSON.parse(v) : fallback; }
    catch (e) { return fallback; }
  },
  set: function (key, value) {
    try { localStorage.setItem("coffeehub:" + key, JSON.stringify(value)); } catch (e) {}
  }
};

/* Retorno de link de e-mail: capturar ANTES de criar o cliente Supabase,
   porque a biblioteca lê e limpa os parâmetros de autenticação da URL. */
var initialAuthReturn = parseAuthReturn(
  window.location ? window.location.search : "",
  window.location ? window.location.hash : "");

/* Estado real dos e-mails de Auth. False = não oferecer nem prometer
   confirmação/recuperação por e-mail (Brevo/SMTP pausado). */
var EMAIL_CONFIRMATION_ENABLED =
  (window.COFFEE_HUB_CONFIG || {}).emailConfirmationEnabled === true;
var PASSWORD_RECOVERY_ENABLED =
  (window.COFFEE_HUB_CONFIG || {}).passwordRecoveryEnabled === true;

/* ---------- Cliente Supabase ---------- */
var db = null;
var dbError = "";
(function initDb() {
  var cfg = window.COFFEE_HUB_CONFIG || {};
  if (!window.supabase || !window.supabase.createClient) {
    dbError = "Não consegui carregar a biblioteca do banco de dados. Verifique sua conexão e recarregue a página.";
    return;
  }
  if (!cfg.supabaseUrl || !cfg.supabasePublishableKey) {
    dbError = "Configuração do banco de dados não encontrada (config.js).";
    return;
  }
  try {
    db = window.supabase.createClient(cfg.supabaseUrl, cfg.supabasePublishableKey);
  } catch (e) {
    dbError = "Não consegui conectar ao banco de dados. Recarregue a página para tentar de novo.";
  }
})();

var state = {
  user: null,                 // usuário do Supabase Auth (ou null)
  profile: null,              // linha de public.profiles do usuário logado
  recipes: [],                // receitas do banco (oficiais + publicadas)
  opinions: {},               // recipeId -> [{id, authorId, name, rating, comment, createdAt}]
  favorites: [],              // ids de receitas favoritas do usuário logado
  journey: [],                // [{id, date, title, description}]
  cantinho: [],               // [{id, authorId, name, type, caption, imagePath, createdAt}]
  cantinhoLoading: false,
  cantinhoError: "",
  cantinhoLoaded: false,
  theme: store.get("theme", "dark"),
  currentRecipeId: null,
  pendingRating: 5,
  loadingRecipes: true,
  recipesError: "",
  authPanel: "login",         // login | signup | recovery | resend | newPassword
  passwordRecovery: false,    // sessão vinda do link "esqueci minha senha"
  recoveryUserId: null,       // dono da sessão temporária de recuperação
  dailyStates: [],
  dailyCitiesByUf: {},
  dailyResult: null,
  dailyRequestSeq: 0
};

function $(sel) { return document.querySelector(sel); }
function $all(sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); }
function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}
function toast(msg) {
  var el = $("#toast"); el.textContent = msg; el.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(function () { el.hidden = true; }, 3200);
}
function setStatus(sel, msg, isError) {
  var el = $(sel); if (!el) return;
  el.textContent = msg || "";
  el.hidden = !msg;
  el.classList.toggle("error", !!isError);
}
function setBusy(form, busy) {
  if (!form) return;
  $all("button, input, select, textarea").forEach(function (el) {
    if (form.contains(el)) el.disabled = !!busy;
  });
}
function friendlyError(err, fallback) {
  var m = (err && err.message) ? String(err.message) : "";
  var code = (err && err.code) ? String(err.code) : "";
  var all = m + " " + code;
  // Mensagens anti-spam do banco já nascem amigáveis em português.
  if (/^(Você atingiu o limite|Calma aí)/.test(m)) return m;
  if (/captcha/i.test(all)) {
    return "A verificação anti-robô não foi aceita. Complete a verificação e tente de novo.";
  }
  if (/email not confirmed|email_not_confirmed/i.test(all)) {
    return EMAIL_CONFIRMATION_ENABLED
      ? "Seu e-mail ainda não foi confirmado. Abra a mensagem de confirmação ou peça um novo link abaixo."
      : "Sua conta ainda não foi liberada para entrar e a confirmação por e-mail não está ativa por aqui. Tente entrar de novo em instantes.";
  }
  if (/invalid login credentials/i.test(m)) return "E-mail ou senha incorretos. Confira e tente de novo.";
  if (/already registered|already exists/i.test(m)) return "Já existe uma conta com esse e-mail. Tente entrar em vez de criar conta.";
  if (/password.*(short|weak|at least|character|requirements)/i.test(m) || /weak_password/i.test(code)) {
    return "Senha fraca. Use pelo menos 6 caracteres, com letras e números.";
  }
  if (/otp_expired|link.*expired|expired.*link|invalid.*token|token.*invalid/i.test(all)) {
    return "Esse link expirou ou já foi usado. Peça um novo link e tente de novo.";
  }
  if (/over_email_send_rate_limit|email rate limit/i.test(all)) {
    return "Limite de envio de e-mails atingido por agora. Aguarde um pouco antes de pedir outro link.";
  }
  if (/email_address_not_authorized|smtp/i.test(all)) {
    return "Não consegui enviar o e-mail agora. Tente de novo em alguns minutos.";
  }
  if (/invalid.*email|email.*invalid/i.test(m)) return "Esse e-mail não parece válido. Confira se digitou certinho (ex.: voce@exemplo.com).";
  if (/rate limit|too many|over_request_rate_limit/i.test(all)) {
    return "Muitas tentativas em pouco tempo. Aguarde um pouco e tente de novo.";
  }
  if (/ofensiva/i.test(m)) return OFFENSIVE_MESSAGE;
  if (/failed to fetch|network/i.test(m)) return "Falha de conexão. Verifique sua internet e tente de novo.";
  return fallback || "Algo deu errado. Tente de novo em instantes.";
}
function parseAuthReturn(search, hash) {
  function params(text) {
    var out = {};
    String(text || "").replace(/^[?#]/, "").split("&").forEach(function (pair) {
      if (!pair) return;
      var i = pair.indexOf("=");
      var key = i === -1 ? pair : pair.slice(0, i);
      var value = i === -1 ? "" : pair.slice(i + 1);
      try {
        out[decodeURIComponent(key)] = decodeURIComponent(value.replace(/\+/g, " "));
      } catch (e) { out[key] = value; }
    });
    return out;
  }
  var q = params(search), h = params(hash);
  return {
    type: h.type || q.type || "",
    error: h.error || q.error || "",
    errorCode: h.error_code || q.error_code || "",
    errorDescription: h.error_description || q.error_description || ""
  };
}
function cleanAuthUrl() {
  if (!window.history || !window.history.replaceState || !window.location) return;
  var search = window.location.search || "";
  if (search) {
    var kept = search.replace(/^\?/, "").split("&").filter(function (pair) {
      var key = pair.split("=")[0];
      return ["code", "type", "error", "error_code", "error_description"].indexOf(key) === -1;
    });
    search = kept.length ? "?" + kept.join("&") : "";
  }
  window.history.replaceState(null, document.title,
    window.location.pathname + search);
}
function authRedirectUrl() {
  // Sem hash: o link de e-mail volta para a mesma página do site/app.
  return window.location.href.split("#")[0];
}
/* ---------- Validação de e-mail e senha ----------
   E-mail: formato válido (algo@dominio.extensão), sem espaços nem
   pontos duplicados. Senha (cadastro): mínimo 6 caracteres, com
   pelo menos uma letra e um número. No login só o formato do
   e-mail é conferido, para não travar contas antigas. */
function isValidEmail(email) {
  var e = String(email == null ? "" : email).trim();
  if (!e || e.length > 254 || /\s/.test(e)) return false;
  var parts = e.split("@");
  if (parts.length !== 2) return false;
  var local = parts[0], domain = parts[1];
  if (!local || local.length > 64) return false;
  if (/^\.|\.$|\.\./.test(local)) return false;
  if (!/^[A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]+$/.test(local)) return false;
  if (!/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(domain)) return false;
  var labels = domain.split(".");
  for (var i = 0; i < labels.length; i++) {
    if (!labels[i] || /^-|-$/.test(labels[i])) return false;
  }
  return /^[A-Za-z]{2,}$/.test(labels[labels.length - 1]);
}
function passwordProblem(password) {
  var p = String(password == null ? "" : password);
  if (p.length < 6) return "A senha precisa ter pelo menos 6 caracteres, com letras e números.";
  if (!/[A-Za-zÀ-ÖØ-öø-ÿ]/.test(p)) return "A senha precisa conter pelo menos uma letra.";
  if (!/[0-9]/.test(p)) return "A senha precisa conter pelo menos um número.";
  return "";
}
var INVALID_EMAIL_MESSAGE =
  "Esse e-mail não parece válido. Confira se digitou certinho (ex.: voce@exemplo.com).";
var PWNED_PASSWORD_MESSAGE =
  "Essa senha já apareceu em vazamentos de outros sites. Escolha outra, de preferência uma frase que só você usa aqui.";
var PWNED_UNAVAILABLE_NOTE =
  "A conferência de senha vazada ficou indisponível desta vez.";

async function checkPasswordSafety(password) {
  var api = window.CoffeeHubApis;
  if (!api || typeof api.checkPwnedPassword !== "function") {
    return { status: "unavailable", reason: "api_unavailable" };
  }
  return api.checkPwnedPassword(password);
}

/* ---------- Filtro de palavras ofensivas ----------
   Primeira barreira, no cliente, para avisar na hora. A garantia de
   verdade é o trigger no banco (mesma lista), que barra mesmo quem
   tentar enviar por fora do site. Normaliza acentos/caixa/letras
   trocadas (0=o, 4=a...) e separadores (p.u.t.a, p*u*t*a, pu-ta),
   mas compara palavras inteiras: "computador" e "disputa" passam. */
var OFFENSIVE_WORDS = [
  // português
  "puta", "puto", "putaria", "caralho", "porra", "merda", "bosta",
  "foda", "foder", "fodido", "fodida", "cu", "cuzao", "buceta",
  "xoxota", "xereca", "piroca", "viado", "viadinho", "bicha",
  "baitola", "sapatao", "traveco", "arrombado", "arrombada", "corno",
  "corna", "vadia", "vagabunda", "vagabundo", "idiota", "imbecil",
  "retardado", "retardada", "otario", "otaria", "babaca", "escroto",
  "escrota", "desgracado", "desgracada", "merdinha", "bostinha",
  // inglês (principais)
  "fuck", "fucking", "fucker", "motherfucker", "shit", "shitty",
  "bitch", "bastard", "asshole", "dick", "pussy", "cunt", "whore",
  "slut", "faggot", "nigger", "nigga", "retard", "dumbass", "bullshit",
  "cock", "piss"
];
var OFFENSIVE_SET = {};
OFFENSIVE_WORDS.forEach(function (w) { OFFENSIVE_SET[w] = true; });

function normalizeForFilter(text) {
  var t = String(text == null ? "" : text).toLowerCase();
  if (t.normalize) t = t.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  var leet = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", "$": "s" };
  t = t.replace(/[013457@$]/g, function (c) { return leet[c]; });
  return t.replace(/[^a-z]+/g, " ").trim();
}
function isOffensiveWord(word) {
  if (!word) return false;
  if (OFFENSIVE_SET[word]) return true;
  if (word.length > 3 && word.charAt(word.length - 1) === "s" &&
      OFFENSIVE_SET[word.slice(0, -1)]) return true; // plural simples
  var collapsed = word.replace(/(.)\1+/g, "$1"); // puuuta -> puta
  return !!OFFENSIVE_SET[collapsed];
}
function hasOffensiveTerm(text) {
  var norm = normalizeForFilter(text);
  if (!norm) return false;
  var tokens = norm.split(" ");
  for (var i = 0; i < tokens.length; i++) {
    if (isOffensiveWord(tokens[i])) return true;
    // separadores dentro da palavra: p.u.t.a / pu-ta / mer da
    var joined = tokens[i];
    for (var j = i + 1; j < tokens.length && j <= i + 5; j++) {
      if (tokens[j - 1].length > 2 && tokens[j].length > 2) break;
      joined += tokens[j];
      if (joined.length > 14) break;
      if (isOffensiveWord(joined)) return true;
    }
  }
  return false;
}
var OFFENSIVE_MESSAGE =
  "Ops! Parece que há uma palavra ofensiva no texto. " +
  "Reescreva com outras palavras para continuar. ☕";
function offensiveIn(texts) {
  for (var i = 0; i < texts.length; i++) {
    if (hasOffensiveTerm(texts[i])) return OFFENSIVE_MESSAGE;
  }
  return "";
}

function profileTypeLabel(type) {
  return type === "consumidor" ? "consumidor / amante de café" : "barista";
}
function displayName() {
  if (state.profile && state.profile.display_name) return state.profile.display_name;
  if (state.user && state.user.user_metadata && state.user.user_metadata.display_name) {
    return state.user.user_metadata.display_name;
  }
  return "";
}


/* ---------- Cloudflare Turnstile (anti-robô, configurável) ----------
   Sem site key em config.js: nada é carregado e o Auth funciona como
   hoje (estado antes da conta Cloudflare). Com site key: o widget é
   obrigatório nos formulários de login, cadastro, reenvio e
   recuperação, e o token vai para o Supabase validar no servidor.
   A site key é pública; a secret key fica só no Supabase Auth. */
var turnstileState = {
  siteKey: String((window.COFFEE_HUB_CONFIG || {}).turnstileSiteKey || "").trim(),
  scriptPromise: null,
  loadError: "",
  widgets: {} // panel -> {id, token, rendered}
};
function turnstileEnabled() { return !!turnstileState.siteKey; }
function turnstileBox(panel) {
  return document.querySelector('[data-turnstile-for="' + panel + '"]');
}
function setTurnstileStatus(panel, msg, isError) {
  var box = turnstileBox(panel);
  if (!box) return;
  var el = box.querySelector(".turnstile-status");
  if (!el) return;
  el.textContent = msg || "";
  el.hidden = !msg;
  el.classList.toggle("error", !!isError);
}
function loadTurnstileScript() {
  if (!turnstileEnabled()) return Promise.resolve(false);
  if (window.turnstile && window.turnstile.render) return Promise.resolve(true);
  if (turnstileState.scriptPromise) return turnstileState.scriptPromise;
  turnstileState.scriptPromise = new Promise(function (resolve, reject) {
    var script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.defer = true;
    script.onload = function () {
      if (window.turnstile && window.turnstile.render) resolve(true);
      else reject(new Error("turnstile_unavailable"));
    };
    script.onerror = function () { reject(new Error("turnstile_load_failed")); };
    document.head.appendChild(script);
  }).catch(function (err) {
    turnstileState.loadError =
      "Não consegui carregar a verificação anti-robô. Verifique sua conexão e recarregue a página.";
    turnstileState.scriptPromise = null;
    throw err;
  });
  return turnstileState.scriptPromise;
}
function ensureTurnstile(panel) {
  var box = turnstileBox(panel);
  if (!box) return Promise.resolve(false);
  if (!turnstileEnabled()) { box.hidden = true; return Promise.resolve(false); }
  box.hidden = false;
  var entry = turnstileState.widgets[panel] ||
    (turnstileState.widgets[panel] = { id: null, token: "", rendered: false });
  if (entry.rendered) return Promise.resolve(true);
  setTurnstileStatus(panel, "Carregando verificação anti-robô…");
  return loadTurnstileScript().then(function () {
    if (entry.rendered) return true;
    var target = box.querySelector(".turnstile-widget");
    entry.id = window.turnstile.render(target, {
      sitekey: turnstileState.siteKey,
      theme: state.theme === "light" ? "light" : "dark",
      language: "pt-BR",
      callback: function (token) {
        entry.token = token || "";
        setTurnstileStatus(panel, "");
      },
      "expired-callback": function () {
        entry.token = "";
        setTurnstileStatus(panel, "A verificação expirou. Complete de novo para continuar.", true);
      },
      "error-callback": function () {
        entry.token = "";
        setTurnstileStatus(panel,
          "A verificação anti-robô falhou. Recarregue a página e tente de novo.", true);
      }
    });
    entry.rendered = true;
    setTurnstileStatus(panel, "");
    return true;
  }).catch(function () {
    setTurnstileStatus(panel, turnstileState.loadError ||
      "Não consegui carregar a verificação anti-robô. Recarregue a página.", true);
    return false;
  });
}
function initTurnstile() {
  if (!turnstileEnabled()) return;
  // Carrega em segundo plano; cada widget nasce quando o painel aparece
  // (renderizar dentro de formulário escondido pode quebrar o desafio).
  loadTurnstileScript().then(function () {
    ensureTurnstile(state.authPanel);
  }).catch(function () {
    setTurnstileStatus(state.authPanel, turnstileState.loadError, true);
  });
}
function captchaTokenFor(panel) {
  if (!turnstileEnabled()) return "";
  if (turnstileState.loadError) throw new Error(turnstileState.loadError);
  var entry = turnstileState.widgets[panel];
  if (!entry || !entry.token) {
    ensureTurnstile(panel);
    throw new Error("Complete a verificação anti-robô para continuar.");
  }
  return entry.token;
}
function resetTurnstile(panel) {
  var entry = turnstileState.widgets[panel];
  if (!entry) return;
  entry.token = "";
  if (entry.rendered && entry.id !== null && window.turnstile && window.turnstile.reset) {
    try { window.turnstile.reset(entry.id); } catch (e) { /* widget já removido */ }
  }
}

/* ---------- Tema ---------- */
var SUN_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.4M12 19.1v2.4M2.5 12h2.4M19.1 12h2.4M5 5l1.7 1.7M17.3 17.3L19 19M19 5l-1.7 1.7M6.7 17.3L5 19"/></svg>';
var MOON_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.5 14.5A8.5 8.5 0 1 1 9.5 3.5a7 7 0 0 0 11 11z"/></svg>';
function applyTheme() {
  document.documentElement.setAttribute("data-theme", state.theme);
  // O ícone mostra o destino: sol para ir ao tema claro, lua para o escuro.
  var toLight = state.theme === "dark";
  var label = toLight ? "Mudar para tema claro" : "Mudar para tema escuro";
  var icon = toLight ? SUN_ICON : MOON_ICON;
  var main = $("#themeToggle");
  if (main) { main.innerHTML = icon; main.setAttribute("aria-label", label); main.title = label; }
  $all("[data-theme-toggle]").forEach(function (b) {
    b.innerHTML = icon; b.setAttribute("aria-label", label); b.title = label;
  });
}
function toggleTheme() {
  state.theme = state.theme === "dark" ? "light" : "dark";
  store.set("theme", state.theme); applyTheme();
}

/* ---------- Navegação ---------- */
function showView(name) {
  if (state.passwordRecovery && name !== "profile") name = "profile";
  if ((name === "publish" || name === "journey") && !state.user) name = "home";
  $all(".view").forEach(function (v) { v.classList.toggle("active", v.id === "view-" + name); });
  $all(".nav-btn").forEach(function (b) {
    var active = b.getAttribute("data-view") === name;
    b.classList.toggle("active", active);
    if (active) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
  if (name === "home") { animateRecipes = true; renderRecipes(); }
  if (name === "journey") { animateJourney = true; renderJourney(); }
  if (name === "cantinho") { renderCantinho(); loadCantinho(); }
  window.scrollTo(0, 0);
}
function currentViewName() {
  var active = document.querySelector(".view.active");
  return active ? active.id.replace("view-", "") : "home";
}
function goAuth() {
  showView("profile");
  if (state.passwordRecovery) {
    showAuthPanel("newPassword", true);
    var password = $("#newPasswordForm input[name=password]");
    if (password) setTimeout(function () { password.focus(); }, 60);
    return;
  }
  var email = $("#loginForm") && $("#loginForm").email;
  if (email && !state.user) setTimeout(function () { email.focus(); }, 60);
}
function recoveryBlocksAction() {
  if (!state.passwordRecovery) return false;
  toast("Conclua ou cancele a troca de senha para continuar.");
  goAuth();
  return true;
}
function requireLogin(action) {
  if (recoveryBlocksAction()) return false;
  toast("Para " + action + ", você precisa estar logado.");
  goAuth();
  return false;
}

/* ---------- Café do dia: IBGE + BrasilAPI + Open-Meteo ----------
   A pessoa escolhe UF/cidade; nada de geolocalização silenciosa.
   Preferência e caches resumidos ficam no navegador. Coordenadas
   retornadas pelo geocoding são usadas só na chamada do clima e
   não são salvas. */
var DAILY_STATES_TTL_MS = 30 * 24 * 60 * 60 * 1000;
var DAILY_CITIES_TTL_MS = 30 * 24 * 60 * 60 * 1000;
var DAILY_HOLIDAYS_TTL_MS = 30 * 24 * 60 * 60 * 1000;
var DAILY_WEATHER_TTL_MS = 30 * 60 * 1000;
var FALLBACK_STATES = [
  { id: 12, sigla: "AC", nome: "Acre" }, { id: 27, sigla: "AL", nome: "Alagoas" },
  { id: 16, sigla: "AP", nome: "Amapá" }, { id: 13, sigla: "AM", nome: "Amazonas" },
  { id: 29, sigla: "BA", nome: "Bahia" }, { id: 23, sigla: "CE", nome: "Ceará" },
  { id: 53, sigla: "DF", nome: "Distrito Federal" },
  { id: 32, sigla: "ES", nome: "Espírito Santo" }, { id: 52, sigla: "GO", nome: "Goiás" },
  { id: 21, sigla: "MA", nome: "Maranhão" }, { id: 51, sigla: "MT", nome: "Mato Grosso" },
  { id: 50, sigla: "MS", nome: "Mato Grosso do Sul" },
  { id: 31, sigla: "MG", nome: "Minas Gerais" }, { id: 15, sigla: "PA", nome: "Pará" },
  { id: 25, sigla: "PB", nome: "Paraíba" }, { id: 41, sigla: "PR", nome: "Paraná" },
  { id: 26, sigla: "PE", nome: "Pernambuco" }, { id: 22, sigla: "PI", nome: "Piauí" },
  { id: 33, sigla: "RJ", nome: "Rio de Janeiro" },
  { id: 24, sigla: "RN", nome: "Rio Grande do Norte" },
  { id: 43, sigla: "RS", nome: "Rio Grande do Sul" },
  { id: 11, sigla: "RO", nome: "Rondônia" }, { id: 14, sigla: "RR", nome: "Roraima" },
  { id: 42, sigla: "SC", nome: "Santa Catarina" }, { id: 35, sigla: "SP", nome: "São Paulo" },
  { id: 28, sigla: "SE", nome: "Sergipe" }, { id: 17, sigla: "TO", nome: "Tocantins" }
];
function dailyApi() { return window.CoffeeHubApis || null; }
function setDailyStatus(message, isError) {
  var el = $("#dailyCoffeeStatus");
  if (!el) return;
  el.textContent = message || "";
  el.hidden = !message;
  el.classList.toggle("error", !!isError);
}
function dailyPreference() {
  var pref = store.get("dailyCoffeePreference", null);
  if (!pref || typeof pref !== "object") return null;
  var uf = String(pref.uf || "").toUpperCase();
  var city = String(pref.city || "").trim();
  if (!/^[A-Z]{2}$/.test(uf) || !city) return null;
  return {
    uf: uf,
    stateName: String(pref.stateName || "").trim(),
    city: city.slice(0, 100),
    cityId: Number(pref.cityId) || null
  };
}
function saveDailyPreference(place) {
  store.set("dailyCoffeePreference", {
    uf: place.uf,
    stateName: place.stateName,
    city: place.city,
    cityId: place.cityId || null
  });
}
function populateDailyStates(states, selectedUf) {
  var select = $("#dailyState");
  if (!select) return;
  state.dailyStates = states;
  select.innerHTML = '<option value="">Escolha o estado</option>' + states.map(function (item) {
    return '<option value="' + esc(item.sigla) + '"' +
      (item.sigla === selectedUf ? " selected" : "") + ">" +
      esc(item.nome) + " (" + esc(item.sigla) + ")</option>";
  }).join("");
  select.disabled = false;
}
function populateDailyCities(cities, selectedCity, selectedCityId) {
  var select = $("#dailyCity");
  if (!select) return;
  select.innerHTML = '<option value="">Escolha a cidade</option>' + cities.map(function (item) {
    var selected = selectedCityId ? item.id === selectedCityId : item.nome === selectedCity;
    return '<option value="' + esc(item.nome) + '" data-city-id="' + esc(item.id) + '"' +
      (selected ? " selected" : "") + ">" + esc(item.nome) + "</option>";
  }).join("");
  select.disabled = false;
}
function validDailyCache(api, key, ttlMs, validator) {
  var cached = api.readCachedValue(store, key, ttlMs);
  if (!cached) return null;
  try { return validator(cached); }
  catch (err) { return null; }
}
async function loadDailyCities(uf, selectedCity, selectedCityId) {
  var api = dailyApi();
  var select = $("#dailyCity");
  var manual = $("#dailyManualCity");
  if (!api || !select) return [];
  if (manual) manual.hidden = true;
  select.disabled = true;
  select.innerHTML = '<option value="">Carregando cidades…</option>';
  var cacheKey = "dailyCities:" + uf;
  var cachedCities = validDailyCache(api, cacheKey, DAILY_CITIES_TTL_MS, api.validateCities);
  try {
    var cities = cachedCities || await api.fetchCities(uf);
    if (!cachedCities) api.writeCachedValue(store, cacheKey, cities);
    state.dailyCitiesByUf[uf] = cities;
    populateDailyCities(cities, selectedCity, selectedCityId);
    return cities;
  } catch (err) {
    select.innerHTML = '<option value="">Lista indisponível</option>';
    select.disabled = true;
    if (manual) manual.hidden = false;
    setDailyStatus("Não consegui carregar as cidades do IBGE agora. Você pode digitar a cidade abaixo.", true);
    return [];
  }
}
async function loadDailyStates() {
  var api = dailyApi();
  var pref = dailyPreference();
  if (!api) {
    populateDailyStates(FALLBACK_STATES, pref && pref.uf);
    setDailyStatus("O Café do dia está indisponível neste navegador agora.", true);
    return;
  }
  var cachedStates = validDailyCache(api, "dailyStates", DAILY_STATES_TTL_MS, api.validateStates);
  try {
    var states = cachedStates || await api.fetchStates();
    if (!cachedStates) api.writeCachedValue(store, "dailyStates", states);
    populateDailyStates(states, pref && pref.uf);
  } catch (err) {
    populateDailyStates(FALLBACK_STATES, pref && pref.uf);
    setDailyStatus("Não consegui falar com o IBGE agora; deixei a lista de estados pronta para você tentar mesmo assim.", true);
  }
  if (pref) {
    await loadDailyCities(pref.uf, pref.city, pref.cityId);
    var stateName = pref.stateName || selectedDailyStateName();
    await loadDailyCoffee({
      uf: pref.uf, stateName: stateName, city: pref.city, cityId: pref.cityId
    }, true);
  }
}
function selectedDailyStateName() {
  var uf = $("#dailyState") ? $("#dailyState").value : "";
  var found = state.dailyStates.filter(function (item) { return item.sigla === uf; })[0];
  return found ? found.nome : "";
}
function selectedDailyPlace(manualCity) {
  var uf = $("#dailyState") ? $("#dailyState").value : "";
  var citySelect = $("#dailyCity");
  var city = String(manualCity || (citySelect ? citySelect.value : "")).trim();
  var cityId = null;
  if (!manualCity && citySelect && citySelect.selectedOptions && citySelect.selectedOptions[0]) {
    cityId = Number(citySelect.selectedOptions[0].getAttribute("data-city-id")) || null;
  }
  if (!uf || !city) return null;
  return { uf: uf, stateName: selectedDailyStateName(), city: city, cityId: cityId };
}
async function loadDailyHolidays(now) {
  var api = dailyApi();
  if (!api) return [];
  var years = [now.getFullYear()];
  var tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  if (tomorrow.getFullYear() !== now.getFullYear()) years.push(tomorrow.getFullYear());
  var all = [];
  for (var i = 0; i < years.length; i++) {
    var year = years[i];
    var cacheKey = "dailyHolidays:" + year;
    var cachedHolidays = validDailyCache(
      api, cacheKey, DAILY_HOLIDAYS_TTL_MS, api.validateHolidays);
    var holidays = cachedHolidays || await api.fetchHolidays(year);
    if (!cachedHolidays) api.writeCachedValue(store, cacheKey, holidays);
    all = all.concat(holidays);
  }
  return all;
}
async function loadDailyCoffee(place, automatic) {
  var api = dailyApi();
  var form = $("#dailyCoffeeForm");
  var manualBtn = $("#dailyManualCityBtn");
  if (!api || !place) return;
  var seq = ++state.dailyRequestSeq;
  setBusy(form, true);
  if (manualBtn) manualBtn.disabled = true;
  setDailyStatus(automatic
    ? "Atualizando o Café do dia para " + place.city + "…"
    : "Consultando o clima de " + place.city + "…");
  try {
    var weatherCacheKey = "dailyWeather:" + place.uf + ":" +
      place.city.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, "-");
    var cachedWeather = validDailyCache(
      api, weatherCacheKey, DAILY_WEATHER_TTL_MS, function (cached) {
        if (!cached || typeof cached !== "object" || !cached.weather) {
          throw new Error("Cache de clima inválido.");
        }
        return {
          city: String(cached.city || place.city).slice(0, 100),
          stateName: String(cached.stateName || place.stateName || "").slice(0, 100),
          weather: api.validateWeather({ current: {
            temperature_2m: cached.weather.temperature,
            apparent_temperature: cached.weather.apparentTemperature,
            weather_code: cached.weather.weatherCode,
            is_day: cached.weather.isDay ? 1 : 0,
            time: cached.weather.observedAt
          } })
        };
      });
    var weatherPromise = cachedWeather
      ? Promise.resolve(cachedWeather)
      : api.fetchWeatherForCity(place.city, place.stateName);
    var results = await Promise.all([
      weatherPromise,
      loadDailyHolidays(new Date()).catch(function () { return []; })
    ]);
    if (seq !== state.dailyRequestSeq) return;
    var weatherResult = results[0];
    var holidays = results[1];
    if (!cachedWeather) {
      api.writeCachedValue(store, weatherCacheKey, {
        city: weatherResult.city,
        stateName: weatherResult.stateName,
        weather: weatherResult.weather
      });
    }
    var now = new Date();
    var holiday = api.holidayContext(holidays, now);
    var suggestion = api.coffeeSuggestion({
      temperature: weatherResult.weather.temperature,
      apparentTemperature: weatherResult.weather.apparentTemperature,
      weatherCode: weatherResult.weather.weatherCode,
      isDay: weatherResult.weather.isDay,
      date: now,
      holiday: holiday
    });
    state.dailyResult = {
      uf: place.uf,
      stateName: weatherResult.stateName || place.stateName,
      city: weatherResult.city || place.city,
      cityId: place.cityId || null,
      weather: weatherResult.weather,
      holiday: holiday,
      suggestion: suggestion
    };
    saveDailyPreference(state.dailyResult);
    renderDailyResult();
    setDailyStatus("");
  } catch (err) {
    if (seq !== state.dailyRequestSeq) return;
    state.dailyResult = null;
    renderDailyResult();
    var manual = $("#dailyManualCity");
    if (manual) manual.hidden = false;
    setDailyStatus(err && err.code === "city_not_found"
      ? "Não consegui localizar essa cidade com segurança. Confira o estado e tente digitar o nome de novo."
      : "Não consegui consultar o clima agora. Tente de novo em instantes; as receitas continuam aqui embaixo.", true);
  } finally {
    if (seq === state.dailyRequestSeq) {
      setBusy(form, false);
      if (manualBtn) manualBtn.disabled = false;
    }
  }
}
function formatTemperature(value) {
  return Number(value).toLocaleString("pt-BR", {
    minimumFractionDigits: 0, maximumFractionDigits: 1
  }) + " °C";
}
function renderDailyResult() {
  var el = $("#dailyCoffeeResult");
  if (!el) return;
  var result = state.dailyResult;
  if (!result) {
    el.hidden = true;
    el.innerHTML = "";
    return;
  }
  var api = dailyApi();
  var weather = result.weather;
  var suggestion = result.suggestion;
  var recipe = state.recipes.filter(function (item) {
    return item.isOfficial && item.slug === suggestion.slug;
  })[0];
  el.innerHTML =
    '<p class="daily-place">' + esc(result.city) + " · " + esc(result.uf) +
      (suggestion.season ? " · " + esc(suggestion.season) : "") + "</p>" +
    '<p class="daily-weather">' + esc(formatTemperature(weather.temperature)) +
      " · sensação de " + esc(formatTemperature(weather.apparentTemperature)) +
      " · " + esc(api ? api.weatherLabel(weather.weatherCode, weather.isDay) : "") + "</p>" +
    '<p class="daily-suggestion"><strong>' + esc(suggestion.title) + ".</strong> " +
      esc(suggestion.phrase) + "</p>" +
    (suggestion.holidayPhrase
      ? '<p class="daily-holiday">' + esc(suggestion.holidayPhrase) + "</p>" : "") +
    (recipe
      ? '<button class="ghost-btn" type="button" data-daily-recipe="' + esc(recipe.id) +
        '">Ver a receita</button>'
      : "");
  el.hidden = false;
  var button = el.querySelector("[data-daily-recipe]");
  if (button) {
    button.addEventListener("click", function () {
      openRecipe(button.getAttribute("data-daily-recipe"));
    });
  }
}
function initDailyCoffee() {
  var form = $("#dailyCoffeeForm");
  var stateSelect = $("#dailyState");
  var manualBtn = $("#dailyManualCityBtn");
  if (!form || !stateSelect) return;
  stateSelect.addEventListener("change", function () {
    state.dailyResult = null;
    renderDailyResult();
    var manual = $("#dailyManualCity");
    if (manual) manual.hidden = true;
    if (!stateSelect.value) {
      var citySelect = $("#dailyCity");
      citySelect.innerHTML = '<option value="">Escolha o estado primeiro</option>';
      citySelect.disabled = true;
      setDailyStatus("Escolha estado e cidade para ver a sugestão.");
      return;
    }
    setDailyStatus("Carregando cidades…");
    loadDailyCities(stateSelect.value).then(function (cities) {
      if (cities.length) setDailyStatus("Agora escolha a cidade.");
    });
  });
  form.addEventListener("submit", function (ev) {
    ev.preventDefault();
    var place = selectedDailyPlace();
    if (!place) {
      setDailyStatus("Escolha estado e cidade para ver a sugestão.", true);
      return;
    }
    loadDailyCoffee(place, false);
  });
  if (manualBtn) {
    manualBtn.addEventListener("click", function () {
      var input = $("#dailyManualCityInput");
      var place = selectedDailyPlace(input ? input.value : "");
      if (!place) {
        setDailyStatus("Escolha o estado e digite a cidade para continuar.", true);
        if (input) input.focus();
        return;
      }
      loadDailyCoffee(place, false);
    });
  }
  loadDailyStates();
}

/* ---------- Leitura de dados ---------- */
var OFFICIAL_ORDER = ["espresso", "cappuccino", "latte", "v60", "prensa", "moka", "cold-brew"];
function mapRecipe(row, profilesById) {
  var author = row.author_id ? profilesById[row.author_id] : null;
  return {
    id: row.id,
    slug: row.slug || "",
    isOfficial: !!row.is_official,
    authorId: row.author_id || null,
    authorName: author ? (author.display_name || "") : "",
    authorType: author ? author.profile_type : "",
    title: row.title || "",
    method: row.method || "",
    time: row.prep_time || "",
    difficulty: row.difficulty || "",
    description: row.description || "",
    ingredients: Array.isArray(row.ingredients) ? row.ingredients : [],
    steps: Array.isArray(row.steps) ? row.steps : [],
    imagePath: row.image_path || "",
    createdAt: row.created_at || ""
  };
}
var PHOTO_BUCKET = "fotos";
var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isOwnPhotoPath(path, ownerId) {
  if (!path || !ownerId || !UUID_RE.test(ownerId)) return false;
  var prefix = ownerId + "/";
  if (path.indexOf(prefix) !== 0) return false;
  var file = path.slice(prefix.length);
  return /^[A-Za-z0-9][A-Za-z0-9_-]*(\.[A-Za-z0-9_-]+)*\.(jpg|jpeg|png|webp)$/i.test(file);
}
function photoUrl(path, ownerId) {
  // Conteúdo de usuário nunca vira URL externa: só caminho próprio
  // <uid>/arquivo.(jpg|jpeg|png|webp) dentro do bucket fotos.
  var owner = ownerId || String(path || "").split("/")[0];
  if (!isOwnPhotoPath(path, owner) || !db) return "";
  var res = db.storage.from(PHOTO_BUCKET).getPublicUrl(path);
  return (res && res.data && res.data.publicUrl) || "";
}
function recipeImage(r) {
  if (r.isOfficial) {
    // Foto oficial é só o arquivo local do slug conhecido.
    return r.slug && OFFICIAL_ORDER.indexOf(r.slug) !== -1
      ? "assets/recipes/" + r.slug + ".jpg" : "";
  }
  return r.imagePath ? photoUrl(r.imagePath, r.authorId) : "";
}
function sortRecipes(list) {
  return list.slice().sort(function (a, b) {
    if (a.isOfficial !== b.isOfficial) return a.isOfficial ? -1 : 1;
    if (a.isOfficial) {
      var ia = OFFICIAL_ORDER.indexOf(a.slug), ib = OFFICIAL_ORDER.indexOf(b.slug);
      if (ia !== -1 || ib !== -1) return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    }
    return a.createdAt < b.createdAt ? 1 : -1; // publicadas: mais recentes primeiro
  });
}

async function loadPublicData() {
  state.loadingRecipes = true;
  state.recipesError = "";
  renderRecipes();
  if (!db) {
    state.loadingRecipes = false;
    state.recipesError = dbError;
    renderRecipes();
    return;
  }
  try {
    var results = await Promise.all([
      db.from("recipes").select("*"),
      db.from("opinions").select("*").order("created_at", { ascending: false }),
      db.from("profiles").select("id, display_name, profile_type")
    ]);
    var recipesRes = results[0], opinionsRes = results[1], profilesRes = results[2];
    if (recipesRes.error) throw recipesRes.error;
    if (opinionsRes.error) throw opinionsRes.error;
    if (profilesRes.error) throw profilesRes.error;

    var profilesById = {};
    (profilesRes.data || []).forEach(function (p) { profilesById[p.id] = p; });

    state.recipes = sortRecipes((recipesRes.data || []).map(function (r) {
      return mapRecipe(r, profilesById);
    }));

    state.opinions = {};
    (opinionsRes.data || []).forEach(function (o) {
      var author = profilesById[o.author_id];
      if (!state.opinions[o.recipe_id]) state.opinions[o.recipe_id] = [];
      state.opinions[o.recipe_id].push({
        id: o.id,
        authorId: o.author_id,
        name: author ? (author.display_name || "") : "",
        rating: o.rating,
        comment: o.comment,
        createdAt: o.created_at
      });
    });
  } catch (err) {
    state.recipesError = friendlyError(err,
      "Não consegui carregar as receitas do banco de dados. Verifique sua conexão e recarregue a página.");
  } finally {
    state.loadingRecipes = false;
    renderRecipes();
    renderDailyResult();
    if (state.currentRecipeId && $("#view-detail").classList.contains("active")) {
      openRecipe(state.currentRecipeId, true);
    }
  }
}

async function loadPrivateData() {
  state.favorites = [];
  state.journey = [];
  state.profile = null;
  if (!db || !state.user || state.passwordRecovery) { renderAll(); return; }
  try {
    var results = await Promise.all([
      db.from("profiles").select("*").eq("id", state.user.id).maybeSingle(),
      db.from("favorites").select("recipe_id").eq("user_id", state.user.id),
      db.from("journey_entries").select("*").eq("user_id", state.user.id)
        .order("entry_date", { ascending: false })
    ]);
    if (results[0].error) throw results[0].error;
    if (results[1].error) throw results[1].error;
    if (results[2].error) throw results[2].error;
    state.profile = results[0].data || null;
    state.favorites = (results[1].data || []).map(function (f) { return f.recipe_id; });
    state.journey = (results[2].data || []).map(function (j) {
      return { id: j.id, date: j.entry_date, title: j.title, description: j.description || "" };
    });
  } catch (err) {
    toast(friendlyError(err, "Não consegui carregar seus dados. Recarregue a página para tentar de novo."));
  }
  renderAll();
}

function renderAll() {
  renderAuthState();
  fillProfile();
  renderRecipes();
  renderJourney();
  renderCantinho();
}

/* ---------- Autenticação ---------- */
function renderAuthState() {
  var logged = !!state.user;
  var recovery = !!state.passwordRecovery;
  var name = displayName();
  $("#authStatus").textContent = recovery
    ? "Recuperação de senha em andamento."
    : logged
      ? "Logado como " + (name || state.user.email || "você") + "."
      : "Você está navegando como visitante.";
  $("#authNavBtn").textContent = recovery
    ? "Concluir troca de senha"
    : logged ? "Minha conta" : "Entrar / criar conta";
  $all(".nav-btn").forEach(function (b) {
    b.disabled = recovery && b.getAttribute("data-view") !== "profile";
  });

  // Na recuperação de senha existe uma sessão temporária, mas a tela
  // certa é a de criar nova senha — não a conta/perfil normais.
  $("#authCard").hidden = logged && !recovery;
  $("#accountCard").hidden = !logged || recovery;
  $("#profileForm").hidden = !logged || recovery;
  if (recovery) {
    $("#profileIntro").textContent =
      "Você abriu o link de recuperação de senha. Crie uma nova senha para voltar a entrar.";
  } else if (logged) {
    $("#accountInfo").textContent =
      "Logado como " + (name ? name + " (" + state.user.email + ")" : state.user.email) +
      (state.profile ? " — " + profileTypeLabel(state.profile.profile_type) + "." : ".");
    $("#profileIntro").textContent =
      "Seu perfil público: nome, tipo e bio aparecem nas suas receitas e opiniões. Barista e consumidor têm as mesmas permissões.";
  } else {
    $("#profileIntro").textContent =
      "Entre ou crie sua conta para publicar receitas, opinar, favoritar e registrar sua trajetória. Barista e consumidor têm as mesmas permissões.";
  }

  $("#publishGate").hidden = logged || recovery;
  $("#publishForm").hidden = !logged || recovery;
  $("#journeyGate").hidden = logged || recovery;
  $("#journeyForm").hidden = !logged || recovery;
  $("#emptyTimeline").hidden = !logged || recovery || state.journey.length > 0;
  $("#timeline").hidden = !logged || recovery;

  // "Publicar receita" e "Minha trajetória" só existem para quem tem
  // perfil e não está numa sessão temporária de recuperação.
  $all("[data-auth-only]").forEach(function (b) { b.hidden = !logged || recovery; });
  var gate = $("#cantinhoGate"), cform = $("#cantinhoForm");
  if (gate) gate.hidden = logged || recovery;
  if (cform) cform.hidden = !logged || recovery;
  if (recovery && currentViewName() !== "profile") showView("profile");
  else if (!logged && (currentViewName() === "publish" || currentViewName() === "journey")) {
    showView("home");
  }
}

var lastUserId = undefined;
async function handleSession(session) {
  var user = session ? session.user : null;
  var userId = user ? user.id : null;
  state.user = user;
  if (!user) {
    state.passwordRecovery = false;
    state.recoveryUserId = null;
  } else if (state.passwordRecovery && state.recoveryUserId &&
             state.recoveryUserId !== userId) {
    // Sessão normal de outra pessoa não herda o estado de recuperação.
    state.passwordRecovery = false;
    state.recoveryUserId = null;
  }
  if (userId === lastUserId) { renderAuthState(); return; }
  lastUserId = userId;
  await loadPrivateData();
}

function enterPasswordRecovery(session) {
  var user = session && session.user ? session.user : state.user;
  if (!user) return false;
  state.user = user;
  state.passwordRecovery = true;
  state.recoveryUserId = user.id;
  showAuthPanel("newPassword", true);
  renderAuthState();
  showView("profile");
  setStatus("#authMessage", "Link de recuperação reconhecido. Crie sua nova senha abaixo.");
  var input = $("#newPasswordForm input[name=password]");
  if (input) setTimeout(function () { input.focus(); }, 80);
  return true;
}

async function initAuth() {
  if (!db) {
    if (initialAuthReturn.type === "recovery") {
      state.passwordRecovery = false;
      state.recoveryUserId = null;
      showAuthPanel(PASSWORD_RECOVERY_ENABLED ? "recovery" : "login", true);
      showView("profile");
      setStatus("#authMessage", dbError, true);
    }
    renderAuthState();
    return;
  }
  db.auth.onAuthStateChange(function (event, session) {
    // setTimeout: não chamar o Supabase direto dentro do callback.
    setTimeout(function () {
      if (event === "PASSWORD_RECOVERY") {
        if (enterPasswordRecovery(session)) handleSession(session);
        return;
      }
      handleSession(session);
    }, 0);
  });
  try {
    var res = await db.auth.getSession();
    if (res.error) throw res.error;
    await handleSession(res.data.session);
    if (initialAuthReturn.type === "recovery") {
      if (res.data.session) {
        enterPasswordRecovery(res.data.session);
      } else {
        state.passwordRecovery = false;
        state.recoveryUserId = null;
        showAuthPanel(PASSWORD_RECOVERY_ENABLED ? "recovery" : "login", true);
        showView("profile");
        setStatus("#authMessage", PASSWORD_RECOVERY_ENABLED
          ? "Esse link de recuperação expirou ou já foi usado. Peça um novo link abaixo."
          : "Esse link de recuperação não está mais válido e a recuperação por e-mail ainda não está ativa.", true);
        cleanAuthUrl();
        renderAuthState();
      }
    } else if (initialAuthReturn.error || initialAuthReturn.errorCode) {
      showAuthPanel("login", true);
      showView("profile");
      setStatus("#authMessage", friendlyError({
        message: initialAuthReturn.errorDescription || initialAuthReturn.error,
        code: initialAuthReturn.errorCode
      }, "Esse link não funcionou. Peça um novo link e tente de novo."), true);
      cleanAuthUrl();
    } else if (initialAuthReturn.type === "signup" && res.data.session) {
      showView("profile");
      toast("E-mail confirmado! Você já está logado.");
      cleanAuthUrl();
    }
  } catch (err) {
    if (initialAuthReturn.type === "recovery") {
      state.passwordRecovery = false;
      state.recoveryUserId = null;
      showAuthPanel(PASSWORD_RECOVERY_ENABLED ? "recovery" : "login", true);
      showView("profile");
      setStatus("#authMessage",
        friendlyError(err, PASSWORD_RECOVERY_ENABLED
          ? "Esse link de recuperação não funcionou. Peça um novo link abaixo."
          : "Esse link de recuperação não funcionou e a recuperação por e-mail ainda não está ativa."), true);
      cleanAuthUrl();
    }
    renderAuthState();
  }
}

var AUTH_PANELS = {
  login: "#loginForm",
  signup: "#signupForm",
  recovery: "#recoveryForm",
  resend: "#resendForm",
  newPassword: "#newPasswordForm"
};
function prefillAuthEmail(email) {
  var value = String(email || "").trim();
  if (!value) return;
  ["#loginForm", "#signupForm", "#recoveryForm", "#resendForm"].forEach(function (sel) {
    var form = $(sel);
    if (form && form.email && !form.email.value) form.email.value = value;
  });
}
function currentAuthEmail() {
  var selectors = ["#loginForm", "#signupForm", "#resendForm", "#recoveryForm"];
  for (var i = 0; i < selectors.length; i++) {
    var form = $(selectors[i]);
    if (form && form.email && form.email.value.trim()) return form.email.value.trim();
  }
  return "";
}
function applyAuthFeatureVisibility() {
  $all('[data-auth-feature="recovery"]').forEach(function (b) {
    b.hidden = !PASSWORD_RECOVERY_ENABLED;
  });
  $all('[data-auth-feature="resend"]').forEach(function (b) {
    b.hidden = !EMAIL_CONFIRMATION_ENABLED;
  });
  var hint = $("#signupEmailHint");
  if (hint) {
    hint.textContent = EMAIL_CONFIRMATION_ENABLED
      ? "Depois de criar a conta, confirme seu e-mail pelo link que enviaremos antes de entrar."
      : "Ao criar a conta, você já entra direto. A confirmação por e-mail ainda não está ativa.";
  }
}
function setAuthPanelDisabled(which, disabled) {
  var form = $(AUTH_PANELS[which]);
  if (!form) return;
  $all("input, select, textarea, button[type=submit]").forEach(function (el) {
    if (form.contains(el)) el.disabled = !!disabled;
  });
  var notice = which === "recovery" ? $("#recoveryDisabledNotice")
    : which === "resend" ? $("#resendDisabledNotice") : null;
  if (notice) notice.hidden = !disabled;
  var intro = which === "recovery" ? $("#recoveryIntro")
    : which === "resend" ? $("#resendIntro") : null;
  if (intro) intro.hidden = !!disabled;
}
function showAuthPanel(which, keepMessage) {
  if (!AUTH_PANELS[which]) which = "login";
  if (which === "newPassword" && !state.passwordRecovery &&
      initialAuthReturn.type !== "recovery") {
    which = "login";
    if (!keepMessage) {
      setTimeout(function () {
        setStatus("#authMessage", "Para trocar a senha, abra um link válido de recuperação.", true);
      }, 0);
    }
  }
  prefillAuthEmail(currentAuthEmail());
  state.authPanel = which;
  Object.keys(AUTH_PANELS).forEach(function (key) {
    var form = $(AUTH_PANELS[key]);
    if (form) form.hidden = key !== which;
  });
  $all("[data-auth-tab]").forEach(function (b) {
    var tab = b.getAttribute("data-auth-tab");
    var selected = tab === which;
    b.classList.toggle("active", selected);
    b.setAttribute("aria-selected", selected ? "true" : "false");
    b.tabIndex = selected ? 0 : -1;
  });
  var tabs = $(".auth-tabs");
  if (tabs) tabs.hidden = which !== "login" && which !== "signup";
  setAuthPanelDisabled("recovery", !PASSWORD_RECOVERY_ENABLED);
  setAuthPanelDisabled("resend", !EMAIL_CONFIRMATION_ENABLED);
  if (!keepMessage) setStatus("#authMessage", "");
  if ((which !== "recovery" || PASSWORD_RECOVERY_ENABLED) &&
      (which !== "resend" || EMAIL_CONFIRMATION_ENABLED)) {
    ensureTurnstile(which);
  }
  var form = $(AUTH_PANELS[which]);
  var first = form && form.querySelector(
    "input:not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled)");
  if (first && which !== "login") setTimeout(function () { first.focus(); }, 60);
}
function switchAuthTab(which) { showAuthPanel(which); }

async function onLogin(ev) {
  ev.preventDefault();
  if (!db) { setStatus("#authMessage", dbError, true); return; }
  var f = ev.target;
  if (!isValidEmail(f.email.value)) {
    setStatus("#authMessage", INVALID_EMAIL_MESSAGE, true);
    f.email.focus();
    return;
  }
  var captchaToken = "";
  try { captchaToken = captchaTokenFor("login"); }
  catch (err) { setStatus("#authMessage", err.message, true); return; }
  setBusy(f, true); setStatus("#authMessage", "Entrando…");
  try {
    var credentials = {
      email: f.email.value.trim(),
      password: f.password.value
    };
    if (captchaToken) credentials.options = { captchaToken: captchaToken };
    var res = await db.auth.signInWithPassword(credentials);
    if (res.error) throw res.error;
    f.reset();
    setStatus("#authMessage", "");
    toast("Bem-vindo de volta ao Coffee Hub!");
    showView("home");
  } catch (err) {
    var email = f.email.value.trim();
    var notConfirmed = /email not confirmed|email_not_confirmed/i.test(
      ((err && err.message) || "") + " " + ((err && err.code) || ""));
    setStatus("#authMessage", friendlyError(err, "Não consegui entrar. Confira e-mail e senha e tente de novo."), true);
    if (notConfirmed && EMAIL_CONFIRMATION_ENABLED) {
      prefillAuthEmail(email);
      showAuthPanel("resend", true);
      var resendEmail = $("#resendForm input[name=email]");
      if (resendEmail) resendEmail.value = email;
    }
  } finally {
    setBusy(f, false);
    resetTurnstile("login");
  }
}

async function onSignup(ev) {
  ev.preventDefault();
  if (!db) { setStatus("#authMessage", dbError, true); return; }
  var f = ev.target;
  if (!isValidEmail(f.email.value)) {
    setStatus("#authMessage", INVALID_EMAIL_MESSAGE, true);
    f.email.focus();
    return;
  }
  var badPassword = passwordProblem(f.password.value);
  if (badPassword) {
    setStatus("#authMessage", badPassword, true);
    f.password.focus();
    return;
  }
  var badName = offensiveIn([f.name.value]);
  if (badName) { setStatus("#authMessage", badName, true); return; }
  var captchaToken = "";
  try { captchaToken = captchaTokenFor("signup"); }
  catch (err) { setStatus("#authMessage", err.message, true); return; }
  var email = f.email.value.trim();
  var passwordSafety = { status: "unavailable" };
  var resetCaptcha = true;
  setBusy(f, true); setStatus("#authMessage", "Conferindo a segurança da senha…");
  try {
    passwordSafety = await checkPasswordSafety(f.password.value);
    if (passwordSafety.status === "pwned") {
      resetCaptcha = false;
      setStatus("#authMessage", PWNED_PASSWORD_MESSAGE, true);
      f.password.focus();
      return;
    }
    setStatus("#authMessage", "Criando sua conta…");
    var options = {
      data: {
        display_name: f.name.value.trim(),
        profile_type: f.type.value
      },
      emailRedirectTo: authRedirectUrl()
    };
    if (captchaToken) options.captchaToken = captchaToken;
    var res = await db.auth.signUp({
      email: email,
      password: f.password.value,
      options: options
    });
    if (res.error) throw res.error;
    if (res.data.session) {
      f.reset();
      setStatus("#authMessage", "");
      toast(passwordSafety.status === "unavailable"
        ? "Conta criada! Bem-vindo ao Coffee Hub. " + PWNED_UNAVAILABLE_NOTE
        : "Conta criada! Bem-vindo ao Coffee Hub.");
      showView("home");
    } else if (EMAIL_CONFIRMATION_ENABLED) {
      // Confirmação ligada: ainda NÃO está logado. Deixa o reenvio
      // aberto e preenchido para o caso de o link não chegar.
      f.reset();
      showAuthPanel("resend", true);
      var resendEmail = $("#resendForm input[name=email]");
      if (resendEmail) resendEmail.value = email;
      setStatus("#authMessage",
        "Conta criada! Enviamos um e-mail de confirmação para " + email +
        ". Abra a mensagem, confirme seu e-mail e depois entre aqui. " +
        "Se não chegar, confira o spam ou peça um novo link abaixo." +
        (passwordSafety.status === "unavailable" ? " " + PWNED_UNAVAILABLE_NOTE : ""));
      toast("Confirme seu e-mail para entrar.");
    } else {
      // Sem sessão mas também sem confirmação ativa: não prometer
      // e-mail nenhum. Orienta entrar e expõe a inconsistência.
      f.reset();
      showAuthPanel("login", true);
      prefillAuthEmail(email);
      setStatus("#authMessage",
        "Conta criada, mas a sessão não começou automaticamente. Entre com seu e-mail e senha; nenhum e-mail de confirmação foi enviado." +
        (passwordSafety.status === "unavailable" ? " " + PWNED_UNAVAILABLE_NOTE : ""), true);
    }
  } catch (err) {
    setStatus("#authMessage", friendlyError(err, "Não consegui criar sua conta. Tente de novo em instantes."), true);
  } finally {
    setBusy(f, false);
    if (resetCaptcha) resetTurnstile("signup");
  }
}

function isAccountExistenceError(err) {
  var all = ((err && err.message) || "") + " " + ((err && err.code) || "");
  return /user not found|no user|not found|already confirmed|email.*already.*confirm/i.test(all);
}

async function onResendConfirmation(ev) {
  ev.preventDefault();
  if (!EMAIL_CONFIRMATION_ENABLED) {
    showAuthPanel("resend", true);
    setStatus("#authMessage", "Confirmação de e-mail ainda não está ativa, então não há link para reenviar.", true);
    return;
  }
  if (!db) { setStatus("#authMessage", dbError, true); return; }
  var f = ev.target;
  if (!isValidEmail(f.email.value)) {
    setStatus("#authMessage", INVALID_EMAIL_MESSAGE, true);
    f.email.focus();
    return;
  }
  var captchaToken = "";
  try { captchaToken = captchaTokenFor("resend"); }
  catch (err) { setStatus("#authMessage", err.message, true); return; }
  setBusy(f, true); setStatus("#authMessage", "Pedindo um novo link de confirmação…");
  try {
    var options = { emailRedirectTo: authRedirectUrl() };
    if (captchaToken) options.captchaToken = captchaToken;
    var res = await db.auth.resend({
      type: "signup",
      email: f.email.value.trim(),
      options: options
    });
    if (res.error) throw res.error;
    setStatus("#authMessage",
      "Se houver uma conta aguardando confirmação com esse e-mail, enviamos um novo link. Confira sua caixa de entrada e o spam.");
  } catch (err) {
    if (isAccountExistenceError(err)) {
      setStatus("#authMessage",
        "Se houver uma conta aguardando confirmação com esse e-mail, enviamos um novo link. Confira sua caixa de entrada e o spam.");
    } else {
      setStatus("#authMessage",
        friendlyError(err, "Não consegui pedir um novo link agora. Tente de novo em alguns minutos."), true);
    }
  } finally {
    setBusy(f, false);
    resetTurnstile("resend");
  }
}

async function onPasswordRecoveryRequest(ev) {
  ev.preventDefault();
  if (!PASSWORD_RECOVERY_ENABLED) {
    showAuthPanel("recovery", true);
    setStatus("#authMessage", "Recuperação de senha por e-mail ainda não está ativa.", true);
    return;
  }
  if (!db) { setStatus("#authMessage", dbError, true); return; }
  var f = ev.target;
  if (!isValidEmail(f.email.value)) {
    setStatus("#authMessage", INVALID_EMAIL_MESSAGE, true);
    f.email.focus();
    return;
  }
  var captchaToken = "";
  try { captchaToken = captchaTokenFor("recovery"); }
  catch (err) { setStatus("#authMessage", err.message, true); return; }
  setBusy(f, true); setStatus("#authMessage", "Pedindo o link de recuperação…");
  try {
    var options = { redirectTo: authRedirectUrl() };
    if (captchaToken) options.captchaToken = captchaToken;
    var res = await db.auth.resetPasswordForEmail(f.email.value.trim(), options);
    if (res.error) throw res.error;
    setStatus("#authMessage",
      "Se houver uma conta com esse e-mail, enviamos um link para criar uma nova senha. Confira sua caixa de entrada e o spam.");
  } catch (err) {
    if (isAccountExistenceError(err)) {
      setStatus("#authMessage",
        "Se houver uma conta com esse e-mail, enviamos um link para criar uma nova senha. Confira sua caixa de entrada e o spam.");
    } else {
      setStatus("#authMessage",
        friendlyError(err, "Não consegui pedir o link de recuperação agora. Tente de novo em alguns minutos."), true);
    }
  } finally {
    setBusy(f, false);
    resetTurnstile("recovery");
  }
}

async function onNewPassword(ev) {
  ev.preventDefault();
  if (!state.passwordRecovery || !state.user ||
      state.recoveryUserId !== state.user.id) {
    setStatus("#authMessage", "Esse link de recuperação não está válido nesta sessão. Entre normalmente ou peça um novo link quando a recuperação estiver ativa.", true);
    showAuthPanel("login", true);
    return;
  }
  if (!db) { setStatus("#authMessage", dbError, true); return; }
  var f = ev.target;
  var badPassword = passwordProblem(f.password.value);
  if (badPassword) {
    setStatus("#authMessage", badPassword, true);
    f.password.focus();
    return;
  }
  if (f.password.value !== f.passwordConfirm.value) {
    setStatus("#authMessage", "As senhas não conferem. Digite a mesma senha nos dois campos.", true);
    f.passwordConfirm.focus();
    return;
  }
  var passwordSafety = { status: "unavailable" };
  setBusy(f, true); setStatus("#authMessage", "Conferindo a segurança da nova senha…");
  try {
    passwordSafety = await checkPasswordSafety(f.password.value);
    if (passwordSafety.status === "pwned") {
      setStatus("#authMessage", PWNED_PASSWORD_MESSAGE, true);
      f.password.focus();
      return;
    }
    setStatus("#authMessage", "Salvando sua nova senha…");
    var res = await db.auth.updateUser({ password: f.password.value });
    if (res.error) throw res.error;
    f.reset();
    state.passwordRecovery = false;
    state.recoveryUserId = null;
    cleanAuthUrl();
    // Encerra a sessão temporária do link: a pessoa entra de novo já
    // com a senha nova, sem deixar sessão de recuperação aberta.
    try { await db.auth.signOut(); } catch (e) { /* senha já foi trocada */ }
    state.user = null;
    lastUserId = null;
    showAuthPanel("login", true);
    renderAuthState();
    setStatus("#authMessage", "Senha alterada! Entre agora com sua nova senha." +
      (passwordSafety.status === "unavailable" ? " " + PWNED_UNAVAILABLE_NOTE : ""));
    toast("Nova senha salva.");
    var email = $("#loginForm input[name=email]");
    if (email) setTimeout(function () { email.focus(); }, 60);
  } catch (err) {
    setStatus("#authMessage",
      friendlyError(err, PASSWORD_RECOVERY_ENABLED
        ? "Não consegui salvar a nova senha. Peça um novo link de recuperação e tente de novo."
        : "Não consegui salvar a nova senha. Abra o link de recuperação de novo e tente outra vez."), true);
  } finally { setBusy(f, false); }
}

async function onCancelRecovery() {
  if (!state.passwordRecovery) {
    showAuthPanel("login", true);
    return;
  }
  var recoveryUserId = state.recoveryUserId;
  var shouldSignOut = !!(db && state.user && recoveryUserId === state.user.id);
  state.passwordRecovery = false;
  state.recoveryUserId = null;
  cleanAuthUrl();
  if (shouldSignOut) {
    try { await db.auth.signOut(); } catch (e) { /* volta para a tela de login mesmo assim */ }
    state.user = null;
    lastUserId = null;
  }
  showAuthPanel("login", true);
  renderAuthState();
  setStatus("#authMessage", PASSWORD_RECOVERY_ENABLED
    ? "Recuperação cancelada. Se precisar, peça um novo link em “Esqueci minha senha”."
    : "Recuperação cancelada.");
}

async function onLogout() {
  if (state.passwordRecovery) { await onCancelRecovery(); return; }
  if (!db) return;
  try {
    var res = await db.auth.signOut();
    if (res.error) throw res.error;
    toast("Você saiu da conta. Até logo!");
    showView("home");
  } catch (err) {
    toast(friendlyError(err, "Não consegui sair da conta. Tente de novo."));
  }
}

/* ---------- Receitas ---------- */
function findRecipe(id) {
  for (var i = 0; i < state.recipes.length; i++) {
    if (state.recipes[i].id === id) return state.recipes[i];
  }
  return null;
}
function isFavorite(id) { return state.favorites.indexOf(id) !== -1; }
function averageRating(id) {
  var list = state.opinions[id] || [];
  if (!list.length) return null;
  var sum = 0; list.forEach(function (o) { sum += o.rating; });
  return (sum / list.length).toFixed(1).replace(".", ",");
}
function authorLine(r) {
  if (r.isOfficial) return "Receita clássica do Coffee Hub";
  if (r.authorName) return "por " + r.authorName + " (" + profileTypeLabel(r.authorType) + ")";
  return "publicada pela comunidade";
}

var animateRecipes = false;
function renderRecipes() {
  var statusEl = $("#recipesStatus");
  if (state.loadingRecipes) {
    statusEl.textContent = "Carregando receitas…";
    statusEl.hidden = false;
    statusEl.classList.remove("error");
  } else if (state.recipesError) {
    statusEl.textContent = state.recipesError;
    statusEl.hidden = false;
    statusEl.classList.add("error");
  } else {
    statusEl.hidden = true;
  }

  var q = $("#search").value.trim().toLowerCase();
  var onlyFav = $("#onlyFavorites").checked;
  var list = state.recipes.filter(function (r) {
    if (onlyFav && !isFavorite(r.id)) return false;
    if (!q) return true;
    return (r.title + " " + r.method + " " + r.authorName).toLowerCase().indexOf(q) !== -1;
  });

  var empty = $("#emptyRecipes");
  empty.hidden = state.loadingRecipes || !!state.recipesError || list.length > 0;
  if (!empty.hidden) {
    empty.textContent = onlyFav && !state.user
      ? "Favoritos são da sua conta: entre para ver os seus."
      : onlyFav
        ? "Você ainda não favoritou nenhuma receita."
        : "Nenhuma receita encontrada por aqui.";
  }

  $("#recipeGrid").classList.toggle("animate", animateRecipes);
  animateRecipes = false;
  $("#recipeGrid").innerHTML = list.map(function (r, i) {
    var avg = averageRating(r.id);
    var img = recipeImage(r);
    return '<button type="button" class="recipe-card" style="--i:' + Math.min(i, 8) +
      '" data-recipe="' + esc(r.id) + '">' +
      '<div class="recipe-art' + (img ? " has-photo" : "") + '" aria-hidden="true">' +
      esc(r.title.charAt(0)) +
      (img ? '<img src="' + esc(img) + '" alt="" loading="lazy" onerror="this.remove()">' : "") +
      "</div>" +
      '<div class="recipe-body"><h3>' + esc(r.title) + "</h3><p>" + esc(r.description) + "</p>" +
      '<p class="author-line">' + esc(authorLine(r)) + "</p>" +
      '<div class="meta"><span class="tag">' + esc(r.method) + '</span>' +
      (r.time ? '<span class="tag">' + esc(r.time) + "</span>" : "") +
      '<span class="tag">' + esc(r.difficulty) + "</span>" +
      (avg ? '<span class="tag">★ ' + avg + "</span>" : "") +
      (isFavorite(r.id) ? '<span class="fav">♥ favorito</span>' : "") +
      "</div></div></button>";
  }).join("");
  $all("[data-recipe]").forEach(function (card) {
    card.addEventListener("click", function () { openRecipe(card.getAttribute("data-recipe")); });
  });

  var name = displayName();
  $("#greeting").textContent = state.user
    ? "Olá" + (name ? ", " + name : "") + "! Explore as receitas clássicas e as da comunidade — e publique a sua."
    : "Explore as receitas clássicas e as publicadas pela comunidade. Entre para publicar, opinar e favoritar.";
}

function starsText(n) {
  var s = ""; for (var i = 1; i <= 5; i++) s += i <= n ? "★" : "☆"; return s;
}
function myOpinion(recipeId) {
  if (!state.user) return null;
  var list = state.opinions[recipeId] || [];
  for (var i = 0; i < list.length; i++) {
    if (list[i].authorId === state.user.id) return list[i];
  }
  return null;
}

function openRecipe(id, keepRating) {
  var r = findRecipe(id); if (!r) return;
  state.currentRecipeId = id;
  var mine = myOpinion(id);
  if (!keepRating) state.pendingRating = mine ? mine.rating : 5;
  var opinions = state.opinions[id] || [];
  var avg = averageRating(id);

  var opinionBlock;
  if (state.passwordRecovery) {
    opinionBlock =
      '<div class="notice" style="margin-top:16px"><p>Conclua ou cancele a troca de senha para continuar.</p>' +
      '<button class="primary-btn" type="button" data-go-auth>Voltar à troca de senha</button></div>';
  } else if (state.user) {
    opinionBlock =
      '<form id="opinionForm" class="form" style="margin-top:16px">' +
      "<label>" + (mine ? "Sua nota (você pode atualizar sua opinião)" : "Sua nota") + "</label>" +
      '<div class="stars-input" id="starsInput">' +
      [1, 2, 3, 4, 5].map(function (n) {
        return '<button type="button" data-star="' + n + '" aria-label="' + n + ' de 5" aria-pressed="false">★</button>';
      }).join("") + "</div>" +
      '<label>Sua opinião<textarea name="comment" rows="2" maxlength="400" required placeholder="O que achou dessa receita?">' +
      esc(mine ? mine.comment : "") + "</textarea></label>" +
      '<button class="primary-btn" type="submit">' +
      (mine ? "Atualizar opinião" : "Enviar opinião") + "</button>" +
      '<p id="opinionStatus" class="status" role="status" hidden></p></form>';
  } else {
    opinionBlock =
      '<div class="notice" style="margin-top:16px"><p>Para opinar nesta receita, você precisa estar logado.</p>' +
      '<button class="primary-btn" type="button" data-go-auth>Entrar / criar conta</button></div>';
  }

  var detailImg = recipeImage(r);
  $("#recipeDetail").innerHTML =
    (detailImg
      ? '<figure class="detail-photo"><img src="' + esc(detailImg) +
        '" alt="Foto da receita ' + esc(r.title) + '" onerror="this.parentNode.remove()"></figure>'
      : "") +
    '<div class="detail-head"><h1>' + esc(r.title) + "</h1><p>" + esc(r.description) + "</p>" +
    '<p class="author-line">' + esc(authorLine(r)) + "</p>" +
    '<div class="meta"><span class="tag">' + esc(r.method) + "</span>" +
    (r.time ? '<span class="tag">' + esc(r.time) + "</span>" : "") +
    '<span class="tag">' + esc(r.difficulty) + "</span>" +
    (avg ? '<span class="tag">★ ' + avg + " (" + opinions.length +
      (opinions.length === 1 ? " opinião" : " opiniões") + ")</span>" : "") +
    "</div>" +
    '<p><button type="button" class="ghost-btn" id="favBtn">' +
    (isFavorite(id) ? "♥ Remover dos favoritos" : "♡ Adicionar aos favoritos") + "</button></p></div>" +
    '<div class="detail-grid">' +
    '<div class="card"><h2>Ingredientes e proporções</h2><ul>' +
    r.ingredients.map(function (i) { return "<li>" + esc(i) + "</li>"; }).join("") + "</ul></div>" +
    '<div class="card"><h2>Passo a passo</h2><ol>' +
    r.steps.map(function (s) { return "<li>" + esc(s) + "</li>"; }).join("") + "</ol></div></div>" +
    '<div class="card opinions"><h2>Opiniões</h2>' +
    (opinions.length ? opinions.map(function (o) {
      return '<div class="opinion"><strong>' + esc(o.name || "Anônimo") + '</strong>' +
        '<span class="stars">' + starsText(o.rating) + "</span><p>" + esc(o.comment) + "</p></div>";
    }).join("") : "<p>Ainda ninguém opinou. Seja a primeira pessoa!</p>") +
    opinionBlock + "</div>";

  $all("[data-go-auth]").forEach(function (b) { b.addEventListener("click", goAuth); });

  function paintStars() {
    $all("#starsInput button").forEach(function (b) {
      var selected = Number(b.getAttribute("data-star")) === state.pendingRating;
      b.classList.toggle("on", Number(b.getAttribute("data-star")) <= state.pendingRating);
      b.setAttribute("aria-pressed", selected ? "true" : "false");
    });
  }
  paintStars();
  $all("#starsInput button").forEach(function (b) {
    b.addEventListener("click", function () {
      state.pendingRating = Number(b.getAttribute("data-star")); paintStars();
    });
  });

  $("#favBtn").addEventListener("click", function () { toggleFavorite(id); });
  var form = $("#opinionForm");
  if (form) form.addEventListener("submit", function (ev) { onOpinion(ev, id); });
  showView("detail");
}

async function toggleFavorite(id) {
  if (recoveryBlocksAction()) return;
  if (!state.user) { requireLogin("favoritar receitas"); return; }
  if (!db) { toast(dbError); return; }
  var btn = $("#favBtn");
  if (btn) btn.disabled = true;
  try {
    if (isFavorite(id)) {
      var del = await db.from("favorites").delete()
        .eq("user_id", state.user.id).eq("recipe_id", id);
      if (del.error) throw del.error;
      state.favorites = state.favorites.filter(function (f) { return f !== id; });
      toast("Removido dos favoritos.");
    } else {
      var ins = await db.from("favorites")
        .insert({ user_id: state.user.id, recipe_id: id });
      if (ins.error) throw ins.error;
      state.favorites.push(id);
      toast("Adicionado aos favoritos ♥");
    }
    openRecipe(id, true);
    renderRecipes();
  } catch (err) {
    toast(friendlyError(err, "Não consegui atualizar seus favoritos. Tente de novo."));
    if (btn) btn.disabled = false;
  }
}

async function onOpinion(ev, recipeId) {
  ev.preventDefault();
  if (recoveryBlocksAction()) return;
  if (!state.user) { requireLogin("opinar nas receitas"); return; }
  var f = ev.target;
  var comment = f.comment.value.trim(); if (!comment) return;
  var badOpinion = offensiveIn([comment]);
  if (badOpinion) { setStatus("#opinionStatus", badOpinion, true); return; }
  setBusy(f, true);
  setStatus("#opinionStatus", "Enviando sua opinião…");
  try {
    var res = await db.from("opinions").upsert(
      { recipe_id: recipeId, author_id: state.user.id, rating: state.pendingRating, comment: comment },
      { onConflict: "recipe_id,author_id" }
    ).select().single();
    if (res.error) throw res.error;
    var saved = {
      id: res.data.id, authorId: state.user.id, name: displayName(),
      rating: res.data.rating, comment: res.data.comment, createdAt: res.data.created_at
    };
    var list = (state.opinions[recipeId] || []).filter(function (o) {
      return o.authorId !== state.user.id;
    });
    list.unshift(saved);
    state.opinions[recipeId] = list;
    openRecipe(recipeId, true);
    renderRecipes();
    toast("Opinião publicada. Obrigado!");
  } catch (err) {
    setStatus("#opinionStatus",
      friendlyError(err, "Não consegui enviar sua opinião. Tente de novo."), true);
    setBusy(f, false);
  }
}

/* ---------- Fotos (Supabase Storage, bucket "fotos") ----------
   Antes do upload, a imagem é decodificada e redesenhada num canvas:
   isso respeita a orientação, limita o tamanho e gera um arquivo novo
   SEM metadados EXIF (inclusive possível localização). Se não der para
   reprocessar, o original NÃO é enviado. GIF não é aceito: achatar a
   animação no canvas seria silencioso e imprevisível, então pedimos
   JPG, PNG ou WebP. */
var MAX_SOURCE_PHOTO_BYTES = 5 * 1024 * 1024;
var MAX_PHOTO_BYTES = 3 * 1024 * 1024;
var MAX_PHOTO_DIMENSION = 1600;
var PHOTO_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
function validatePhoto(file, required) {
  if (!file) return required ? "Escolha uma foto para publicar." : "";
  if (file.type === "image/gif") {
    return "GIF não é aceito para não perder a animação nem manter metadados. Use JPG, PNG ou WebP.";
  }
  if (!PHOTO_TYPES[file.type]) {
    return "Esse arquivo não é uma imagem válida. Use JPG, PNG ou WebP.";
  }
  if (file.size > MAX_SOURCE_PHOTO_BYTES) {
    return "A foto original é grande demais (máximo de 5 MB). Escolha uma imagem menor.";
  }
  return "";
}
function photoTargetSize(width, height, maxDimension) {
  var w = Math.max(1, Math.round(width || 1));
  var h = Math.max(1, Math.round(height || 1));
  var max = maxDimension || MAX_PHOTO_DIMENSION;
  var scale = Math.min(1, max / Math.max(w, h));
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale))
  };
}
function safePhotoBaseName(name) {
  var base = String(name || "foto").replace(/\.[^.]*$/, "");
  if (base.normalize) base = base.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  base = base.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return (base || "foto").slice(0, 40);
}
async function decodePhoto(file) {
  if (window.createImageBitmap) {
    try {
      return await window.createImageBitmap(file, { imageOrientation: "from-image" });
    } catch (e) {
      // Alguns navegadores não aceitam a opção; tenta o caminho simples.
      try { return await window.createImageBitmap(file); } catch (e2) { /* cai para <img> */ }
    }
  }
  var url = URL.createObjectURL(file);
  try {
    var img = new Image();
    img.decoding = "async";
    await new Promise(function (resolve, reject) {
      img.onload = resolve;
      img.onerror = function () { reject(new Error("photo_decode_failed")); };
      img.src = url;
    });
    return img;
  } finally {
    // O desenho acontece logo depois; revogar aqui é seguro nos
    // navegadores atuais porque a imagem já foi decodificada.
    setTimeout(function () { URL.revokeObjectURL(url); }, 0);
  }
}
function canvasToBlob(canvas, type, quality) {
  return new Promise(function (resolve) {
    if (!canvas.toBlob) { resolve(null); return; }
    canvas.toBlob(function (blob) { resolve(blob); }, type, quality);
  });
}
async function preparePhoto(file) {
  var problem = validatePhoto(file, true);
  if (problem) throw new Error(problem);
  var source = null;
  try {
    source = await decodePhoto(file);
    var sourceWidth = source.naturalWidth || source.width;
    var sourceHeight = source.naturalHeight || source.height;
    if (!sourceWidth || !sourceHeight) throw new Error("photo_decode_failed");

    // JPEG continua JPEG; PNG/WebP viram WebP (preserva transparência)
    // quando o navegador sabe gerar WebP, senão PNG.
    var preferredType = file.type === "image/jpeg" ? "image/jpeg" : "image/webp";
    var attempts = [
      { max: MAX_PHOTO_DIMENSION, quality: 0.86 },
      { max: MAX_PHOTO_DIMENSION, quality: 0.72 },
      { max: 1280, quality: 0.72 },
      { max: 1024, quality: 0.62 },
      { max: 800, quality: 0.55 },
      { max: 640, quality: 0.5 }
    ];
    for (var i = 0; i < attempts.length; i++) {
      var size = photoTargetSize(sourceWidth, sourceHeight, attempts[i].max);
      var canvas = document.createElement("canvas");
      canvas.width = size.width;
      canvas.height = size.height;
      var ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("photo_canvas_failed");
      if (preferredType === "image/jpeg") {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, size.width, size.height);
      }
      ctx.drawImage(source, 0, 0, size.width, size.height);
      var blob = await canvasToBlob(canvas, preferredType, attempts[i].quality);
      if ((!blob || blob.type !== preferredType) && preferredType === "image/webp") {
        blob = await canvasToBlob(canvas, "image/png");
      }
      if (!blob || !PHOTO_TYPES[blob.type]) continue;
      if (blob.size > MAX_PHOTO_BYTES) continue;
      var ext = PHOTO_TYPES[blob.type];
      var name = safePhotoBaseName(file.name) + "." + ext;
      try {
        return new File([blob], name, { type: blob.type, lastModified: Date.now() });
      } catch (e) {
        blob.name = name;
        return blob;
      }
    }
    throw new Error("Não consegui preparar essa foto dentro do limite de 3 MB. Escolha uma imagem menor.");
  } catch (err) {
    if (err && /^(Esse arquivo|GIF não|A foto original é grande|Não consegui preparar)/.test(err.message || "")) {
      throw err;
    }
    throw new Error("Não consegui ler essa foto para remover os metadados. Tente outra imagem em JPG, PNG ou WebP.");
  } finally {
    if (source && source.close) source.close();
  }
}
async function uploadPhoto(file, folder, onStatus) {
  if (onStatus) onStatus("Preparando a foto (sem metadados)…");
  var prepared = await preparePhoto(file);
  var ext = PHOTO_TYPES[prepared.type] || "jpg";
  var path = state.user.id + "/" + folder + "-" + Date.now() + "-" +
    Math.random().toString(36).slice(2, 8) + "." + ext;
  if (onStatus) onStatus("Enviando a foto…");
  var res = await db.storage.from(PHOTO_BUCKET).upload(path, prepared, {
    contentType: prepared.type, upsert: false
  });
  if (res.error) throw res.error;
  return path;
}
async function removePhoto(path) {
  if (!path || !db) return;
  try { await db.storage.from(PHOTO_BUCKET).remove([path]); } catch (e) { /* melhor esforço */ }
}
function photoErrorMessage(err, fallback) {
  var m = (err && err.message) ? String(err.message) : "";
  if (/^(Esse arquivo|GIF não|A foto original é grande|Não consegui preparar|Não consegui ler essa foto)/.test(m)) {
    return m;
  }
  if (/bucket not found/i.test(m)) {
    return "O envio de fotos ainda não está disponível por aqui. " +
      "Tente publicar sem foto por enquanto.";
  }
  if (/payload too large|entity too large/i.test(m)) {
    return "A foto preparada passou de 3 MB. Escolha uma imagem menor.";
  }
  if (/mime type|invalid.*type/i.test(m)) {
    return "Esse arquivo não é uma imagem válida. Use JPG, PNG ou WebP.";
  }
  return friendlyError(err, fallback);
}

/* ---------- Publicar ---------- */
function lines(text) {
  return text.split("\n").map(function (s) { return s.trim(); }).filter(Boolean);
}
function recipePayloadProblem(ingredients, steps) {
  function check(items, label, maxItem, maxTotal) {
    if (!items.length) return "Preencha " + label + ", um por linha.";
    if (items.length > 30) return "Use no máximo 30 itens em " + label + ".";
    var total = 0;
    for (var i = 0; i < items.length; i++) {
      total += items[i].length;
      if (items[i].length > maxItem) {
        return "Cada item de " + label + " pode ter no máximo " + maxItem + " caracteres.";
      }
    }
    if (total > maxTotal) {
      return "O total de " + label + " passou de " + maxTotal + " caracteres. Resuma um pouco.";
    }
    return "";
  }
  return check(ingredients, "ingredientes", 160, 3000) ||
    check(steps, "passo a passo", 600, 8000);
}
async function onPublish(ev) {
  ev.preventDefault();
  if (recoveryBlocksAction()) return;
  if (!state.user) { requireLogin("publicar uma receita"); return; }
  var f = ev.target;
  var ingredients = lines(f.ingredients.value);
  var steps = lines(f.steps.value);
  var payloadProblem = recipePayloadProblem(ingredients, steps);
  if (payloadProblem) {
    setStatus("#publishStatus", payloadProblem, true);
    return;
  }
  var bad = offensiveIn([f.title.value, f.method.value, f.time.value,
    f.description.value, f.ingredients.value, f.steps.value]);
  if (bad) { setStatus("#publishStatus", bad, true); return; }
  var photo = f.photo && f.photo.files && f.photo.files[0] ? f.photo.files[0] : null;
  var photoProblem = validatePhoto(photo, false);
  if (photoProblem) { setStatus("#publishStatus", photoProblem, true); return; }

  setBusy(f, true);
  var uploadedPath = "";
  try {
    if (photo) {
      uploadedPath = await uploadPhoto(photo, "receita", function (msg) {
        setStatus("#publishStatus", msg);
      });
    }
    setStatus("#publishStatus", "Publicando sua receita…");
    var payload = {
      author_id: state.user.id,
      is_official: false,
      title: f.title.value.trim(),
      method: f.method.value.trim(),
      prep_time: f.time.value.trim(),
      difficulty: f.difficulty.value,
      description: f.description.value.trim(),
      ingredients: ingredients,
      steps: steps
    };
    // Só manda image_path quando há foto: assim publicar sem foto
    // continua funcionando mesmo antes da migration ser aplicada.
    if (uploadedPath) payload.image_path = uploadedPath;
    var res = await db.from("recipes").insert(payload).select().single();
    if (res.error) throw res.error;
    var profilesById = {};
    if (state.profile) profilesById[state.user.id] = state.profile;
    var recipe = mapRecipe(res.data, profilesById);
    if (!recipe.authorName) recipe.authorName = displayName();
    state.recipes = sortRecipes(state.recipes.concat([recipe]));
    f.reset();
    setStatus("#publishStatus", "");
    renderRecipes();
    toast("Receita publicada!");
    openRecipe(recipe.id);
  } catch (err) {
    if (uploadedPath) await removePhoto(uploadedPath);
    setStatus("#publishStatus",
      photoErrorMessage(err, "Não consegui publicar sua receita. Tente de novo."), true);
  } finally { setBusy(f, false); }
}

/* ---------- Cantinho do Café ---------- */
function isMissingCantinho(err) {
  var m = ((err && err.message) || "") + " " + ((err && err.code) || "");
  return /cantinho_posts/i.test(m) &&
    /(does not exist|not find|schema cache|42P01|PGRST205)/i.test(m);
}
async function loadCantinho() {
  if (!db) {
    state.cantinhoError = dbError;
    state.cantinhoLoading = false;
    renderCantinho();
    return;
  }
  state.cantinhoLoading = true;
  renderCantinho();
  try {
    var results = await Promise.all([
      db.from("cantinho_posts").select("*")
        .order("created_at", { ascending: false }).limit(60),
      db.from("profiles").select("id, display_name, profile_type")
    ]);
    if (results[0].error) throw results[0].error;
    if (results[1].error) throw results[1].error;
    var profilesById = {};
    (results[1].data || []).forEach(function (pr) { profilesById[pr.id] = pr; });
    state.cantinho = (results[0].data || []).map(function (row) {
      var author = profilesById[row.author_id];
      return {
        id: row.id,
        authorId: row.author_id,
        name: author ? (author.display_name || "") : "",
        type: author ? author.profile_type : "",
        caption: row.caption || "",
        imagePath: row.image_path || "",
        createdAt: row.created_at || ""
      };
    });
    state.cantinhoError = "";
    state.cantinhoLoaded = true;
  } catch (err) {
    state.cantinhoError = isMissingCantinho(err)
      ? "O Cantinho do Café ainda está sendo preparado. Volte em breve! ☕"
      : friendlyError(err, "Não consegui carregar o Cantinho. Verifique sua conexão e tente de novo.");
  } finally {
    state.cantinhoLoading = false;
    renderCantinho();
  }
}
function renderCantinho() {
  var statusEl = $("#cantinhoStatus");
  if (!statusEl) return;
  var logged = !!state.user;
  var gate = $("#cantinhoGate"), form = $("#cantinhoForm");
  if (gate) gate.hidden = logged || state.passwordRecovery;
  if (form) form.hidden = !logged || state.passwordRecovery;

  if (state.cantinhoLoading && !state.cantinhoLoaded) {
    statusEl.textContent = "Carregando o Cantinho…";
    statusEl.hidden = false;
    statusEl.classList.remove("error");
  } else if (state.cantinhoError) {
    statusEl.textContent = state.cantinhoError;
    statusEl.hidden = false;
    statusEl.classList.add("error");
  } else {
    statusEl.hidden = true;
  }

  var empty = $("#emptyCantinho");
  empty.hidden = state.cantinhoLoading || !!state.cantinhoError || state.cantinho.length > 0;

  $("#cantinhoGrid").innerHTML = state.cantinho.map(function (post) {
    var when = post.createdAt ? new Date(post.createdAt) : null;
    var whenText = when && !isNaN(when)
      ? when.toLocaleDateString("pt-BR") + " às " +
        when.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })
      : "";
    var mine = state.user && post.authorId === state.user.id;
    var img = photoUrl(post.imagePath, post.authorId);
    return '<article class="cantinho-card">' +
      (img ? '<img src="' + esc(img) + '" alt="Foto de café publicada no Cantinho" loading="lazy" onerror="this.remove()">' : "") +
      '<div class="cantinho-body">' +
      (post.caption ? "<p>" + esc(post.caption) + "</p>" : "") +
      '<div class="cantinho-meta"><strong>' + esc(post.name || "Anônimo") + "</strong>" +
      (post.type ? "<span>" + esc(profileTypeLabel(post.type)) + "</span>" : "") +
      (whenText ? "<span>" + esc(whenText) + "</span>" : "") +
      (mine ? '<button type="button" class="ghost-btn remove" data-cantinho-remove="' +
        esc(post.id) + '">Apagar</button>' : "") +
      "</div></div></article>";
  }).join("");
  $all("[data-cantinho-remove]").forEach(function (b) {
    b.addEventListener("click", function () {
      removeCantinho(b.getAttribute("data-cantinho-remove"), b);
    });
  });
}
async function onCantinho(ev) {
  ev.preventDefault();
  if (recoveryBlocksAction()) return;
  if (!state.user) { requireLogin("publicar no Cantinho do Café"); return; }
  var f = ev.target;
  var photo = f.photo && f.photo.files && f.photo.files[0] ? f.photo.files[0] : null;
  var caption = f.caption.value.trim();
  var bad = offensiveIn([caption]);
  if (bad) { setStatus("#cantinhoFormStatus", bad, true); return; }
  var photoProblem = validatePhoto(photo, true);
  if (photoProblem) { setStatus("#cantinhoFormStatus", photoProblem, true); return; }

  setBusy(f, true);
  var uploadedPath = "";
  try {
    uploadedPath = await uploadPhoto(photo, "cantinho", function (msg) {
      setStatus("#cantinhoFormStatus", msg);
    });
    setStatus("#cantinhoFormStatus", "Publicando no Cantinho…");
    var res = await db.from("cantinho_posts").insert({
      author_id: state.user.id,
      caption: caption,
      image_path: uploadedPath
    }).select().single();
    if (res.error) throw res.error;
    state.cantinho.unshift({
      id: res.data.id,
      authorId: state.user.id,
      name: displayName(),
      type: state.profile ? state.profile.profile_type : "",
      caption: res.data.caption || "",
      imagePath: res.data.image_path || uploadedPath,
      createdAt: res.data.created_at || new Date().toISOString()
    });
    state.cantinhoLoaded = true;
    state.cantinhoError = "";
    f.reset();
    setStatus("#cantinhoFormStatus", "");
    renderCantinho();
    toast("Publicado no Cantinho do Café! ☕");
  } catch (err) {
    if (uploadedPath) await removePhoto(uploadedPath);
    setStatus("#cantinhoFormStatus",
      isMissingCantinho(err)
        ? "O Cantinho do Café ainda está sendo preparado. Volte em breve! ☕"
        : photoErrorMessage(err, "Não consegui publicar no Cantinho. Tente de novo."),
      true);
  } finally { setBusy(f, false); }
}
async function removeCantinho(id, btn) {
  if (recoveryBlocksAction()) return;
  if (!state.user) { requireLogin("apagar sua publicação"); return; }
  if (!window.confirm("Apagar esta publicação do Cantinho?")) return;
  if (btn) btn.disabled = true;
  var post = null;
  state.cantinho.forEach(function (x) { if (x.id === id) post = x; });
  try {
    var res = await db.from("cantinho_posts").delete()
      .eq("id", id).eq("author_id", state.user.id);
    if (res.error) throw res.error;
    state.cantinho = state.cantinho.filter(function (x) { return x.id !== id; });
    renderCantinho();
    toast("Publicação apagada.");
    if (post && post.imagePath) removePhoto(post.imagePath);
  } catch (err) {
    toast(friendlyError(err, "Não consegui apagar essa publicação. Tente de novo."));
    if (btn) btn.disabled = false;
  }
}

/* ---------- Trajetória ---------- */
var animateJourney = false;
function renderJourney() {
  if (!state.user || state.passwordRecovery) {
    $("#timeline").innerHTML = "";
    $("#emptyTimeline").hidden = true;
    return;
  }
  var list = state.journey.slice().sort(function (a, b) { return a.date < b.date ? 1 : -1; });
  $("#emptyTimeline").hidden = list.length > 0;
  $("#timeline").classList.toggle("animate", animateJourney);
  animateJourney = false;
  $("#timeline").innerHTML = list.map(function (item, i) {
    var d = new Date(item.date + "T12:00:00");
    var when = isNaN(d) ? item.date : d.toLocaleDateString("pt-BR");
    return '<li style="--i:' + Math.min(i, 8) + '"><time>' + esc(when) + "</time><h3>" + esc(item.title) + "</h3>" +
      (item.description ? "<p>" + esc(item.description) + "</p>" : "") +
      '<button type="button" class="ghost-btn remove" data-remove="' + esc(item.id) + '">Remover</button></li>';
  }).join("");
  $all("[data-remove]").forEach(function (b) {
    b.addEventListener("click", function () { removeJourney(b.getAttribute("data-remove"), b); });
  });
}
async function removeJourney(id, btn) {
  if (recoveryBlocksAction()) return;
  if (!state.user) { requireLogin("mexer na sua trajetória"); return; }
  if (btn) btn.disabled = true;
  try {
    var res = await db.from("journey_entries").delete()
      .eq("id", id).eq("user_id", state.user.id);
    if (res.error) throw res.error;
    state.journey = state.journey.filter(function (i) { return i.id !== id; });
    renderJourney();
    toast("Marco removido da trajetória.");
  } catch (err) {
    toast(friendlyError(err, "Não consegui remover esse marco. Tente de novo."));
    if (btn) btn.disabled = false;
  }
}
async function onJourney(ev) {
  ev.preventDefault();
  if (recoveryBlocksAction()) return;
  if (!state.user) { requireLogin("registrar sua trajetória"); return; }
  var f = ev.target;
  var badJourney = offensiveIn([f.title.value, f.description.value]);
  if (badJourney) { setStatus("#journeyStatus", badJourney, true); return; }
  setBusy(f, true);
  setStatus("#journeyStatus", "Salvando na sua trajetória…");
  try {
    var res = await db.from("journey_entries").insert({
      user_id: state.user.id,
      entry_date: f.date.value,
      title: f.title.value.trim(),
      description: f.description.value.trim()
    }).select().single();
    if (res.error) throw res.error;
    state.journey.push({
      id: res.data.id, date: res.data.entry_date,
      title: res.data.title, description: res.data.description || ""
    });
    f.reset();
    setStatus("#journeyStatus", "");
    renderJourney();
    toast("Marco adicionado à trajetória!");
  } catch (err) {
    setStatus("#journeyStatus",
      friendlyError(err, "Não consegui salvar esse marco. Tente de novo."), true);
  } finally { setBusy(f, false); }
}

/* ---------- Perfil ---------- */
function fillProfile() {
  var f = $("#profileForm");
  if (!f) return;
  var p = state.profile || {};
  f.name.value = p.display_name || displayName() || "";
  f.type.value = p.profile_type || "barista";
  f.bio.value = p.bio || "";
}
async function onProfile(ev) {
  ev.preventDefault();
  if (recoveryBlocksAction()) return;
  if (!state.user) { requireLogin("editar seu perfil"); return; }
  var f = ev.target;
  var badProfile = offensiveIn([f.name.value, f.bio.value]);
  if (badProfile) { setStatus("#profileStatus", badProfile, true); return; }
  setBusy(f, true);
  $("#profileSaved").hidden = true;
  setStatus("#profileStatus", "Salvando seu perfil…");
  try {
    var res = await db.from("profiles").upsert({
      id: state.user.id,
      display_name: f.name.value.trim(),
      profile_type: f.type.value,
      bio: f.bio.value.trim()
    }).select().single();
    if (res.error) throw res.error;
    state.profile = res.data;
    setStatus("#profileStatus", "");
    $("#profileSaved").hidden = false;
    renderAuthState();
    renderRecipes();
    toast("Perfil salvo.");
  } catch (err) {
    setStatus("#profileStatus",
      friendlyError(err, "Não consegui salvar seu perfil. Tente de novo."), true);
  } finally { setBusy(f, false); }
}

/* ---------- Inicialização + splash ---------- */
function init() {
  applyTheme();
  applyAuthFeatureVisibility();
  renderAuthState();
  renderRecipes();
  renderJourney();
  renderCantinho();

  $all(".nav-btn").forEach(function (b) {
    b.addEventListener("click", function () { showView(b.getAttribute("data-view")); });
  });
  $("#themeToggle").addEventListener("click", toggleTheme);
  $all("[data-theme-toggle]").forEach(function (b) { b.addEventListener("click", toggleTheme); });
  $("#search").addEventListener("input", renderRecipes);
  $("#onlyFavorites").addEventListener("change", renderRecipes);
  $("#backBtn").addEventListener("click", function () { showView("home"); });
  $("#publishForm").addEventListener("submit", onPublish);
  $("#cantinhoForm").addEventListener("submit", onCantinho);
  $("#journeyForm").addEventListener("submit", onJourney);
  $("#profileForm").addEventListener("submit", onProfile);
  $("#loginForm").addEventListener("submit", onLogin);
  $("#signupForm").addEventListener("submit", onSignup);
  $("#recoveryForm").addEventListener("submit", onPasswordRecoveryRequest);
  $("#resendForm").addEventListener("submit", onResendConfirmation);
  $("#newPasswordForm").addEventListener("submit", onNewPassword);
  $("#cancelRecoveryBtn").addEventListener("click", onCancelRecovery);
  $all("[data-auth-panel]").forEach(function (b) {
    b.addEventListener("click", function () { showAuthPanel(b.getAttribute("data-auth-panel")); });
  });
  $all("#loginForm input[name=email], #signupForm input[name=email], " +
       "#recoveryForm input[name=email], #resendForm input[name=email]").forEach(function (input) {
    input.addEventListener("input", function () {
      input.setCustomValidity(
        !input.value || isValidEmail(input.value) ? "" : INVALID_EMAIL_MESSAGE);
    });
  });
  $all("#signupForm input[name=password], #newPasswordForm input[name=password]")
    .forEach(function (input) {
      input.addEventListener("input", function () {
        input.setCustomValidity(!input.value ? "" : passwordProblem(input.value));
      });
    });
  var newPassword = $("#newPasswordForm input[name=password]");
  var newPasswordConfirm = $("#newPasswordForm input[name=passwordConfirm]");
  if (newPassword && newPasswordConfirm) {
    newPasswordConfirm.addEventListener("input", function () {
      newPasswordConfirm.setCustomValidity(
        !newPasswordConfirm.value || newPasswordConfirm.value === newPassword.value
          ? "" : "As senhas não conferem.");
    });
  }
  $("#logoutBtn").addEventListener("click", onLogout);
  $("#authNavBtn").addEventListener("click", goAuth);
  $all("[data-auth-tab]").forEach(function (b) {
    b.addEventListener("click", function () { switchAuthTab(b.getAttribute("data-auth-tab")); });
    b.addEventListener("keydown", function (ev) {
      var tabs = $all("[data-auth-tab]");
      var index = tabs.indexOf(b);
      var next = null;
      if (ev.key === "ArrowRight") next = tabs[(index + 1) % tabs.length];
      else if (ev.key === "ArrowLeft") next = tabs[(index - 1 + tabs.length) % tabs.length];
      else if (ev.key === "Home") next = tabs[0];
      else if (ev.key === "End") next = tabs[tabs.length - 1];
      if (next) {
        ev.preventDefault();
        switchAuthTab(next.getAttribute("data-auth-tab"));
        next.focus();
      }
    });
  });
  $all("[data-go-auth]").forEach(function (b) { b.addEventListener("click", goAuth); });

  if (initialAuthReturn.type === "recovery") {
    // Tentativo até initAuth confirmar sessão + dono da recuperação.
    state.passwordRecovery = true;
    state.recoveryUserId = null;
    renderAuthState();
    showAuthPanel("newPassword", true);
    showView("profile");
    setStatus("#authMessage", "Validando seu link de recuperação…");
  }
  initTurnstile();
  initDailyCoffee();
  animateRecipes = true;
  loadPublicData();
  initAuth();

  var splash = $("#splash"), app = $("#app"), finished = false;
  function finishSplash() {
    if (finished) return; finished = true;
    app.hidden = false;
    splash.classList.add("done");
    setTimeout(function () { splash.remove(); }, 500);
  }
  splash.addEventListener("click", finishSplash);
  splash.addEventListener("keydown", finishSplash);
  var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  setTimeout(finishSplash, reduced ? 150 : 4400);
}
document.addEventListener("DOMContentLoaded", init);
