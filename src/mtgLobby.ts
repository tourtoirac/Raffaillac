// "Magic Commander" tab of the lobby, among the refereed games. Its games live in the
// mtg module of the Hautefort service, published next to the lobby under
// hautefort/mtg/ (same origin: the Raffaillac nginx forwards it). This tab
// lists them, creates and joins them through the API of the module, and opens
// its game page (serviceModal.ts). A game is a duel or a Two-Headed Giant (two teams
// of two); each player chooses a Commander deck and a free seat, and the owner starts
// the game on the game page once every seat is taken.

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

// the lobby compares game names whatever their case: not "mtg", a table version may come one day
export const MTG_TAB = "mtg_refereed";
export const MTG_LABEL = "Magic Commander";

// the mtg module of Hautefort
export const MTG = serviceUrl("hautefort/mtg/");
// seat tokens, read back by the Magic game page (same origin, same tab)
const SEATS_KEY = "mtg_seats";

export interface MtgPlayer {
  nickname: string;
  side: string;
  seat: string;
  team: string;
  deck: string;
  deck_name: string;
  owner: boolean;
  connected: boolean;
  has_key: boolean;
}

export interface MtgGame {
  id: string;
  code: string;
  status: "waiting" | "playing" | "finished";
  turn: number;
  mode: string;
  allows_watchers: boolean;
  has_access_key: boolean;
  players: MtgPlayer[];
  open_seats: string[];
  watchers: number;
}

interface Catalog {
  scenarios: { key: string; name: string }[];
  decks: { key: string; name: string }[];
  teams: Record<string, string>;
}

/** a seat as the lobby shows it: its team, and its number in a Two-Headed Giant */
function seatLabel(seat: string, mode: string): string {
  const team = catalog?.teams[seat] ?? "?";
  return mode === "2hg" ? `Équipe ${team} (place ${seat.slice(1)})` : `Joueur ${seat.slice(1)}`;
}

let games: MtgGame[] = [];
let catalog: Catalog | null = null;
let connected = false;
// an administrator may turn the module off (OBG /manage/ pages): its tab goes away
let active = true;
let rerender: () => void = () => {};

export function mtgAvailable(): boolean {
  return connected && active;
}

// the games the module lists (not finished, not archived)
export function mtgGames(): readonly MtgGame[] {
  return games;
}

export function mtgMatches(game: MtgGame, query: string): boolean {
  return matchesSearch(query, game.code, game.players.map((p) => p.nickname));
}

// -------------------------------------------------
// Connection to the mtg module of Hautefort
// -------------------------------------------------

export function startMtgLobby(onChange: () => void): void {
  rerender = onChange;
  void fetch(new URL("api/catalog", MTG))
    .then((r) => (r.ok ? (r.json() as Promise<Catalog>) : null))
    .then((c) => {
      catalog = c;
    })
    .catch(() => {});
  let delay = 2000;
  const open = (): void => {
    // the authorization code given (private games) travels with the socket
    const ws = new WebSocket(lobbySocketUrl(MTG));
    trackLobbySocket(ws);
    ws.onmessage = (e) => {
      const data = JSON.parse(e.data as string) as { event: string; games?: MtgGame[]; active?: boolean; private?: boolean; restricted?: boolean; authorized?: boolean; documents?: SessionDocument[] };
      if (data.event !== "games") return;
      games = data.games ?? [];
      // absent from an older Hautefort: the module is on
      active = data.active !== false;
      // in prototyping: the lobby locks the tab until its key is given
      setServicePrivate(MTG, data.private === true);
      // private to the authorization codes: listed under the "Privés" tabs
      setServiceAccess(MTG, data);
      // its rules and charts, shown above its games
      setServiceDocuments(MTG, data.documents);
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
  enterServiceGame(MTG, SEATS_KEY, grant);
}

function openCreateModal(): void {
  const c = catalog;
  if (!c) {
    window.alert("Hautefort ne répond pas : impossible de créer une partie.");
    return;
  }
  let watchers: HTMLInputElement | null = null;
  openModal(
    "Créer une partie — Magic Commander",
    [
      textField("nickname", "Nickname (obligatoire)", "Votre pseudo"),
      textField("key", "Clé d'utilisateur (Optionnel)", "Clé de vérification"),
      textField("access_key", "Clé d'accès au jeu (optionnel)", "Clé d'accès au jeu"),
      selectField("mode", "Mode", c.scenarios.map((x) => ({ value: x.key, label: x.name })), c.scenarios[0]?.key),
      selectField("seat", "Équipe", [{ value: "p1", label: "Équipe A" }, { value: "p2", label: "Équipe B" }], "p1"),
      selectField("deck", "Deck", c.decks.map((x) => ({ value: x.key, label: x.name })), c.decks[0]?.key),
    ],
    "Créer",
    async (v) => {
      enterGame(
        await postJson(MTG, "api/games", {
          nickname: v.nickname,
          key: v.key,
          access_key: v.access_key,
          mode: v.mode,
          // a duel has no team: the creator takes the first seat
          seat: v.mode === "2hg" ? v.seat : "p1",
          deck: v.deck,
          allows_watchers: watchers?.checked ?? true,
        }),
      );
    },
    (form, fields) => {
      watchers = watchersCheckbox(form, "mtg-allow-watchers");
      // the team is chosen only in a Two-Headed Giant (2 against 2), not in a duel (user, 23/11/2026)
      const mode = fields.get("mode")?.input;
      const seat = fields.get("seat")?.input;
      const seatLabel = seat?.previousElementSibling as HTMLElement | null;
      const showTeam = (): void => {
        const team = mode?.value === "2hg";
        if (seat) seat.style.display = team ? "" : "none";
        if (seatLabel) seatLabel.style.display = team ? "" : "none";
      };
      mode?.addEventListener("change", showTeam);
      showTeam();
    },
  );
}

function openJoinModal(game: MtgGame, role: "player" | "watcher", nickname = ""): void {
  const comingBack = nickname !== "";
  const fields: Field[] = [textField("nickname", "Nickname (obligatoire)", "Votre pseudo", nickname, comingBack)];
  if (role === "player" || comingBack) fields.push(textField("key", "Clé d'utilisateur (Optionnel)", "Clé de vérification"));
  if (game.has_access_key) fields.push(textField("access_key", "Clé d'accès au jeu", "Clé d'accès au jeu"));
  // a new player chooses a free seat (its team) and a deck (lot 1 q2: the same deck may be taken twice)
  if (role === "player" && !comingBack && game.open_seats.length) {
    fields.push(selectField("seat", "Place", game.open_seats.map((k) => ({ value: k, label: seatLabel(k, game.mode) }))));
    fields.push(selectField("deck", "Deck", (catalog?.decks ?? []).map((x) => ({ value: x.key, label: x.name }))));
  }
  const title = comingBack ? `Reprendre la place de ${nickname}` : role === "watcher" ? "Regarder la partie" : "Rejoindre la partie";
  openModal(`${title} ${game.code}`, fields, role === "watcher" && !comingBack ? "Regarder" : "Rejoindre", async (v) => {
    enterGame(
      await postJson(MTG, `api/games/${game.id}/join`, {
        nickname: v.nickname,
        key: v.key ?? "",
        access_key: v.access_key ?? "",
        role,
        seat: v.seat ?? null,
        deck: v.deck ?? null,
      }),
    );
  });
}

// -------------------------------------------------
// Tab content
// -------------------------------------------------

export function renderMtgTab(
  container: HTMLDivElement,
  query: string,
  pager: Pager,
  lockWhenFull: (button: HTMLButtonElement) => HTMLButtonElement,
): void {
  const shown = highlightedFirst(games.filter((game) => mtgMatches(game, query)), (game) => game.code);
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
    for (const game of pager.slice(MTG_TAB, shown)) {
      const row = document.createElement("tr");
      if (isHighlighted(game.code)) row.className = "highlighted";
      const codeCell = document.createElement("td");
      codeCell.textContent = `${game.code} (${game.mode === "2hg" ? "2 contre 2" : "duel"})`;
      codeCell.title = game.status === "waiting" ? "En attente des joueurs" : `Tour ${game.turn}`;

      const playersCell = document.createElement("td");
      for (const player of game.players) {
        // same rule as the OBG tables: a seat in play is green and locked, an
        // empty one can be taken back by its nickname
        const btn = document.createElement("button");
        btn.className = "player-btn" + (player.connected ? " connected" : "");
        btn.textContent = `${player.nickname} (${game.mode === "2hg" ? `équipe ${player.team}, ` : ""}${player.deck_name})`;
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
      if (game.open_seats.length > 0) {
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
    const controls = pager.controls(MTG_TAB, shown.length);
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
