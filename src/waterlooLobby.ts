// "Napoleon at Waterloo" tab of the lobby, among the refereed games. Its games
// live in the waterloo module of the Hautefort service, published next to the
// lobby under hautefort/waterloo/ (same origin: the Raffaillac nginx forwards it).
// This tab lists them, creates and joins them through the API of the module, and
// opens its game page (serviceModal.ts). The owner picks a side (French or Allied)
// and, as an option, the Grouchy variant; the game starts when the second player
// takes the free side.

import {
  type Field,
  type SeatGrant,
  enterServiceGame,
  openModal,
  postJson,
  serviceUrl,
  selectField,
  textField,
  watchersCheckbox,
} from "./serviceModal";
import { setServicePrivate } from "./prototype";
import { lobbySocketUrl, reconnectDelay, setServiceAccess, trackLobbySocket } from "./privateAccess";
import { setServiceDocuments } from "./serviceDocuments";
import type { SessionDocument } from "./types";
import { emptyListMessage, highlightedFirst, isHighlighted, matchesSearch } from "./sessionList";
import type { Pager } from "./sessionList";

// not "waterloo": the lobby compares game names whatever their case, and the table
// version of the game is named Waterloo in Chabanas
export const WATERLOO_TAB = "waterloo_refereed";
export const WATERLOO_LABEL = "Napoleon at Waterloo";

// the Waterloo module of Hautefort
export const WATERLOO = serviceUrl("hautefort/waterloo/");
// seat tokens, read back by the Waterloo game page (same origin, same tab)
const SEATS_KEY = "waterloo_seats";

export interface WaterlooPlayer {
  nickname: string;
  side: string;
  side_name: string;
  owner: boolean;
  connected: boolean;
  has_key: boolean;
  /** the virtual opponent: its seat cannot be taken */
  bot?: boolean;
}

export interface WaterlooGame {
  id: string;
  code: string;
  status: "waiting" | "playing" | "finished";
  turn: number;
  variant: string | null;
  variant_name: string | null;
  allows_watchers: boolean;
  has_access_key: boolean;
  players: WaterlooPlayer[];
  open_sides: { key: string; name: string }[];
  watchers: number;
}

interface Catalog {
  sides: { key: string; name: string }[];
  variants: { key: string; name: string }[];
  bot_levels?: { key: string; name: string }[];
}

let games: WaterlooGame[] = [];
let catalog: Catalog | null = null;
let connected = false;
// an administrator may turn the module off (OBG /manage/ pages): its tab goes away
let active = true;
let rerender: () => void = () => {};

export function waterlooAvailable(): boolean {
  return connected && active;
}

// the games the module lists (not finished, not archived)
export function waterlooGames(): readonly WaterlooGame[] {
  return games;
}

export function waterlooMatches(game: WaterlooGame, query: string): boolean {
  return matchesSearch(query, game.code, game.players.map((p) => p.nickname));
}

// -------------------------------------------------
// Connection to the Waterloo module of Hautefort
// -------------------------------------------------

export function startWaterlooLobby(onChange: () => void): void {
  rerender = onChange;
  void fetch(new URL("api/catalog", WATERLOO))
    .then((r) => (r.ok ? (r.json() as Promise<Catalog>) : null))
    .then((c) => {
      catalog = c;
    })
    .catch(() => {});
  let delay = 2000;
  const open = (): void => {
    // the authorization code given (private games) travels with the socket
    const ws = new WebSocket(lobbySocketUrl(WATERLOO));
    trackLobbySocket(ws);
    ws.onmessage = (e) => {
      const data = JSON.parse(e.data as string) as { event: string; games?: WaterlooGame[]; active?: boolean; private?: boolean; restricted?: boolean; authorized?: boolean; documents?: SessionDocument[] };
      if (data.event !== "games") return;
      games = data.games ?? [];
      // absent from an older Hautefort: the module is on
      active = data.active !== false;
      // in prototyping: the lobby locks the tab until its key is given
      setServicePrivate(WATERLOO, data.private === true);
      // private to the authorization codes: listed under the "Privés" tabs
      setServiceAccess(WATERLOO, data);
      // its rules and charts, shown above its games
      setServiceDocuments(WATERLOO, data.documents);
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
  enterServiceGame(WATERLOO, SEATS_KEY, grant);
}

function openCreateModal(): void {
  const c = catalog;
  if (!c) {
    window.alert("Hautefort ne répond pas : impossible de créer une partie.");
    return;
  }
  let watchers: HTMLInputElement | null = null;
  openModal(
    "Créer une partie — Napoleon at Waterloo",
    [
      textField("nickname", "Nickname (obligatoire)", "Votre pseudo"),
      textField("key", "Clé d'utilisateur (Optionnel)", "Clé de vérification"),
      selectField("side", "Camp", c.sides.map((s) => ({ value: s.key, label: s.name }))),
      selectField("variant", "Variante", [{ value: "", label: "Partie standard" },
        ...c.variants.map((x) => ({ value: x.key, label: x.name }))]),
      selectField("bot", "Adversaire", [{ value: "", label: "Un autre joueur" },
        ...(c.bot_levels ?? []).map((x) => ({ value: x.key, label: `L'ordinateur (${x.name})` }))]),
      textField("access_key", "Clé d'accès au jeu (optionnel)", "Clé d'accès au jeu"),
    ],
    "Créer",
    async (v) => {
      enterGame(
        await postJson(WATERLOO, "api/games", {
          nickname: v.nickname,
          key: v.key,
          access_key: v.access_key,
          side: v.side,
          variant: v.variant || null,
          bot: v.bot || null,
          allows_watchers: watchers?.checked ?? true,
        }),
      );
    },
    (form) => {
      watchers = watchersCheckbox(form, "wl-allow-watchers");
    },
  );
}

function openJoinModal(game: WaterlooGame, role: "player" | "watcher", nickname = ""): void {
  const comingBack = nickname !== "";
  const fields: Field[] = [textField("nickname", "Nickname (obligatoire)", "Votre pseudo", nickname, comingBack)];
  if (role === "player" || comingBack) fields.push(textField("key", "Clé d'utilisateur (Optionnel)", "Clé de vérification"));
  if (game.has_access_key) fields.push(textField("access_key", "Clé d'accès au jeu", "Clé d'accès au jeu"));
  const title = comingBack ? `Reprendre la place de ${nickname}` : role === "watcher" ? "Regarder la partie" : "Rejoindre la partie";
  openModal(`${title} ${game.code}`, fields, role === "watcher" && !comingBack ? "Regarder" : "Rejoindre", async (v) => {
    enterGame(
      await postJson(WATERLOO, `api/games/${game.id}/join`, {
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

export function renderWaterlooTab(
  container: HTMLDivElement,
  query: string,
  pager: Pager,
  lockWhenFull: (button: HTMLButtonElement) => HTMLButtonElement,
): void {
  const shown = highlightedFirst(games.filter((game) => waterlooMatches(game, query)), (game) => game.code);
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
    for (const game of pager.slice(WATERLOO_TAB, shown)) {
      const row = document.createElement("tr");
      if (isHighlighted(game.code)) row.className = "highlighted";
      const codeCell = document.createElement("td");
      codeCell.textContent = game.code;
      codeCell.title = (game.status === "waiting" ? "En attente de l'adversaire" : `Tour ${game.turn}`) +
        (game.variant_name ? ` · ${game.variant_name}` : "");
      if (game.variant_name) codeCell.textContent = `${game.code} (Grouchy)`;

      const playersCell = document.createElement("td");
      for (const player of game.players) {
        // same rule as the OBG tables: a seat in play is green and locked, an
        // empty one can be taken back by its nickname
        const btn = document.createElement("button");
        btn.className = "player-btn" + (player.connected || player.bot ? " connected" : "");
        btn.textContent = `${player.nickname} (${player.side_name})`;
        btn.disabled = player.connected || !!player.bot;
        btn.title = player.bot ? "Adversaire virtuel" : player.connected ? "En jeu" : "Rejoindre en tant que " + player.nickname;
        if (!player.connected && !player.bot) btn.onclick = () => openJoinModal(game, "player", player.nickname);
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
      if (game.open_sides.length > 0) {
        const joinBtn = document.createElement("button");
        joinBtn.className = "join-session-btn";
        joinBtn.textContent = `Join (${game.open_sides[0].name})`;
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
    const controls = pager.controls(WATERLOO_TAB, shown.length);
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
