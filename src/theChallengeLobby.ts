// "The Challenge" tab of the lobby, among the refereed games. Its games live in the
// thechallenge module of the Hautefort service, published next to the lobby under
// hautefort/thechallenge/ (same origin: the Raffaillac nginx forwards it). This tab
// lists them, creates and joins them through the API of the module, and opens
// its game page (serviceModal.ts). A game takes 2 to 6 players (basic game: 4 at
// most), each with a color given in turn. Its owner first validates the game (basic or
// advanced) and the composition of the parties on the game page: only then is the game
// listed here, with the seats that game has, and the owner starts it later.

import {
  type Field,
  type SeatGrant,
  enterServiceGame,
  openModal,
  postJson,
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

// A separate identifier keeps this module distinct from any future table version.
export const THE_CHALLENGE_TAB = "the_challenge_refereed";
export const THE_CHALLENGE_LABEL = "The Challenge";

// The Challenge module of Hautefort
export const THE_CHALLENGE = serviceUrl("hautefort/thechallenge/");
// seat tokens, read back by The Challenge game page (same origin, same tab)
const SEATS_KEY = "thechallenge_seats";

export interface TheChallengePlayer {
  nickname: string;
  color: string;
  color_name: string;
  owner: boolean;
  connected: boolean;
  has_key: boolean;
}

export interface TheChallengeGame {
  id: string;
  code: string;
  status: "waiting" | "playing" | "finished";
  turn: number;
  allows_watchers: boolean;
  has_access_key: boolean;
  players: TheChallengePlayer[];
  open_colors: string[];
  // the mode and composition the owner validated (a game is listed only once they are)
  variant: string;
  watchers: number;
}

interface Catalog {
  colors: { key: string; name: string }[];
}

let games: TheChallengeGame[] = [];
let catalog: Catalog | null = null;
let connected = false;
// an administrator may turn the module off (OBG /manage/ pages): its tab goes away
let active = true;
let rerender: () => void = () => {};

export function theChallengeAvailable(): boolean {
  // as the other refereed games: the tab shows once the module answers and is on (OBG /manage/ pages)
  return connected && active;
}

// the games the module lists (not finished, not archived)
export function theChallengeGames(): readonly TheChallengeGame[] {
  return games;
}

export function theChallengeMatches(game: TheChallengeGame, query: string): boolean {
  return matchesSearch(query, game.code, game.players.map((p) => p.nickname));
}

// -------------------------------------------------
// Connection to The Challenge module of Hautefort
// -------------------------------------------------

export function startTheChallengeLobby(onChange: () => void): void {
  rerender = onChange;
  const loadCatalog = (): void => {
    void fetch(new URL("api/catalog", THE_CHALLENGE))
      .then((r) => (r.ok ? (r.json() as Promise<Catalog>) : null))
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
    const ws = new WebSocket(lobbySocketUrl(THE_CHALLENGE));
    trackLobbySocket(ws);
    ws.onmessage = (e) => {
      const data = JSON.parse(e.data as string) as { event: string; games?: TheChallengeGame[]; active?: boolean; private?: boolean; restricted?: boolean; authorized?: boolean; documents?: SessionDocument[] };
      if (data.event !== "games") return;
      games = data.games ?? [];
      // absent from an older Hautefort: the module is on
      active = data.active !== false;
      // in prototyping: the lobby locks the tab until its key is given
      setServicePrivate(THE_CHALLENGE, data.private === true);
      // private to the authorization codes: listed under the "Privés" tabs
      setServiceAccess(THE_CHALLENGE, data);
      // its rules and charts, shown above its games
      setServiceDocuments(THE_CHALLENGE, data.documents);
      connected = true;
      // The initial request may have failed while the new module was starting.
      if (!catalog) loadCatalog();
      delay = 2000;
      rerender();
    };
    ws.onclose = () => {
      // Keep the tab visible with an unavailable message instead of stale games.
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
  enterServiceGame(THE_CHALLENGE, SEATS_KEY, grant);
}

function openCreateModal(): void {
  const c = catalog;
  if (!c) {
    window.alert("Hautefort ne répond pas : impossible de créer une partie.");
    return;
  }
  let watchers: HTMLInputElement | null = null;
  openModal(
    "Créer une partie — The Challenge",
    [
      textField("nickname", "Nickname (obligatoire)", "Votre pseudo"),
      textField("key", "Clé d'utilisateur (Optionnel)", "Clé de vérification"),
      textField("access_key", "Clé d'accès au jeu (optionnel)", "Clé d'accès au jeu"),
    ],
    "Créer",
    async (v) => {
      enterGame(
        await postJson(THE_CHALLENGE, "api/games", {
          nickname: v.nickname,
          key: v.key,
          access_key: v.access_key,
          allows_watchers: watchers?.checked ?? true,
        }),
      );
    },
    (form) => {
      watchers = watchersCheckbox(form, "tc-allow-watchers");
    },
  );
}

function openJoinModal(game: TheChallengeGame, role: "player" | "watcher", nickname = ""): void {
  const comingBack = nickname !== "";
  const fields: Field[] = [textField("nickname", "Nickname (obligatoire)", "Votre pseudo", nickname, comingBack)];
  if (role === "player" || comingBack) fields.push(textField("key", "Clé d'utilisateur (Optionnel)", "Clé de vérification"));
  if (game.has_access_key) fields.push(textField("access_key", "Clé d'accès au jeu", "Clé d'accès au jeu"));
  const title = comingBack ? `Reprendre la place de ${nickname}` : role === "watcher" ? "Regarder la partie" : "Rejoindre la partie";
  openModal(`${title} ${game.code}`, fields, role === "watcher" && !comingBack ? "Regarder" : "Rejoindre", async (v) => {
    enterGame(
      await postJson(THE_CHALLENGE, `api/games/${game.id}/join`, {
        nickname: v.nickname,
        key: v.key ?? "",
        access_key: v.access_key ?? "",
        role,
      }),
    );
  });
}

// -------------------------------------------------
// Tab content
// -------------------------------------------------

export function renderTheChallengeTab(
  container: HTMLDivElement,
  query: string,
  pager: Pager,
  lockWhenFull: (button: HTMLButtonElement) => HTMLButtonElement,
): void {
  if (!connected) {
    const message = document.createElement("p");
    message.textContent = "The Challenge — jeu de base (2 à 4 joueurs) ou avancé (2 à 6 joueurs). Le service de jeu est indisponible ; reconnexion automatique en cours.";
    container.appendChild(message);
    const createBtn = document.createElement("button");
    createBtn.textContent = "Create";
    createBtn.className = "create-game-btn";
    createBtn.disabled = true;
    createBtn.title = "La création sera disponible lorsque le module Hautefort répondra.";
    container.appendChild(createBtn);
    return;
  }
  const shown = highlightedFirst(games.filter((game) => theChallengeMatches(game, query)), (game) => game.code);
  if (shown.length > 0) {
    const table = document.createElement("table");
    table.innerHTML = `
      <thead>
        <tr>
          <th>Code</th>
          <th>Jeu</th>
          <th>Joueurs</th>
          <th>Rejoindre</th>
        </tr>
      </thead>
      <tbody></tbody>
    `;
    const tbody = table.querySelector("tbody") as HTMLTableSectionElement;
    for (const game of pager.slice(THE_CHALLENGE_TAB, shown)) {
      const row = document.createElement("tr");
      if (isHighlighted(game.code)) row.className = "highlighted";
      const codeCell = document.createElement("td");
      codeCell.textContent = game.code;
      codeCell.title = game.status === "waiting" ? "En attente des joueurs" : `Tour ${game.turn}`;

      const variantCell = document.createElement("td");
      variantCell.textContent = game.variant;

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
      row.append(codeCell, variantCell, playersCell, actionCell);
      tbody.appendChild(row);
    }
    container.appendChild(table);
    const controls = pager.controls(THE_CHALLENGE_TAB, shown.length);
    if (controls) container.appendChild(controls);
  } else {
    container.appendChild(emptyListMessage(query));
  }
  const createBtn = document.createElement("button");
  createBtn.textContent = "Create";
  createBtn.className = "create-game-btn";
  createBtn.disabled = catalog === null;
  createBtn.onclick = openCreateModal;
  container.appendChild(lockWhenFull(createBtn));
}
