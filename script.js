// =============== CONFIG ===============
const API_BASE = "https://api.football-data.org/v4";
const API_KEY  = "d0a8670a9a344bbfbd4b0f395921f953"; // <-- mets ta clé ici

// Top 5 ligues : codes football-data.org
const TOP5 = ["PL", "PD", "SA", "BL1", "FL1"];

// =============== UTILITAIRES ===============
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function fmtDay(d) {
  return d.toLocaleDateString("fr-FR", { weekday: "short", day: "2-digit", month: "2-digit" });
}
function fmtTime(d) {
  return d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
}
function isoDate(d) { return d.toISOString().split("T")[0]; }

// Trouve le lundi de la semaine (Europe/Paris approx locale)
function startOfWeek(date = new Date()) {
  const d = new Date(date);
  const day = (d.getDay() + 6) % 7; // 0=lundi
  d.setHours(12, 0, 0, 0); // éviter décalages
  d.setDate(d.getDate() - day);
  return d;
}
function endOfWeek(date = new Date()) {
  const s = startOfWeek(date);
  const e = new Date(s);
  e.setDate(e.getDate() + 6);
  e.setHours(23, 59, 59, 999);
  return e;
}

// Clé de cache locale par semaine
function weekKey(d) {
  const s = startOfWeek(d);
  const e = endOfWeek(d);
  return `week:${isoDate(s)}_${isoDate(e)}`;
}

// =============== STOCKAGE LOCAL ===============
const STORAGE_KEYS = {
  WATCHED: "watchedMatches",   // objet: { [matchId]: true }
  TEAM:    "followedTeam",     // string
};
function loadWatched() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEYS.WATCHED) || "{}"); }
  catch { return {}; }
}
function saveWatched(obj) {
  localStorage.setItem(STORAGE_KEYS.WATCHED, JSON.stringify(obj));
}
function loadTeam() {
  return localStorage.getItem(STORAGE_KEYS.TEAM) || "";
}
function saveTeam(name) {
  localStorage.setItem(STORAGE_KEYS.TEAM, (name || "").trim());
}

// =============== API ADAPTER (football-data.org) ===============
async function fetchMatchesForWeek(competitions, fromDate, toDate) {
  // football-data permet un filtre par date via matches?dateFrom=YYYY-MM-DD&dateTo=YYYY-MM-DD&competitions=PL,PD,...
  const params = new URLSearchParams({
    dateFrom: isoDate(fromDate),
    dateTo: isoDate(toDate),
    competitions: competitions.join(","),
  });
  const res = await fetch(`${API_BASE}/matches?${params}`, {
    headers: { "X-Auth-Token": API_KEY }
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Erreur API (${res.status}) : ${text}`);
  }
  const data = await res.json();
  // Normalisation minimale
  // data.matches: [{ id, utcDate, status, competition: { code, name }, homeTeam:{name}, awayTeam:{name}, matchday }]
  return data.matches || [];
}

// =============== RENDU ===============
const matchesRoot = $("#matchesRoot");
const weekLabel = $("#weekLabel");
const totalCounter = $("#totalCounter");
const teamCounter = $("#teamCounter");
const teamInput = $("#teamInput");
const saveTeamBtn = $("#saveTeamBtn");
const prevWeekBtn = $("#prevWeekBtn");
const nextWeekBtn = $("#nextWeekBtn");
const leagueFilter = $("#leagueFilter");
const searchInput = $("#searchInput");
const refreshBtn = $("#refreshBtn");

let currentWeekDate = startOfWeek(new Date());  // pivot
let cacheByWeek = new Map(); // weekKey -> { ts, matches }
let watched = loadWatched();

function selectedLeagues() {
  const values = Array.from(leagueFilter.selectedOptions).map(o => o.value);
  return values.length ? values : TOP5;
}

function setWeekLabel(s, e) {
  weekLabel.textContent = `Semaine du ${fmtDay(s)} au ${fmtDay(e)}`;
}

// Compteurs
function recomputeCounters(allMatches) {
  const followedTeam = loadTeam().toLowerCase();
  const watchedIds = new Set(Object.keys(watched).filter(k => watched[k]));
  const total = allMatches.reduce((acc, m) => acc + (watchedIds.has(String(m.id)) ? 1 : 0), 0);
  let teamTotal = 0;
  if (followedTeam) {
    for (const m of allMatches) {
      const seen = watchedIds.has(String(m.id));
      const home = (m.homeTeam?.name || "").toLowerCase();
      const away = (m.awayTeam?.name || "").toLowerCase();
      const involvesTeam = home.includes(followedTeam) || away.includes(followedTeam);
      if (seen && involvesTeam) teamTotal++;
    }
  }
  totalCounter.textContent = String(total);
  teamCounter.textContent = String(teamTotal);
}

function matchCardTemplate(m) {
  const localDate = new Date(m.utcDate);
  const title = `${m.homeTeam?.name || "TBD"} — ${m.awayTeam?.name || "TBD"}`;
  const meta = `J${m.matchday ?? "?"} • ${m.competition?.name ?? m.competition?.code ?? ""}`;
  const time = `${fmtDay(localDate)} • ${fmtTime(localDate)}`;
  const id = String(m.id);
  const checked = !!watched[id];

  const wrapper = document.createElement("div");
  wrapper.className = "match";
  wrapper.innerHTML = `
    <input type="checkbox" ${checked ? "checked" : ""} aria-label="Vu">
    <div>
      <div class="match-title">${title}</div>
      <div class="match-meta">${meta}</div>
    </div>
    <div class="match-time">${time}</div>
  `;

  const checkbox = wrapper.querySelector('input[type="checkbox"]');
  checkbox.addEventListener("change", () => {
    watched[id] = checkbox.checked;
    saveWatched(watched);
    // Recalcul immédiat
    const all = Array.from(matchesRoot.querySelectorAll(".match"));
    // On pourrait recalculer à partir des données en mémoire :
    recomputeCounters(lastFetchedMatches);
  });

  return wrapper;
}

// Groupement par ligue
function groupByLeague(matches) {
  const by = new Map();
  for (const m of matches) {
    const key = m.competition?.code || m.competition?.name || "Compétition";
    if (!by.has(key)) by.set(key, []);
    by.get(key).push(m);
  }
  // tri par date
  for (const arr of by.values()) {
    arr.sort((a, b) => new Date(a.utcDate) - new Date(b.utcDate));
  }
  return by;
}

let lastFetchedMatches = []; // utilisé pour comptage rapide & filtrage

function renderMatches(matches) {
  matchesRoot.innerHTML = "";
  const filterText = (searchInput.value || "").trim().toLowerCase();

  // Filtrage par recherche équipe (client-side)
  const filtered = matches.filter(m => {
    if (!filterText) return true;
    const home = (m.homeTeam?.name || "").toLowerCase();
    const away = (m.awayTeam?.name || "").toLowerCase();
    return home.includes(filterText) || away.includes(filterText);
  });

  const byLeague = groupByLeague(filtered);
  if (!filtered.length) {
    const empty = document.createElement("div");
    empty.className = "league-group";
    empty.innerHTML = `<div class="league-header">Aucun match pour ces filtres</div>`;
    matchesRoot.appendChild(empty);
    return;
  }

  for (const [league, list] of byLeague) {
    const group = document.createElement("section");
    group.className = "league-group";
    const header = document.createElement("div");
    header.className = "league-header";
    header.innerHTML = `<span>${league}</span><span>${list.length} match(s)</span>`;
    const ul = document.createElement("div");
    ul.className = "league-list";

    list.forEach(m => ul.appendChild(matchCardTemplate(m)));

    group.appendChild(header);
    group.appendChild(ul);
    matchesRoot.appendChild(group);
  }
  lastFetchedMatches = matches.slice();
  recomputeCounters(matches);
}

// =============== LOGIQUE DE SEMAINE + CACHE ===============
async function loadWeek(datePivot) {
  const s = startOfWeek(datePivot);
  const e = endOfWeek(datePivot);
  setWeekLabel(s, e);
  const key = weekKey(datePivot);
  const leagues = selectedLeagues();

  // Cache par semaine + sélection ligues (clé simple)
  const compositeKey = `${key}|${leagues.sort().join(",")}`;

  // Essaie cache mémoire puis localStorage session (optionnel)
  if (cacheByWeek.has(compositeKey)) {
    renderMatches(cacheByWeek.get(compositeKey));
    return;
  }

  try {
    matchesRoot.innerHTML = `<div class="league-group"><div class="league-header">Chargement…</div></div>`;
    const matches = await fetchMatchesForWeek(leagues, s, e);
    cacheByWeek.set(compositeKey, matches);
    renderMatches(matches);
  } catch (err) {
    console.error(err);
    matchesRoot.innerHTML = `
      <div class="league-group">
        <div class="league-header">Erreur de chargement</div>
        <div class="league-list" style="padding:12px;">
          <div style="color:#ff9b9b;">${err.message}</div>
          <p style="color:#9aa4b2;margin-top:8px;">
            Vérifie ta clé API dans <code>script.js</code> et que les compétitions sélectionnées existent pour cette semaine.
          </p>
        </div>
      </div>`;
  }
}

// =============== INIT UI ===============
function initUI() {
  // Restitue équipe suivie
  teamInput.value = loadTeam();

  saveTeamBtn.addEventListener("click", () => {
    saveTeam(teamInput.value);
    recomputeCounters(lastFetchedMatches);
  });

  prevWeekBtn.addEventListener("click", () => {
    currentWeekDate.setDate(currentWeekDate.getDate() - 7);
    loadWeek(currentWeekDate);
  });
  nextWeekBtn.addEventListener("click", () => {
    currentWeekDate.setDate(currentWeekDate.getDate() + 7);
    loadWeek(currentWeekDate);
  });

  leagueFilter.addEventListener("change", () => loadWeek(currentWeekDate));
  searchInput.addEventListener("input", () => renderMatches(lastFetchedMatches));
  refreshBtn.addEventListener("click", () => loadWeek(currentWeekDate));
}

// =============== BOOT ===============
initUI();
loadWeek(currentWeekDate);
