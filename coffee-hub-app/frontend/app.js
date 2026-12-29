"use strict";
/* =====================================================================
   Coffee Hub — aplicativo desktop Linux (Electron) e versão web.
   Base compartilhada: este mesmo código roda nos dois.
   (A versão mobile fica para depois; o frontend já é responsivo.)

   ARQUITETURA (para evoluir sem reescrever a interface)
   ---------------------------------------------------------------------
   - INTERFACE: as funções de renderização, de formulário e showView abaixo desenham as telas
     e respondem aos toques/cliques. Elas leem e escrevem no objeto
     `state` e pedem para salvar através da camada de dados.
   - CAMADA DE DADOS: hoje é o objeto `store` (localStorage, um perfil
     por aparelho, sem login). É o ÚNICO lugar que sabe onde os dados
     moram.
   - PRÓXIMO PASSO — BANCO ONLINE (Supabase): criar um módulo novo,
     `frontend/db.js`, com funções de mesmo espírito, por exemplo:
       db.loadProfile() / db.saveProfile(perfil)
       db.listRecipes() / db.publishRecipe(receita)
       db.listOpinions(recipeId) / db.addOpinion(recipeId, opiniao)
       db.listFavorites() / db.toggleFavorite(recipeId)
       db.listJourney() / db.addJourneyEntry(marco) / db.removeJourneyEntry(id)
     Aí as funções de tela passam a chamar o `db.js` (que fala com o
     Supabase) em vez de `store.set(...)`, e o `state` vira só o cache
     do que veio do banco. A interface em si não precisa mudar.
     O desenho completo (tabelas, segurança/RLS, roteiro) está no plano
     do banco de dados do projeto. Configuração: ver
     `frontend/config.example.js` e `.env.example` (só placeholders — nunca
     coloque chave secreta no código nem no GitHub).
   - O TEMA claro/escuro continua local de propósito: é preferência do
     aparelho, não precisa sincronizar.
   ===================================================================== */

var SEED_RECIPES = [
  { id: "espresso", title: "Espresso clássico", method: "Espresso", time: "2 min", difficulty: "Média",
    description: "A base de tudo: dose dupla, crema dourada e corpo intenso.",
    ingredients: ["18 g de café moído fino", "36 g de bebida na xícara (proporção 1:2)", "Água a 93 °C"],
    steps: ["Distribua e compacte o café no porta-filtro.", "Extraia por 25–30 segundos.", "Confira: 36 g na xícara, crema uniforme. Sirva na hora."] },
  { id: "cappuccino", title: "Cappuccino", method: "Espresso + leite", time: "5 min", difficulty: "Média",
    description: "Partes iguais de espresso, leite vaporizado e espuma.",
    ingredients: ["1 dose de espresso (30 ml)", "60 ml de leite vaporizado", "60 ml de espuma de leite", "Cacau em pó (opcional)"],
    steps: ["Extraia o espresso numa xícara de 180 ml.", "Vaporize o leite até 65 °C, com espuma aveludada.", "Despeje o leite e finalize com a espuma. Polvilhe cacau se quiser."] },
  { id: "latte", title: "Café latte", method: "Espresso + leite", time: "5 min", difficulty: "Fácil",
    description: "Suave e cremoso — o queridinho do latte art.",
    ingredients: ["1 dose dupla de espresso (60 ml)", "180 ml de leite vaporizado", "1 cm de microespuma"],
    steps: ["Extraia o espresso numa xícara de 240 ml.", "Vaporize o leite criando microespuma brilhante.", "Despeje em fio fino e desenhe sua folha de latte art."] },
  { id: "v60", title: "V60 coado", method: "V60", time: "4 min", difficulty: "Média",
    description: "Xícara limpa e aromática, ótima para cafés especiais.",
    ingredients: ["20 g de café moagem média", "300 g de água a 94 °C (1:15)", "Filtro de papel enxaguado"],
    steps: ["Despeje 40 g de água e aguarde 40 s (pré-infusão).", "Despeje o restante em espiral, em 2–3 etapas.", "Termine por volta de 3 min. Agite a jarra e sirva."] },
  { id: "prensa", title: "Prensa francesa", method: "Prensa francesa", time: "6 min", difficulty: "Fácil",
    description: "Corpo pesado e preparo sem mistério.",
    ingredients: ["30 g de café moagem grossa", "450 g de água a 95 °C (1:15)"],
    steps: ["Junte café e água, mexa e tampe sem pressionar.", "Aguarde 4 minutos.", "Pressione devagar e sirva tudo de uma vez."] },
  { id: "moka", title: "Cafeteira italiana (moka)", method: "Moka", time: "8 min", difficulty: "Fácil",
    description: "O cafezinho forte de casa, direto no fogão.",
    ingredients: ["Café moagem média-fina até o filtro", "Água quente até a válvula"],
    steps: ["Encha a base com água quente até a válvula.", "Coloque o café sem compactar e feche bem.", "Fogo baixo; desligue quando começar a borbulhar."] },
  { id: "cold-brew", title: "Cold brew", method: "Imersão fria", time: "12–18 h", difficulty: "Fácil",
    description: "Doçura natural e quase nada de acidez, servido gelado.",
    ingredients: ["80 g de café moagem grossa", "800 g de água em temperatura ambiente (1:10)"],
    steps: ["Misture café e água num pote fechado.", "Deixe de 12 a 18 horas fora da geladeira.", "Coe, guarde na geladeira e sirva com gelo."] }
];

/* ---------- Camada de dados (hoje: localStorage) ----------
   Troca futura para o banco online entra AQUI (ver cabeçalho do arquivo):
   quem chama store.get/store.set não precisa saber onde o dado mora. */
var store = {
  get: function (key, fallback) {
    try { var v = localStorage.getItem("coffeehub:" + key); return v ? JSON.parse(v) : fallback; }
    catch (e) { return fallback; }
  },
  set: function (key, value) {
    try { localStorage.setItem("coffeehub:" + key, JSON.stringify(value)); } catch (e) {}
  }
};

var state = {
  profile: store.get("profile", { name: "", type: "barista", bio: "" }),
  userRecipes: store.get("userRecipes", []),
  favorites: store.get("favorites", []),
  opinions: store.get("opinions", {}),      // recipeId -> [{name, rating, comment}]
  journey: store.get("journey", []),
  theme: store.get("theme", "dark"), // padrão: escuro (preto/marrom); a escolha da pessoa fica salva
  currentRecipeId: null,
  pendingRating: 5
};

function $(sel) { return document.querySelector(sel); }
function $all(sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); }
function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}
function allRecipes() { return SEED_RECIPES.concat(state.userRecipes); }
function findRecipe(id) {
  var list = allRecipes();
  for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
  return null;
}
function isFavorite(id) { return state.favorites.indexOf(id) !== -1; }
function toast(msg) {
  var el = $("#toast"); el.textContent = msg; el.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(function () { el.hidden = true; }, 2600);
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

/* ---------- Receitas ---------- */
function averageRating(id) {
  var list = state.opinions[id] || [];
  if (!list.length) return null;
  var sum = 0; list.forEach(function (o) { sum += o.rating; });
  return (sum / list.length).toFixed(1).replace(".", ",");
}
var animateRecipes = false; // true só ao entrar na tela (não a cada tecla da busca)
function renderRecipes() {
  var q = $("#search").value.trim().toLowerCase();
  var onlyFav = $("#onlyFavorites").checked;
  var list = allRecipes().filter(function (r) {
    if (onlyFav && !isFavorite(r.id)) return false;
    if (!q) return true;
    return (r.title + " " + r.method).toLowerCase().indexOf(q) !== -1;
  });
  $("#emptyRecipes").hidden = list.length > 0;
  $("#recipeGrid").classList.toggle("animate", animateRecipes);
  animateRecipes = false;
  $("#recipeGrid").innerHTML = list.map(function (r, i) {
    var avg = averageRating(r.id);
    return '<button type="button" class="recipe-card" style="--i:' + Math.min(i, 8) +
      '" data-recipe="' + esc(r.id) + '">' +
      '<div class="recipe-art" aria-hidden="true">' + esc(r.title.charAt(0)) + "</div>" +
      '<div class="recipe-body"><h3>' + esc(r.title) + "</h3><p>" + esc(r.description) + "</p>" +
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
  var name = state.profile.name;
  $("#greeting").textContent = name
    ? "Olá, " + name + "! Explore receitas clássicas e as publicadas por você."
    : "Explore receitas clássicas e as publicadas por você.";
}

function starsText(n) {
  var s = ""; for (var i = 1; i <= 5; i++) s += i <= n ? "★" : "☆"; return s;
}
function openRecipe(id) {
  var r = findRecipe(id); if (!r) return;
  state.currentRecipeId = id; state.pendingRating = 5;
  var opinions = state.opinions[id] || [];
  var avg = averageRating(id);
  $("#recipeDetail").innerHTML =
    '<div class="detail-head"><h1>' + esc(r.title) + "</h1><p>" + esc(r.description) + "</p>" +
    '<div class="meta"><span class="tag">' + esc(r.method) + "</span>" +
    (r.time ? '<span class="tag">' + esc(r.time) + "</span>" : "") +
    '<span class="tag">' + esc(r.difficulty) + "</span>" +
    (avg ? '<span class="tag">★ ' + avg + " (" + opinions.length + " opiniões)</span>" : "") +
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
    '<form id="opinionForm" class="form" style="margin-top:16px">' +
    "<label>Sua nota</label>" +
    '<div class="stars-input" id="starsInput">' +
    [1, 2, 3, 4, 5].map(function (n) {
      return '<button type="button" data-star="' + n + '" aria-label="' + n + ' de 5">★</button>';
    }).join("") + "</div>" +
    '<label>Sua opinião<textarea name="comment" rows="2" maxlength="400" required placeholder="O que achou dessa receita?"></textarea></label>' +
    '<button class="primary-btn" type="submit">Enviar opinião</button></form></div>';

  function paintStars() {
    $all("#starsInput button").forEach(function (b) {
      b.classList.toggle("on", Number(b.getAttribute("data-star")) <= state.pendingRating);
    });
  }
  paintStars();
  $all("#starsInput button").forEach(function (b) {
    b.addEventListener("click", function () { state.pendingRating = Number(b.getAttribute("data-star")); paintStars(); });
  });
  $("#favBtn").addEventListener("click", function () {
    if (isFavorite(id)) state.favorites = state.favorites.filter(function (f) { return f !== id; });
    else state.favorites.push(id);
    store.set("favorites", state.favorites);
    openRecipe(id); renderRecipes();
  });
  $("#opinionForm").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var comment = ev.target.comment.value.trim(); if (!comment) return;
    if (!state.opinions[id]) state.opinions[id] = [];
    state.opinions[id].unshift({ name: state.profile.name, rating: state.pendingRating, comment: comment });
    store.set("opinions", state.opinions);
    openRecipe(id); renderRecipes(); toast("Opinião publicada. Obrigado!");
  });
  showView("detail");
}

/* ---------- Publicar ---------- */
function lines(text) {
  return text.split("\n").map(function (s) { return s.trim(); }).filter(Boolean);
}
function onPublish(ev) {
  ev.preventDefault();
  var f = ev.target;
  var recipe = {
    id: "user-" + Date.now(),
    title: f.title.value.trim(), method: f.method.value.trim(),
    time: f.time.value.trim(), difficulty: f.difficulty.value,
    description: f.description.value.trim() || "Receita publicada por você.",
    ingredients: lines(f.ingredients.value), steps: lines(f.steps.value)
  };
  state.userRecipes.unshift(recipe);
  store.set("userRecipes", state.userRecipes);
  f.reset(); renderRecipes(); toast("Receita publicada!");
  openRecipe(recipe.id);
}

/* ---------- Trajetória ---------- */
var animateJourney = false;
function renderJourney() {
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
    b.addEventListener("click", function () {
      state.journey = state.journey.filter(function (i) { return i.id !== b.getAttribute("data-remove"); });
      store.set("journey", state.journey); renderJourney();
    });
  });
}
function onJourney(ev) {
  ev.preventDefault();
  var f = ev.target;
  state.journey.push({ id: "j-" + Date.now(), date: f.date.value,
    title: f.title.value.trim(), description: f.description.value.trim() });
  store.set("journey", state.journey);
  f.reset(); renderJourney(); toast("Marco adicionado à trajetória!");
}

/* ---------- Perfil ---------- */
function fillProfile() {
  var f = $("#profileForm");
  f.name.value = state.profile.name || "";
  f.type.value = state.profile.type || "barista";
  f.bio.value = state.profile.bio || "";
}
function onProfile(ev) {
  ev.preventDefault();
  var f = ev.target;
  state.profile = { name: f.name.value.trim(), type: f.type.value, bio: f.bio.value.trim() };
  store.set("profile", state.profile);
  $("#profileSaved").hidden = false;
  renderRecipes(); toast("Perfil salvo.");
}

/* ---------- Inicialização + splash ---------- */
function init() {
  applyTheme(); fillProfile();
  animateRecipes = true; renderRecipes(); renderJourney();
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
  setTimeout(finishSplash, reduced ? 150 : 2900);
}
document.addEventListener("DOMContentLoaded", init);
