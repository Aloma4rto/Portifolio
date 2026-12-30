"use strict";
/* =====================================================================
   Coffee Hub — site web (e base compartilhada do app Linux).
   HTML/CSS/JavaScript puro, sem build: funciona como arquivos
   estáticos (ex.: GitHub Pages servindo a pasta frontend/).

   DADOS: Supabase (Postgres + Auth), projeto coffee-hub em São Paulo.
   - Visitante deslogado lê receitas e opiniões (leitura pública).
   - Logado publica receitas, opina (uma opinião por pessoa por
     receita), favorita (privado), registra a trajetória (privada) e
     edita o perfil. Barista e consumidor têm as mesmas permissões.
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
  if (/password.*(short|weak|at least)/i.test(m)) return "Senha muito curta ou fraca. Use pelo menos 6 caracteres.";
  if (/rate limit|too many/i.test(m)) return "Muitas tentativas em pouco tempo. Aguarde um pouco e tente de novo.";
  if (/failed to fetch|network/i.test(m)) return "Falha de conexão. Verifique sua internet e tente de novo.";
  return fallback || "Algo deu errado. Tente de novo em instantes.";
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
function applyTheme() {
  document.documentElement.setAttribute("data-theme", state.theme);
  var label = state.theme === "dark" ? "Tema claro" : "Tema escuro";
  $("#themeToggle").textContent = label;
  $all("[data-theme-toggle]").forEach(function (b) { b.textContent = label; });
}
function toggleTheme() {
  state.theme = state.theme === "dark" ? "light" : "dark";
  store.set("theme", state.theme); applyTheme();
}

/* ---------- Navegação ---------- */
function showView(name) {
  $all(".view").forEach(function (v) { v.classList.toggle("active", v.id === "view-" + name); });
  $all(".nav-btn").forEach(function (b) { b.classList.toggle("active", b.getAttribute("data-view") === name); });
  if (name === "home") { animateRecipes = true; renderRecipes(); }
  if (name === "journey") { animateJourney = true; renderJourney(); }
  window.scrollTo(0, 0);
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
    createdAt: row.created_at || ""
  };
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
    return '<button type="button" class="recipe-card" style="--i:' + Math.min(i, 8) +
      '" data-recipe="' + esc(r.id) + '">' +
      '<div class="recipe-art" aria-hidden="true">' + esc(r.title.charAt(0)) + "</div>" +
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

  $("#recipeDetail").innerHTML =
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
  setBusy(f, true);
  setStatus("#publishStatus", "Publicando sua receita…");
  try {
    var res = await db.from("recipes").insert({
      author_id: state.user.id,
      is_official: false,
      title: f.title.value.trim(),
      method: f.method.value.trim(),
      prep_time: f.time.value.trim(),
      difficulty: f.difficulty.value,
      description: f.description.value.trim(),
      ingredients: ingredients,
      steps: steps
    }).select().single();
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
    setStatus("#publishStatus",
      friendlyError(err, "Não consegui publicar sua receita. Tente de novo."), true);
  } finally { setBusy(f, false); }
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

  $all(".nav-btn").forEach(function (b) {
    b.addEventListener("click", function () { showView(b.getAttribute("data-view")); });
  });
  $("#themeToggle").addEventListener("click", toggleTheme);
  $all("[data-theme-toggle]").forEach(function (b) { b.addEventListener("click", toggleTheme); });
  $("#search").addEventListener("input", renderRecipes);
  $("#onlyFavorites").addEventListener("change", renderRecipes);
  $("#backBtn").addEventListener("click", function () { showView("home"); });
  $("#publishForm").addEventListener("submit", onPublish);
  $("#journeyForm").addEventListener("submit", onJourney);
  $("#profileForm").addEventListener("submit", onProfile);
  $("#loginForm").addEventListener("submit", onLogin);
  $("#signupForm").addEventListener("submit", onSignup);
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
