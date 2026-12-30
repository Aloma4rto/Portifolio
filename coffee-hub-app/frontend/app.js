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
  recipesError: ""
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
  if (/invalid login credentials/i.test(m)) return "E-mail ou senha incorretos. Confira e tente de novo.";
  if (/email not confirmed/i.test(m)) return "Seu e-mail ainda não foi confirmado. Abra a mensagem de confirmação que enviamos e depois entre aqui.";
  if (/already registered|already exists/i.test(m)) return "Já existe uma conta com esse e-mail. Tente entrar em vez de criar conta.";
  if (/password.*(short|weak|at least|character)/i.test(m)) return "Senha fraca. Use pelo menos 6 caracteres, com letras e números.";
  if (/invalid.*email|email.*invalid/i.test(m)) return "Esse e-mail não parece válido. Confira se digitou certinho (ex.: voce@exemplo.com).";
  if (/rate limit|too many/i.test(m)) return "Muitas tentativas em pouco tempo. Aguarde um pouco e tente de novo.";
  if (/ofensiva/i.test(m)) return OFFENSIVE_MESSAGE;
  if (/failed to fetch|network/i.test(m)) return "Falha de conexão. Verifique sua internet e tente de novo.";
  return fallback || "Algo deu errado. Tente de novo em instantes.";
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
  if ((name === "publish" || name === "journey") && !state.user) name = "home";
  $all(".view").forEach(function (v) { v.classList.toggle("active", v.id === "view-" + name); });
  $all(".nav-btn").forEach(function (b) { b.classList.toggle("active", b.getAttribute("data-view") === name); });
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
  var email = $("#loginForm") && $("#loginForm").email;
  if (email && !state.user) setTimeout(function () { email.focus(); }, 60);
}
function requireLogin(action) {
  toast("Para " + action + ", você precisa estar logado.");
  goAuth();
  return false;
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
function photoUrl(path) {
  if (!path) return "";
  if (/^https?:\/\//i.test(path)) return path;
  if (!db) return "";
  var res = db.storage.from(PHOTO_BUCKET).getPublicUrl(path);
  return (res && res.data && res.data.publicUrl) || "";
}
function recipeImage(r) {
  if (r.imagePath) return photoUrl(r.imagePath);
  if (r.slug && OFFICIAL_ORDER.indexOf(r.slug) !== -1) {
    return "assets/recipes/" + r.slug + ".jpg";
  }
  return "";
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
    if (state.currentRecipeId && $("#view-detail").classList.contains("active")) {
      openRecipe(state.currentRecipeId, true);
    }
  }
}

async function loadPrivateData() {
  state.favorites = [];
  state.journey = [];
  state.profile = null;
  if (!db || !state.user) { renderAll(); return; }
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
  var name = displayName();
  $("#authStatus").textContent = logged
    ? "Logado como " + (name || state.user.email || "você") + "."
    : "Você está navegando como visitante.";
  $("#authNavBtn").textContent = logged ? "Minha conta" : "Entrar / criar conta";

  $("#authCard").hidden = logged;
  $("#accountCard").hidden = !logged;
  $("#profileForm").hidden = !logged;
  if (logged) {
    $("#accountInfo").textContent =
      "Logado como " + (name ? name + " (" + state.user.email + ")" : state.user.email) +
      (state.profile ? " — " + profileTypeLabel(state.profile.profile_type) + "." : ".");
    $("#profileIntro").textContent =
      "Seu perfil público: nome, tipo e bio aparecem nas suas receitas e opiniões. Barista e consumidor têm as mesmas permissões.";
  } else {
    $("#profileIntro").textContent =
      "Entre ou crie sua conta para publicar receitas, opinar, favoritar e registrar sua trajetória. Barista e consumidor têm as mesmas permissões.";
  }

  $("#publishGate").hidden = logged;
  $("#publishForm").hidden = !logged;
  $("#journeyGate").hidden = logged;
  $("#journeyForm").hidden = !logged;
  $("#emptyTimeline").hidden = !logged || state.journey.length > 0;
  $("#timeline").hidden = !logged;

  // "Publicar receita" e "Minha trajetória" só existem para quem tem perfil.
  $all("[data-auth-only]").forEach(function (b) { b.hidden = !logged; });
  var gate = $("#cantinhoGate"), cform = $("#cantinhoForm");
  if (gate) gate.hidden = logged;
  if (cform) cform.hidden = !logged;
  if (!logged && (currentViewName() === "publish" || currentViewName() === "journey")) {
    showView("home");
  }
}

var lastUserId = undefined;
async function handleSession(session) {
  var user = session ? session.user : null;
  var userId = user ? user.id : null;
  state.user = user;
  if (userId === lastUserId) { renderAuthState(); return; }
  lastUserId = userId;
  await loadPrivateData();
}

async function initAuth() {
  if (!db) { renderAuthState(); return; }
  db.auth.onAuthStateChange(function (_event, session) {
    // setTimeout: não chamar o Supabase direto dentro do callback.
    setTimeout(function () { handleSession(session); }, 0);
  });
  try {
    var res = await db.auth.getSession();
    if (res.error) throw res.error;
    await handleSession(res.data.session);
  } catch (err) {
    renderAuthState();
  }
}

function switchAuthTab(which) {
  $all("[data-auth-tab]").forEach(function (b) {
    b.classList.toggle("active", b.getAttribute("data-auth-tab") === which);
  });
  $("#loginForm").hidden = which !== "login";
  $("#signupForm").hidden = which !== "signup";
  setStatus("#authMessage", "");
}

async function onLogin(ev) {
  ev.preventDefault();
  if (!db) { setStatus("#authMessage", dbError, true); return; }
  var f = ev.target;
  if (!isValidEmail(f.email.value)) {
    setStatus("#authMessage", INVALID_EMAIL_MESSAGE, true);
    f.email.focus();
    return;
  }
  setBusy(f, true); setStatus("#authMessage", "Entrando…");
  try {
    var res = await db.auth.signInWithPassword({
      email: f.email.value.trim(),
      password: f.password.value
    });
    if (res.error) throw res.error;
    f.reset();
    setStatus("#authMessage", "");
    toast("Bem-vindo de volta ao Coffee Hub!");
    showView("home");
  } catch (err) {
    setStatus("#authMessage", friendlyError(err, "Não consegui entrar. Confira e-mail e senha e tente de novo."), true);
  } finally { setBusy(f, false); }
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
  setBusy(f, true); setStatus("#authMessage", "Criando sua conta…");
  try {
    var res = await db.auth.signUp({
      email: f.email.value.trim(),
      password: f.password.value,
      options: {
        data: {
          display_name: f.name.value.trim(),
          profile_type: f.type.value
        },
        emailRedirectTo: window.location.href.split("#")[0]
      }
    });
    if (res.error) throw res.error;
    if (res.data.session) {
      f.reset();
      setStatus("#authMessage", "");
      toast("Conta criada! Bem-vindo ao Coffee Hub.");
      showView("home");
    } else {
      // Confirmação de e-mail ligada: ainda NÃO está logado.
      f.reset();
      switchAuthTab("login");
      setStatus("#authMessage",
        "Conta criada! Enviamos um e-mail de confirmação: abra a mensagem, confirme seu e-mail e depois entre aqui com e-mail e senha.");
      toast("Confirme seu e-mail para entrar.");
    }
  } catch (err) {
    setStatus("#authMessage", friendlyError(err, "Não consegui criar sua conta. Tente de novo em instantes."), true);
  } finally { setBusy(f, false); }
}

async function onLogout() {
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
  if (state.user) {
    opinionBlock =
      '<form id="opinionForm" class="form" style="margin-top:16px">' +
      "<label>" + (mine ? "Sua nota (você pode atualizar sua opinião)" : "Sua nota") + "</label>" +
      '<div class="stars-input" id="starsInput">' +
      [1, 2, 3, 4, 5].map(function (n) {
        return '<button type="button" data-star="' + n + '" aria-label="' + n + ' de 5">★</button>';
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
      b.classList.toggle("on", Number(b.getAttribute("data-star")) <= state.pendingRating);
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

/* ---------- Fotos (Supabase Storage, bucket "fotos") ---------- */
var MAX_PHOTO_BYTES = 5 * 1024 * 1024;
var PHOTO_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" };
function validatePhoto(file, required) {
  if (!file) return required ? "Escolha uma foto para publicar." : "";
  if (!PHOTO_TYPES[file.type]) {
    return "Esse arquivo não é uma imagem válida. Use JPG, PNG, WebP ou GIF.";
  }
  if (file.size > MAX_PHOTO_BYTES) {
    return "A foto é grande demais (máximo de 5 MB). Escolha uma imagem menor.";
  }
  return "";
}
async function uploadPhoto(file, folder) {
  var ext = PHOTO_TYPES[file.type] || "jpg";
  var path = state.user.id + "/" + folder + "-" + Date.now() + "-" +
    Math.random().toString(36).slice(2, 8) + "." + ext;
  var res = await db.storage.from(PHOTO_BUCKET).upload(path, file, {
    contentType: file.type, upsert: false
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
  if (/bucket not found/i.test(m)) {
    return "O envio de fotos ainda não está disponível por aqui. " +
      "Tente publicar sem foto por enquanto.";
  }
  if (/payload too large|entity too large/i.test(m)) {
    return "A foto é grande demais (máximo de 5 MB). Escolha uma imagem menor.";
  }
  if (/mime type|invalid.*type/i.test(m)) {
    return "Esse arquivo não é uma imagem válida. Use JPG, PNG, WebP ou GIF.";
  }
  return friendlyError(err, fallback);
}

/* ---------- Publicar ---------- */
function lines(text) {
  return text.split("\n").map(function (s) { return s.trim(); }).filter(Boolean);
}
async function onPublish(ev) {
  ev.preventDefault();
  if (!state.user) { requireLogin("publicar uma receita"); return; }
  var f = ev.target;
  var ingredients = lines(f.ingredients.value);
  var steps = lines(f.steps.value);
  if (!ingredients.length || !steps.length) {
    setStatus("#publishStatus", "Preencha ingredientes e passo a passo, um por linha.", true);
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
      setStatus("#publishStatus", "Enviando a foto…");
      uploadedPath = await uploadPhoto(photo, "receita");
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
  if (gate) gate.hidden = logged;
  if (form) form.hidden = !logged;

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
    return '<article class="cantinho-card">' +
      '<img src="' + esc(photoUrl(post.imagePath)) + '" alt="Foto de café publicada no Cantinho" loading="lazy" onerror="this.remove()">' +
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
    setStatus("#cantinhoFormStatus", "Enviando sua foto…");
    uploadedPath = await uploadPhoto(photo, "cantinho");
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
  if (!state.user) {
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
  $all("#loginForm input[name=email], #signupForm input[name=email]").forEach(function (input) {
    input.addEventListener("input", function () {
      input.setCustomValidity(
        !input.value || isValidEmail(input.value) ? "" : INVALID_EMAIL_MESSAGE);
    });
  });
  var signupPassword = $("#signupForm input[name=password]");
  if (signupPassword) {
    signupPassword.addEventListener("input", function () {
      signupPassword.setCustomValidity(
        !signupPassword.value ? "" : passwordProblem(signupPassword.value));
    });
  }
  $("#logoutBtn").addEventListener("click", onLogout);
  $("#authNavBtn").addEventListener("click", goAuth);
  $all("[data-auth-tab]").forEach(function (b) {
    b.addEventListener("click", function () { switchAuthTab(b.getAttribute("data-auth-tab")); });
  });
  $all("[data-go-auth]").forEach(function (b) { b.addEventListener("click", goAuth); });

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
