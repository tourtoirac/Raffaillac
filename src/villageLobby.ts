// "The Village" tab of the lobby, among the refereed games. Its games live in the
// village module of the Hautefort service, published next to the lobby under
// hautefort/village/ (same origin: the Raffaillac nginx forwards it). This tab
// lists them, creates and joins them through the API of the module, and opens
// its game page (serviceModal.ts). A game takes 2 to 4 players, each with a
// colour chosen among the free ones, and starts when its owner says so on the game page.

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

// not "village": the lobby compares game names whatever their case, and a table
// version of the game may come one day in Chabanas
export const VILLAGE_TAB = "village_refereed";
export const VILLAGE_LABEL = "The Village";

// the village module of Hautefort
export const VILLAGE = serviceUrl("hautefort/village/");
// seat tokens, read back by The Village game page (same origin, same tab)
const SEATS_KEY = "village_seats";

export interface VillagePlayer {
  nickname: string;
  color: string;
  color_name: string;
  owner: boolean;
  connected: boolean;
  has_key: boolean;
}

export interface VillageGame {
  id: string;
  code: string;
  status: "waiting" | "playing" | "finished";
  turn: number;
  allows_watchers: boolean;
  has_access_key: boolean;
  players: VillagePlayer[];
  open_colors: string[];
  watchers: number;
  variant_name?: string | null;
}

interface Catalog {
  colors: { key: string; name: string }[];
  /** Village Inn, Village Port, Life Goals, promotional customers (lot 7.2 i1) */
  options?: { key: string; name: string }[];
}

let games: VillageGame[] = [];
let catalog: Catalog | null = null;
let connected = false;
// an administrator may turn the module off (OBG /manage/ pages): its tab goes away
let active = true;
let rerender: () => void = () => {};

export function villageAvailable(): boolean {
  return connected && active;
}

// the games the module lists (not finished, not archived)
export function villageGames(): readonly VillageGame[] {
  return games;
}

export function villageMatches(game: VillageGame, query: string): boolean {
  return matchesSearch(query, game.code, game.players.map((p) => p.nickname));
}

// -------------------------------------------------
// Connection to the village module of Hautefort
// -------------------------------------------------

export function startVillageLobby(onChange: () => void): void {
  rerender = onChange;
  void fetch(new URL("api/catalog", VILLAGE))
    .then((r) => (r.ok ? (r.json() as Promise<Catalog>) : null))
    .then((c) => {
      catalog = c;
    })
    .catch(() => {});
  let delay = 2000;
  const open = (): void => {
    // the authorization code given (private games) travels with the socket
    const ws = new WebSocket(lobbySocketUrl(VILLAGE));
    trackLobbySocket(ws);
    ws.onmessage = (e) => {
      const data = JSON.parse(e.data as string) as { event: string; games?: VillageGame[]; active?: boolean; private?: boolean; restricted?: boolean; authorized?: boolean; documents?: SessionDocument[] };
      if (data.event !== "games") return;
      games = data.games ?? [];
      // absent from an older Hautefort: the module is on
      active = data.active !== false;
      // in prototyping: the lobby locks the tab until its key is given
      setServicePrivate(VILLAGE, data.private === true);
      // private to the authorization codes: listed under the "Privés" tabs
      setServiceAccess(VILLAGE, data);
      // its rules and charts, shown above its games
      setServiceDocuments(VILLAGE, data.documents);
      connected = true;
      delay = 2000;
      rerender();
    };
    ws.onclose = () => {
      // Hautefort down: the tab disappears until it is back
      if (connected) {
        connected = false;
        rerender();
      }
      window.setTimeout(open, reconnectDelay(ws, delay));
      delay = Math.min(delay * 2, 30000);
    };
  };
  open();
}

function enterGame(grant: SeatGrant): void {
  enterServiceGame(VILLAGE, SEATS_KEY, grant);
}

function openCreateModal(): void {
  const c = catalog;
  if (!c) {
    window.alert("Hautefort ne répond pas : impossible de créer une partie.");
    return;
  }
  let watchers: HTMLInputElement | null = null;
  const optionBoxes = new Map<string, HTMLInputElement>();
  openModal(
    "Créer une partie — The Village",
    [
      textField("nickname", "Nickname (obligatoire)", "Votre pseudo"),
      textField("key", "Clé d'utilisateur (Optionnel)", "Clé de vérification"),
      textField("access_key", "Clé d'accès au jeu (optionnel)", "Clé d'accès au jeu"),
      selectField("color", "Couleur", c.colors.map((x) => ({ value: x.key, label: x.name })), c.colors[0]?.key),
    ],
    "Créer",
    async (v) => {
      enterGame(
        await postJson(VILLAGE, "api/games", {
          nickname: v.nickname,
          key: v.key,
          access_key: v.access_key,
          color: v.color,
          options: Object.fromEntries([...optionBoxes].map(([k, box]) => [k, box.checked])),
          allows_watchers: watchers?.checked ?? true,
        }),
      );
    },
    (form) => {
      // the expansions, combinable, 2 to 5 players (lot 7.2 i1)
      for (const o of c.options ?? []) {
        const row = document.createElement("div");
        row.className = "checkbox-row";
        const box = document.createElement("input");
        box.type = "checkbox";
        box.id = `vg-option-${o.key}`;
        const label = document.createElement("label");
        label.htmlFor = box.id;
        label.textContent = o.name;
        row.append(box, label);
        form.appendChild(row);
        optionBoxes.set(o.key, box);
      }
      watchers = watchersCheckbox(form, "vg-allow-watchers");
    },
  );
}

function openJoinModal(game: VillageGame, role: "player" | "watcher", nickname = ""): void {
  const comingBack = nickname !== "";
  const fields: Field[] = [textField("nickname", "Nickname (obligatoire)", "Votre pseudo", nickname, comingBack)];
  if (role === "player" || comingBack) fields.push(textField("key", "Clé d'utilisateur (Optionnel)", "Clé de vérification"));
  if (game.has_access_key) fields.push(textField("access_key", "Clé d'accès au jeu", "Clé d'accès au jeu"));
  // a new player chooses a free colour
  if (role === "player" && !comingBack && game.open_colors.length) {
    const names = new Map((catalog?.colors ?? []).map((x) => [x.key, x.name]));
    fields.push(selectField("color", "Couleur", game.open_colors.map((k) => ({ value: k, label: names.get(k) ?? k }))));
  }
  const title = comingBack ? `Reprendre la place de ${nickname}` : role === "watcher" ? "Regarder la partie" : "Rejoindre la partie";
  openModal(`${title} ${game.code}`, fields, role === "watcher" && !comingBack ? "Regarder" : "Rejoindre", async (v) => {
    enterGame(
      await postJson(VILLAGE, `api/games/${game.id}/join`, {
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

export function renderVillageTab(
  container: HTMLDivElement,
  query: string,
  pager: Pager,
  lockWhenFull: (button: HTMLButtonElement) => HTMLButtonElement,
): void {
  const shown = highlightedFirst(games.filter((game) => villageMatches(game, query)), (game) => game.code);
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
    for (const game of pager.slice(VILLAGE_TAB, shown)) {
      const row = document.createElement("tr");
      if (isHighlighted(game.code)) row.className = "highlighted";
      const codeCell = document.createElement("td");
      codeCell.textContent = game.variant_name ? `${game.code} (${game.variant_name})` : game.code;
      codeCell.title = game.status === "waiting" ? "En attente des joueurs" : `Tour ${game.turn}`;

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
    const controls = pager.controls(VILLAGE_TAB, shown.length);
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
