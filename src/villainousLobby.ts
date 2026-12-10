// Disney Villainous lobby: one distinct villain per seat, base game and expansions (2–8 players).

import {
  type Field,
  type SeatGrant,
  enterServiceGame,
  openModal,
  postJson,
  selectField,
  serviceUrl,
  textField,
  watchersCheckbox,
} from "./serviceModal";
import { setServicePrivate } from "./prototype";
import { lobbySocketUrl, reconnectDelay, setServiceAccess, trackLobbySocket } from "./privateAccess";
import { setServiceDocuments } from "./serviceDocuments";
import type { SessionDocument } from "./types";
import { emptyListMessage, highlightedFirst, isHighlighted, matchesSearch } from "./sessionList";
import type { Pager } from "./sessionList";

// not a table game name: the lobby compares game names whatever their case
export const VILLAINOUS_TAB = "villainous_refereed";
export const VILLAINOUS_LABEL = "Villainous";

// the villainous module of Hautefort
export const VILLAINOUS = serviceUrl("hautefort/villainous/");
// seat tokens, read back by the game page (same origin, same tab)
const SEATS_KEY = "villainous_seats";

export interface VillainousPlayer {
  nickname: string;
  color: string;
  color_name: string;
  owner: boolean;
  connected: boolean;
  has_key: boolean;
}

export interface VillainousGame {
  id: string;
  code: string;
  status: "waiting" | "playing" | "finished";
  turn: number;
  allows_watchers: boolean;
  has_access_key: boolean;
  players: VillainousPlayer[];
  open_colors: string[];
  watchers: number;
}

interface Catalog {
  colors: { key: string; name: string; language: "fr" | "en"; custom?: boolean }[];
}

let games: VillainousGame[] = [];
let catalog: Catalog | null = null;
let connected = false;
// an administrator may turn the module off (OBG /manage/ pages): its tab goes away
let active = true;
let rerender: () => void = () => {};

export function villainousAvailable(): boolean {
  return connected && active;
}

// the games the module lists (not finished, not archived)
export function villainousGames(): readonly VillainousGame[] {
  return games;
}

export function villainousMatches(game: VillainousGame, query: string): boolean {
  return matchesSearch(query, game.code, game.players.map((p) => p.nickname));
}

// -------------------------------------------------
// Connection to the villainous module of Hautefort
// -------------------------------------------------

async function fetchCatalog(): Promise<Catalog> {
  const response = await fetch(new URL("api/catalog", VILLAINOUS), { cache: "no-store" });
  if (!response.ok) throw new Error(`Erreur ${response.status}`);
  return response.json() as Promise<Catalog>;
}

export function startVillainousLobby(onChange: () => void): void {
  rerender = onChange;
  const loadCatalog = (): void => {
    void fetchCatalog()
      .then((c) => {
        catalog = c;
        rerender();
      })
      .catch(() => {});
  };
  loadCatalog();
  let delay = 2000;
  const open = (): void => {
    // the authorization code given (private games) travels with the socket
    const ws = new WebSocket(lobbySocketUrl(VILLAINOUS));
    trackLobbySocket(ws);
    ws.onmessage = (e) => {
      const data = JSON.parse(e.data as string) as { event: string; games?: VillainousGame[]; active?: boolean; private?: boolean; restricted?: boolean; authorized?: boolean; documents?: SessionDocument[] };
      if (data.event !== "games") return;
      games = data.games ?? [];
      // absent from an older Hautefort: the module is on
      active = data.active !== false;
      // in prototyping: the lobby locks the tab until its key is given
      setServicePrivate(VILLAINOUS, data.private === true);
      // private to the authorization codes: listed under the "Privés" tabs
      setServiceAccess(VILLAINOUS, data);
      // its rules and charts, shown above its games
      setServiceDocuments(VILLAINOUS, data.documents);
      connected = true;
      // Retry if the module was unavailable when the lobby first opened.
      if (!catalog) loadCatalog();
      delay = 2000;
      rerender();
    };
    ws.onclose = () => {
      // Hautefort down: the tab disappears until it is back
      if (connected) {
        connected = false;
        games = [];
        rerender();
      }
      window.setTimeout(open, reconnectDelay(ws, delay));
      delay = Math.min(delay * 2, 30000);
    };
  };
  open();
}

function enterGame(grant: SeatGrant): void {
  enterServiceGame(VILLAINOUS, SEATS_KEY, grant);
}

// Random draws first, then every villain sorted by name (French collation).
const RANDOM_OPTIONS = [
  { value: "random", label: "Choix aléatoire" },
  { value: "random_official", label: "Aléatoire personnages officiels" },
];

// Custom (fan-made) characters show their name in parentheses.
function villainLabel(x: Catalog["colors"][number]): string {
  return `${x.custom ? `(${x.name})` : x.name} ${x.language.toUpperCase()}`;
}

function sortedVillainOptions(keys: string[]): { value: string; label: string }[] {
  const byKey = new Map((catalog?.colors ?? []).map((x) => [x.key, x]));
  // Sorted by name, so the parentheses do not move custom characters to the top.
  return keys
    .map((k) => ({ value: k, label: byKey.get(k) ? villainLabel(byKey.get(k)!) : k, name: byKey.get(k)?.name ?? k }))
    .sort((a, b) => a.name.localeCompare(b.name, "fr", { sensitivity: "base" }))
    .map(({ value, label }) => ({ value, label }));
}

async function openCreateModal(): Promise<void> {
  let c: Catalog;
  try {
    // A lobby left open across a server update must use its current options.
    c = await fetchCatalog();
    catalog = c;
  } catch {
    window.alert("Hautefort ne répond pas : impossible de créer une partie.");
    return;
  }
  let watchers: HTMLInputElement | null = null;
  const colorField = selectField("color", "Personnage", [
    ...RANDOM_OPTIONS,
    ...sortedVillainOptions(c.colors.map((x) => x.key)),
  ], "random");
  openModal(
    "Créer une partie — Villainous",
    [
      textField("nickname", "Nickname (obligatoire)", "Votre pseudo"),
      textField("key", "Clé d'utilisateur (Optionnel)", "Clé de vérification"),
      textField("access_key", "Clé d'accès au jeu (optionnel)", "Clé d'accès au jeu"),
      colorField,
    ],
    "Créer",
    async (v) => {
      enterGame(
        await postJson(VILLAINOUS, "api/games", {
          nickname: v.nickname,
          key: v.key,
          access_key: v.access_key,
          color: v.color,
          allows_watchers: watchers?.checked ?? true,
        }),
      );
    },
    (form) => {
      watchers = watchersCheckbox(form, "villainous-allow-watchers");
    },
  );
}

function openJoinModal(game: VillainousGame, role: "player" | "watcher", nickname = ""): void {
  const comingBack = nickname !== "";
  const fields: Field[] = [textField("nickname", "Nickname (obligatoire)", "Votre pseudo", nickname, comingBack)];
  if (role === "player" || comingBack) fields.push(textField("key", "Clé d'utilisateur (Optionnel)", "Clé de vérification"));
  if (game.has_access_key) fields.push(textField("access_key", "Clé d'accès au jeu", "Clé d'accès au jeu"));
  // A new player chooses an available villain.
  if (role === "player" && !comingBack && game.open_colors.length) {
    fields.push(selectField("color", "Personnage", [
      ...RANDOM_OPTIONS,
      ...sortedVillainOptions(game.open_colors),
    ], "random"));
  }
  const title = comingBack ? `Reprendre la place de ${nickname}` : role === "watcher" ? "Regarder la partie" : "Rejoindre la partie";
  openModal(`${title} ${game.code}`, fields, role === "watcher" && !comingBack ? "Regarder" : "Rejoindre", async (v) => {
    enterGame(
      await postJson(VILLAINOUS, `api/games/${game.id}/join`, {
        nickname: v.nickname,
        key: v.key ?? "",
        access_key: v.access_key ?? "",
        role,
        color: v.color ?? null,
      }),
    );
  });
}

// -------------------------------------------------
// Tab content
// -------------------------------------------------

export function renderVillainousTab(
  container: HTMLDivElement,
  query: string,
  pager: Pager,
  lockWhenFull: (button: HTMLButtonElement) => HTMLButtonElement,
): void {
  const shown = highlightedFirst(games.filter((game) => villainousMatches(game, query)), (game) => game.code);
  if (shown.length > 0) {
    const table = document.createElement("table");
    table.innerHTML = `
      <thead>
        <tr>
          <th>Code</th>
          <th>Joueurs</th>
          <th>Rejoindre</th>
        </tr>
      </thead>
      <tbody></tbody>
    `;
    const tbody = table.querySelector("tbody") as HTMLTableSectionElement;
    for (const game of pager.slice(VILLAINOUS_TAB, shown)) {
      const row = document.createElement("tr");
      if (isHighlighted(game.code)) row.className = "highlighted";
      const codeCell = document.createElement("td");
      codeCell.textContent = game.code;
      codeCell.title = game.status === "waiting" ? "En attente des joueurs" : "Partie en cours";

      const playersCell = document.createElement("td");
      for (const player of game.players) {
        // same rule as the OBG tables: a seat in play is green and locked, an
        // empty one can be taken back by its nickname
        const btn = document.createElement("button");
        btn.className = "player-btn" + (player.connected ? " connected" : "");
        btn.textContent = `${player.nickname} (${player.color_name})`;
        btn.disabled = player.connected;
        btn.title = player.connected ? "En jeu" : "Rejoindre en tant que " + player.nickname;
        if (!player.connected) btn.onclick = () => openJoinModal(game, "player", player.nickname);
        if (player.owner) {
          const badge = document.createElement("span");
          badge.className = "owner-badge";
          badge.textContent = "(owner)";
          btn.appendChild(badge);
        }
        playersCell.appendChild(btn);
      }

      const actionCell = document.createElement("td");
      actionCell.className = "join-actions";
      if (game.open_colors.length > 0) {
        const joinBtn = document.createElement("button");
        joinBtn.className = "join-session-btn";
        joinBtn.textContent = "Join";
        joinBtn.onclick = () => openJoinModal(game, "player");
        actionCell.appendChild(lockWhenFull(joinBtn));
      }
      if (game.allows_watchers) {
        const watchBtn = document.createElement("button");
        watchBtn.className = "watch-session-btn";
        watchBtn.textContent = "Spectateur";
        watchBtn.onclick = () => openJoinModal(game, "watcher");
        actionCell.appendChild(lockWhenFull(watchBtn));
      }
      row.append(codeCell, playersCell, actionCell);
      tbody.appendChild(row);
    }
    container.appendChild(table);
    const controls = pager.controls(VILLAINOUS_TAB, shown.length);
    if (controls) container.appendChild(controls);
  } else {
    container.appendChild(emptyListMessage(query));
  }
  const createBtn = document.createElement("button");
  createBtn.textContent = "Create";
  createBtn.className = "create-game-btn";
  createBtn.onclick = openCreateModal;
  container.appendChild(lockWhenFull(createBtn));
}
