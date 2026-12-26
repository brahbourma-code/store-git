"use strict";

/* Store Git — interface du catalogue.
   Lit data/store.json (chemin relatif : fonctionne en local, via la
   redirection de ports de GitHub Codespaces et sur GitHub Pages). */

/* Périmètre actuel : Android et Windows uniquement.
   Pour réactiver macOS/Linux, rajouter leurs entrées ici et dans
   PLATFORM_EXTENSIONS (scraper.py), puis relancer le collecteur. */
const PLATFORMS = [
  { id: "all", label: "Toutes" },
  { id: "android", label: "Android" },
  { id: "windows", label: "Windows" },
];
const PLATFORM_LABELS = Object.fromEntries(PLATFORMS.map((p) => [p.id, p.label]));

const state = {
  apps: [], query: "", platform: "all", sort: "stars",
  lang: localStorage.getItem("storegit-lang") || "ar",
};

function descriptionFor(app) {
  return state.lang === "ar" && app.description_ar
    ? app.description_ar
    : (app.description || "");
}

const grid = document.getElementById("grid");
const emptyState = document.getElementById("empty");
const errorState = document.getElementById("error");
const resultCount = document.getElementById("result-count");
const filtersEl = document.getElementById("filters");
const searchInput = document.getElementById("search");
const sortSelect = document.getElementById("sort");
const overlay = document.getElementById("detail-overlay");
const detailContent = document.getElementById("detail-content");

/* ---------- Utilitaires ---------- */

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

function formatNumber(n) {
  return new Intl.NumberFormat("fr-FR", { notation: n >= 10000 ? "compact" : "standard" }).format(n || 0);
}

function formatSize(bytes) {
  if (!bytes && bytes !== 0) return "";
  const units = ["o", "Ko", "Mo", "Go"];
  let size = bytes;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) { size /= 1024; unit += 1; }
  return `${size.toFixed(size >= 100 || unit === 0 ? 0 : 1).replace(".", ",")} ${units[unit]}`;
}

function formatDate(iso) {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date) ? null : date.toLocaleDateString("fr-FR", {
    day: "numeric", month: "short", year: "numeric",
  });
}

function normalize(text) {
  return String(text || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function platformBadges(app) {
  if (!app.platforms?.length) {
    return `<span class="badge">Code source</span>`;
  }
  return app.platforms.map((p) =>
    `<span class="badge"><span class="dot dot-${p}"></span>${PLATFORM_LABELS[p] || p}</span>`
  ).join("");
}

function iconHtml(app, sizeClass) {
  const initial = escapeHtml((app.name || "?").trim().charAt(0).toUpperCase());
  if (app.icon) {
    return `<img src="${escapeHtml(app.icon)}" alt="" loading="lazy"
      class="${sizeClass} rounded-2xl object-cover bg-white/5 border border-line shrink-0"
      onerror="this.outerHTML='<span class=\\'${sizeClass} rounded-2xl bg-accent/20 text-accent grid place-items-center font-extrabold shrink-0\\'>${initial}</span>'" />`;
  }
  return `<span class="${sizeClass} rounded-2xl bg-accent/20 text-accent grid place-items-center font-extrabold shrink-0">${initial}</span>`;
}

/* ---------- Filtres ---------- */

function renderFilters() {
  filtersEl.innerHTML = PLATFORMS.map((p) => {
    const count = p.id === "all"
      ? state.apps.length
      : state.apps.filter((a) => a.platforms?.includes(p.id)).length;
    return `<button class="filter-btn ${state.platform === p.id ? "active" : ""}"
      data-platform="${p.id}" aria-pressed="${state.platform === p.id}">
      ${p.label} <span class="opacity-70 text-xs">${count}</span></button>`;
  }).join("");

  filtersEl.querySelectorAll("[data-platform]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.platform = btn.dataset.platform;
      renderFilters();
      renderGrid();
    });
  });
}

/* ---------- Grille ---------- */

function visibleApps() {
  const query = normalize(state.query.trim());
  const filtered = state.apps.filter((app) => {
    if (state.platform !== "all" && !app.platforms?.includes(state.platform)) return false;
    if (!query) return true;
    const haystack = normalize([
      app.name, app.full_name, app.author, app.description, app.description_ar,
      app.language, ...(app.topics || []),
    ].join(" "));
    return query.split(/\s+/).every((word) => haystack.includes(word));
  });

  const sorters = {
    stars: (a, b) => (b.stars || 0) - (a.stars || 0),
    name: (a, b) => a.name.localeCompare(b.name, "fr"),
    recent: (a, b) => new Date(b.release_date || b.pushed_at || 0) - new Date(a.release_date || a.pushed_at || 0),
  };
  return filtered.sort(sorters[state.sort] || sorters.stars);
}

function cardHtml(app, index) {
  return `
  <article class="app-card" tabindex="0" role="button" data-app="${escapeHtml(app.id)}"
           style="animation-delay:${Math.min(index * 40, 320)}ms"
           aria-label="Voir ${escapeHtml(app.name)}">
    <div class="flex items-start gap-3">
      ${iconHtml(app, "w-14 h-14 text-2xl")}
      <div class="min-w-0">
        <h2 class="font-bold text-lg leading-snug truncate">${escapeHtml(app.name)}</h2>
        <p class="text-sm text-slate-400 truncate">par ${escapeHtml(app.author || "")}</p>
        <p class="text-sm mt-0.5">
          <span class="text-amber-300">★</span> ${formatNumber(app.stars)}
          ${app.latest_version ? `<span class="text-slate-500">·</span> <span class="text-accent font-medium">${escapeHtml(app.latest_version)}</span>` : ""}
        </p>
      </div>
    </div>
    <p dir="auto" class="text-sm text-slate-300 clamp-3 flex-1">${escapeHtml(descriptionFor(app) || "Aucune description fournie par le projet.")}</p>
    <div class="flex flex-wrap gap-1.5">${platformBadges(app)}</div>
    <div class="flex items-center justify-between pt-1">
      <span class="text-xs text-slate-500">${escapeHtml(app.license || "Licence non précisée")}</span>
      <span class="text-sm font-semibold text-accent">Voir & télécharger →</span>
    </div>
  </article>`;
}

function renderGrid() {
  const apps = visibleApps();
  grid.innerHTML = apps.map(cardHtml).join("");
  emptyState.classList.toggle("hidden", apps.length > 0);
  grid.classList.toggle("hidden", apps.length === 0);
  resultCount.textContent = apps.length === state.apps.length
    ? `${apps.length} application${apps.length > 1 ? "s" : ""} au catalogue`
    : `${apps.length} résultat${apps.length > 1 ? "s" : ""} sur ${state.apps.length}`;

  grid.querySelectorAll("[data-app]").forEach((card) => {
    const open = () => { location.hash = `app=${encodeURIComponent(card.dataset.app)}`; };
    card.addEventListener("click", open);
    card.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(); }
    });
  });
}

/* ---------- Vue détaillée ---------- */

function downloadSection(app, platformId) {
  const files = app.downloads?.[platformId] || [];
  if (!files.length) return "";
  const buttons = files.map((file) => `
    <a class="download-btn" href="${escapeHtml(file.url)}" rel="noopener">
      <svg class="w-5 h-5 text-accent shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" d="M12 3v12m0 0 4-4m-4 4-4-4M4 21h16"/>
      </svg>
      <span class="min-w-0 flex-1">
        <span class="block font-medium text-sm truncate">${escapeHtml(file.name)}</span>
        <span class="block text-xs text-slate-400">${[formatSize(file.size), file.download_count ? `${formatNumber(file.download_count)} téléchargements` : ""].filter(Boolean).join(" · ")}</span>
      </span>
      <span class="text-accent font-semibold text-sm shrink-0">Télécharger</span>
    </a>`).join("");
  return `
    <section class="mt-6">
      <h3 class="font-bold flex items-center gap-2">
        <span class="badge"><span class="dot dot-${platformId}"></span>${PLATFORM_LABELS[platformId]}</span>
      </h3>
      <div class="mt-3 grid gap-2">${buttons}</div>
    </section>`;
}

function detailHtml(app) {
  const releaseDate = formatDate(app.release_date);
  const hasDownloads = app.platforms?.length > 0;
  const topics = (app.topics || []).slice(0, 10).map((t) =>
    `<span class="badge">${escapeHtml(t)}</span>`).join("");

  return `
  <div class="p-6 sm:p-8">
    <div class="flex flex-col sm:flex-row gap-5">
      ${iconHtml(app, "w-24 h-24 text-4xl")}
      <div class="min-w-0 flex-1">
        <h2 id="detail-title" class="text-2xl sm:text-3xl font-extrabold leading-tight">${escapeHtml(app.name)}</h2>
        <p class="text-slate-400 mt-1">
          par <a class="text-slate-200 hover:text-accent" href="${escapeHtml(app.author_url || app.url)}" target="_blank" rel="noopener">${escapeHtml(app.author || "")}</a>
          · <span class="text-amber-300">★</span> ${formatNumber(app.stars)}
          · ${formatNumber(app.forks)} forks
        </p>
        <div class="flex flex-wrap gap-1.5 mt-3">${platformBadges(app)}</div>
        <div class="flex flex-wrap gap-2 mt-4">
          <a href="${escapeHtml(app.url)}" target="_blank" rel="noopener"
             class="px-4 py-2 rounded-xl bg-accent text-white font-semibold text-sm hover:bg-green-400 transition">Dépôt GitHub ↗</a>
          ${app.homepage ? `<a href="${escapeHtml(app.homepage)}" target="_blank" rel="noopener"
             class="px-4 py-2 rounded-xl border border-line font-semibold text-sm hover:border-accent hover:text-accent transition">Site officiel ↗</a>` : ""}
          ${app.release_url ? `<a href="${escapeHtml(app.release_url)}" target="_blank" rel="noopener"
             class="px-4 py-2 rounded-xl border border-line font-semibold text-sm hover:border-accent hover:text-accent transition">Release ${escapeHtml(app.latest_version || "")} ↗</a>` : ""}
        </div>
      </div>
    </div>

    <p dir="auto" class="mt-6 text-slate-200 leading-relaxed">${escapeHtml(descriptionFor(app) || "Aucune description fournie par le projet.")}</p>
    ${topics ? `<div class="flex flex-wrap gap-1.5 mt-4">${topics}</div>` : ""}

    <dl class="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-6 text-sm">
      <div class="bg-ink/50 border border-line rounded-xl p-3">
        <dt class="text-slate-500 text-xs">Dernière version</dt>
        <dd class="font-semibold mt-1">${escapeHtml(app.latest_version || "—")}</dd>
      </div>
      <div class="bg-ink/50 border border-line rounded-xl p-3">
        <dt class="text-slate-500 text-xs">Publiée le</dt>
        <dd class="font-semibold mt-1">${releaseDate || "—"}</dd>
      </div>
      <div class="bg-ink/50 border border-line rounded-xl p-3">
        <dt class="text-slate-500 text-xs">Licence</dt>
        <dd class="font-semibold mt-1">${escapeHtml(app.license || "Non précisée")}</dd>
      </div>
      <div class="bg-ink/50 border border-line rounded-xl p-3">
        <dt class="text-slate-500 text-xs">Langage principal</dt>
        <dd class="font-semibold mt-1">${escapeHtml(app.language || "—")}</dd>
      </div>
    </dl>

    ${hasDownloads
      ? `<h3 class="text-xl font-bold mt-8">Téléchargements directs</h3>
         ${["android", "windows"].map((p) => downloadSection(app, p)).join("")}`
      : `<div class="mt-8 border border-line rounded-2xl p-5 bg-ink/50">
           <h3 class="font-bold">Aucun binaire dans la dernière Release GitHub</h3>
           <p class="text-sm text-slate-400 mt-2">
             Ce projet distribue ses installeurs ailleurs (site officiel, magasins d'applications…)
             ou ne publie pas de Release sur GitHub. Consulte son site officiel ou son dépôt.
           </p>
         </div>`}

    ${app.release_notes ? `
      <section class="mt-8">
        <h3 class="text-xl font-bold">Notes de version</h3>
        <div class="release-notes mt-3 border border-line rounded-2xl p-5 bg-ink/50 max-h-72 overflow-y-auto">${escapeHtml(app.release_notes)}</div>
      </section>` : ""}
  </div>`;
}

function openDetail(appId) {
  const app = state.apps.find((a) => a.id.toLowerCase() === String(appId).toLowerCase());
  if (!app) return;
  detailContent.innerHTML = detailHtml(app);
  detailContent.scrollTop = 0;
  overlay.classList.remove("hidden");
  document.body.style.overflow = "hidden";
  document.getElementById("detail-close").focus();
}

function closeDetail() {
  overlay.classList.add("hidden");
  document.body.style.overflow = "";
  if (location.hash.startsWith("#app=")) {
    history.pushState(null, "", location.pathname + location.search);
  }
}

function syncDetailWithHash() {
  const match = location.hash.match(/^#app=(.+)$/);
  if (match) openDetail(decodeURIComponent(match[1]));
  else if (!overlay.classList.contains("hidden")) closeDetail();
}

/* ---------- Démarrage ---------- */

async function loadCatalogue() {
  grid.innerHTML = Array.from({ length: 8 }, () => `<div class="skeleton"></div>`).join("");
  try {
    const response = await fetch("data/store.json", { cache: "no-cache" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const catalogue = await response.json();
    state.apps = Array.isArray(catalogue.apps) ? catalogue.apps : [];

    const updated = formatDate(catalogue.generated_at);
    if (updated) {
      document.getElementById("updated-at").textContent = `Catalogue mis à jour le ${updated}`;
    }
    renderFilters();
    renderGrid();
    syncDetailWithHash();
  } catch (error) {
    console.error("Store Git :", error);
    grid.innerHTML = "";
    resultCount.textContent = "";
    errorState.classList.remove("hidden");
  }
}

let searchTimer;
searchInput.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    state.query = searchInput.value;
    renderGrid();
  }, 120);
});

sortSelect.addEventListener("change", () => {
  state.sort = sortSelect.value;
  renderGrid();
});

document.getElementById("reset").addEventListener("click", () => {
  state.query = "";
  state.platform = "all";
  searchInput.value = "";
  renderFilters();
  renderGrid();
});

document.getElementById("detail-close").addEventListener("click", closeDetail);
document.getElementById("detail-backdrop").addEventListener("click", closeDetail);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !overlay.classList.contains("hidden")) closeDetail();
});
window.addEventListener("hashchange", syncDetailWithHash);

function setLang(lang) {
  state.lang = lang;
  localStorage.setItem("storegit-lang", lang);
  document.querySelectorAll("[data-lang]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.lang === lang);
    btn.setAttribute("aria-pressed", btn.dataset.lang === lang);
  });
  renderGrid();
}

document.querySelectorAll("[data-lang]").forEach((btn) => {
  btn.addEventListener("click", () => setLang(btn.dataset.lang));
});
setLang(state.lang);

loadCatalogue();
