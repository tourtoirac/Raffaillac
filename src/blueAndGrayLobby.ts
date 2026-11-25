// "Blue & Gray" tab of the lobby, among the refereed games. Its games live in the
// blueandgray module of the Hautefort service, published next to the lobby under
// hautefort/blueandgray/ (same origin: the Raffaillac nginx forwards it). This tab
// lists them, creates and joins them through the API of the module, and opens its
// game page (serviceModal.ts). The owner picks a battle, a side (Union or Confederate)
// and the optional rules of the battle (check boxes, all off by default); the game
// starts when the second player takes the free side.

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

// same naming as the other refereed games (waterloo_refereed...)
export const BLUE_AND_GRAY_TAB = "blueandgray_refereed";
export const BLUE_AND_GRAY_LABEL = "Blue & Gray";

// the Blue & Gray module of Hautefort
export const BLUE_AND_GRAY = serviceUrl("hautefort/blueandgray/");
// seat tokens, read back by the Blue & Gray game page (same origin, same tab)
const SEATS_KEY = "blueandgray_seats";

export interface BlueAndGrayPlayer {
  nickname: string;
  side: string;
  side_name: string;
  owner: boolean;
  connected: boolean;
  has_key: boolean;
}

export interface BlueAndGrayGame {
  id: string;
  code: string;
  status: "waiting" | "playing" | "finished";
  turn: number;
  battle: string;
  battle_name: string;
  options: string[];
  variant_name: string | null;
  allows_watchers: boolean;
  has_access_key: boolean;
  players: BlueAndGrayPlayer[];
  open_sides: { key: string; name: string }[];
  watchers: number;
}

interface Catalog {
  sides: { key: string; name: string }[];
  battles: { key: string; name: string; options: { key: string; name: string }[] }[];
}

let games: BlueAndGrayGame[] = [];
let catalog: Catalog | null = null;
let connected = false;
// an administrator may turn the module off (OBG /manage/ pages): its tab goes away
let active = true;
let rerender: () => void = () => {};

export function blueAndGrayAvailable(): boolean {
  return connected && active;
}

// the games the module lists (not finished, not archived)
export function blueAndGrayGames(): readonly BlueAndGrayGame[] {
  return games;
}

export function blueAndGrayMatches(game: BlueAndGrayGame, query: string): boolean {
  return matchesSearch(query, game.code, game.players.map((p) => p.nickname));
}

// -------------------------------------------------
// Connection to the Blue & Gray module of Hautefort
// -------------------------------------------------

export function startBlueAndGrayLobby(onChange: () => void): void {
  rerender = onChange;
  void fetch(new URL("api/catalog", BLUE_AND_GRAY))
    .then((r) => (r.ok ? (r.json() as Promise<Catalog>) : null))
    .then((c) => {
      catalog = c;
    })
    .catch(() => {});
  let delay = 2000;
  const open = (): void => {
    // the authorization code given (private games) travels with the socket
    const ws = new WebSocket(lobbySocketUrl(BLUE_AND_GRAY));
    trackLobbySocket(ws);
    ws.onmessage = (e) => {
      const data = JSON.parse(e.data as string) as { event: string; games?: BlueAndGrayGame[]; active?: boolean; private?: boolean; restricted?: boolean; authorized?: boolean; documents?: SessionDocument[] };
      if (data.event !== "games") return;
      games = data.games ?? [];
      // absent from an older Hautefort: the module is on
      active = data.active !== false;
      // in prototyping: the lobby locks the tab until its key is given
      setServicePrivate(BLUE_AND_GRAY, data.private === true);
      // private to the authorization codes: listed under the "Privés" tabs
      setServiceAccess(BLUE_AND_GRAY, data);
      // its rules and charts, shown above its games
      setServiceDocuments(BLUE_AND_GRAY, data.documents);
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
  enterServiceGame(BLUE_AND_GRAY, SEATS_KEY, grant);
}

function openCreateModal(): void {
  const c = catalog;
  if (!c || !c.battles.length) {
    window.alert("Hautefort ne répond pas : impossible de créer une partie.");
    return;
  }
  let watchers: HTMLInputElement | null = null;
  // the optional rules of the chosen battle, as check boxes (all off: the historical game)
  let optionBoxes: { key: string; box: HTMLInputElement }[] = [];
  openModal(
    "Créer une partie — Blue & Gray",
    [
      textField("nickname", "Nickname (obligatoire)", "Votre pseudo"),
      textField("key", "Clé d'utilisateur (Optionnel)", "Clé de vérification"),
      selectField("battle", "Bataille", c.battles.map((b) => ({ value: b.key, label: b.name }))),
      selectField("side", "Camp", c.sides.map((s) => ({ value: s.key, label: s.name }))),
      textField("access_key", "Clé d'accès au jeu (optionnel)", "Clé d'accès au jeu"),
    ],
    "Créer",
    async (v) => {
      enterGame(
        await postJson(BLUE_AND_GRAY, "api/games", {
          nickname: v.nickname,
          key: v.key,
          access_key: v.access_key,
          battle: v.battle,
          side: v.side,
          options: optionBoxes.filter((o) => o.box.checked).map((o) => o.key),
          allows_watchers: watchers?.checked ?? true,
        }),
      );
    },
    (form, fields) => {
      const box = document.createElement("div");
      box.className = "bg-options";
      form.appendChild(box);
      const select = fields.get("battle")?.input as HTMLSelectElement | undefined;
      const fill = (): void => {
        const battle = c.battles.find((b) => b.key === (select?.value ?? c.battles[0].key)) ?? c.battles[0];
        box.replaceChildren();
        optionBoxes = [];
        if (battle.options.length) {
          const title = document.createElement("label");
          title.textContent = "Règles optionnelles (décochées : partie historique)";
          box.appendChild(title);
        }
        battle.options.forEach((o, i) => {
          const row = document.createElement("div");
          row.className = "checkbox-row";
          const input = document.createElement("input");
          input.type = "checkbox";
          input.id = `bg-option-${i}`;
          const label = document.createElement("label");
          label.htmlFor = input.id;
          label.textContent = o.name;
          row.append(input, label);
          box.appendChild(row);
          optionBoxes.push({ key: o.key, box: input });
        });
      };
      select?.addEventListener("change", fill);
      fill();
      watchers = watchersCheckbox(form, "bg-allow-watchers");
    },
  );
}

function openJoinModal(game: BlueAndGrayGame, role: "player" | "watcher", nickname = ""): void {
  const comingBack = nickname !== "";
  const fields: Field[] = [textField("nickname", "Nickname (obligatoire)", "Votre pseudo", nickname, comingBack)];
  if (role === "player" || comingBack) fields.push(textField("key", "Clé d'utilisateur (Optionnel)", "Clé de vérification"));
  if (game.has_access_key) fields.push(textField("access_key", "Clé d'accès au jeu", "Clé d'accès au jeu"));
  const title = comingBack ? `Reprendre la place de ${nickname}` : role === "watcher" ? "Regarder la partie" : "Rejoindre la partie";
  openModal(`${title} ${game.code}`, fields, role === "watcher" && !comingBack ? "Regarder" : "Rejoindre", async (v) => {
    enterGame(
      await postJson(BLUE_AND_GRAY, `api/games/${game.id}/join`, {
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

export function renderBlueAndGrayTab(
  container: HTMLDivElement,
  query: string,
  pager: Pager,
  lockWhenFull: (button: HTMLButtonElement) => HTMLButtonElement,
): void {
  const shown = highlightedFirst(games.filter((game) => blueAndGrayMatches(game, query)), (game) => game.code);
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
    for (const game of pager.slice(BLUE_AND_GRAY_TAB, shown)) {
      const row = document.createElement("tr");
      if (isHighlighted(game.code)) row.className = "highlighted";
      const codeCell = document.createElement("td");
      codeCell.textContent = game.code;
      codeCell.title = (game.status === "waiting" ? "En attente de l'adversaire" : `Tour ${game.turn}`) +
        (game.variant_name ? ` · ${game.variant_name}` : "");
      codeCell.textContent = `${game.code} (${game.battle_name})`;

      const playersCell = document.createElement("td");
      for (const player of game.players) {
        // same rule as the OBG tables: a seat in play is green and locked, an
        // empty one can be taken back by its nickname
        const btn = document.createElement("button");
        btn.className = "player-btn" + (player.connected ? " connected" : "");
        btn.textContent = `${player.nickname} (${player.side_name})`;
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
    const controls = pager.controls(BLUE_AND_GRAY_TAB, shown.length);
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
