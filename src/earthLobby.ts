// Earth lobby: private access, shared seats, base game and Abundance modes.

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
export const EARTH_TAB = "earth_refereed";
export const EARTH_LABEL = "Earth";

// the earth module of Hautefort
export const EARTH = serviceUrl("hautefort/earth/");
// seat tokens, read back by the game page (same origin, same tab)
const SEATS_KEY = "earth_seats";

export interface EarthPlayer {
  nickname: string;
  color: string;
  color_name: string;
  owner: boolean;
  connected: boolean;
  has_key: boolean;
}

export interface EarthGame {
  id: string;
  code: string;
  status: "waiting" | "playing" | "finished";
  turn: number;
  allows_watchers: boolean;
  has_access_key: boolean;
  players: EarthPlayer[];
  open_colors: string[];
  watchers: number;
  version_name?: string;
}

interface Catalog {
  colors: { key: string; name: string }[];
  versions: { key: string; name: string }[];
  default_version?: string;
  extensions?: { key: string; name: string; available: boolean }[];
}

let games: EarthGame[] = [];
let catalog: Catalog | null = null;
let connected = false;
// an administrator may turn the module off (OBG /manage/ pages): its tab goes away
let active = true;
let rerender: () => void = () => {};

export function earthAvailable(): boolean {
  return connected && active;
}

// the games the module lists (not finished, not archived)
export function earthGames(): readonly EarthGame[] {
  return games;
}

export function earthMatches(game: EarthGame, query: string): boolean {
  return matchesSearch(query, game.code, game.players.map((p) => p.nickname));
}

// -------------------------------------------------
// Connection to the earth module of Hautefort
// -------------------------------------------------

async function fetchCatalog(): Promise<Catalog> {
  const response = await fetch(new URL("api/catalog", EARTH), { cache: "no-store" });
  if (!response.ok) throw new Error(`Erreur ${response.status}`);
  return response.json() as Promise<Catalog>;
}

export function startEarthLobby(onChange: () => void): void {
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
    const ws = new WebSocket(lobbySocketUrl(EARTH));
    trackLobbySocket(ws);
    ws.onmessage = (e) => {
      const data = JSON.parse(e.data as string) as { event: string; games?: EarthGame[]; active?: boolean; private?: boolean; restricted?: boolean; authorized?: boolean; documents?: SessionDocument[] };
      if (data.event !== "games") return;
      games = data.games ?? [];
      // absent from an older Hautefort: the module is on
      active = data.active !== false;
      // in prototyping: the lobby locks the tab until its key is given
      setServicePrivate(EARTH, data.private === true);
      // private to the authorization codes: listed under the "Privés" tabs
      setServiceAccess(EARTH, data);
      // its rules and charts, shown above its games
      setServiceDocuments(EARTH, data.documents);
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
  enterServiceGame(EARTH, SEATS_KEY, grant);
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
  let abundance: HTMLInputElement | null = null;
  const colorField = selectField("color", "Couleur", c.colors.map((x) => ({ value: x.key, label: x.name })), c.colors[0]?.key);
  const versionField = selectField("version", "Version", c.versions.map((x) => ({ value: x.key, label: x.name })), c.default_version ?? "standard");
  openModal(
    "Créer une partie — Earth",
    [
      textField("nickname", "Nickname (obligatoire)", "Votre pseudo"),
      textField("key", "Clé d'utilisateur (Optionnel)", "Clé de vérification"),
      textField("access_key", "Clé d'accès au jeu (optionnel)", "Clé d'accès au jeu"),
      colorField,
      versionField,
    ],
    "Créer",
    async (v) => {
      enterGame(
        await postJson(EARTH, "api/games", {
          nickname: v.nickname,
          key: v.key,
          access_key: v.access_key,
          color: v.color,
          version: v.version,
          allows_watchers: watchers?.checked ?? true,
          abundance: abundance?.checked ?? false,
        }),
      );
    },
    (form) => {
      const extension = c.extensions?.find((option) => option.key === "abundance");
      const group = document.createElement("fieldset");
      const legend = document.createElement("legend");
      legend.textContent = "Extension";
      const row = document.createElement("div");
      row.className = "checkbox-row";
      abundance = document.createElement("input");
      abundance.type = "checkbox";
      abundance.id = "earth-abundance";
      abundance.checked = false;
      abundance.disabled = !extension?.available;
      const syncExtension = (): void => {
        const colors = colorField.input as HTMLSelectElement;
        for (const [index, option] of [...colors.options].entries()) option.disabled = index >= 5 && !abundance?.checked;
        if (colors.selectedOptions[0]?.disabled) colors.value = c.colors[0]?.key ?? "red";
        const versions = versionField.input as HTMLSelectElement;
        for (const option of versions.options) if (option.value === "advanced") option.disabled = !abundance?.checked;
        if (versions.selectedOptions[0]?.disabled) versions.value = "standard";
      };
      abundance.addEventListener("change", syncExtension); syncExtension();
      const label = document.createElement("label");
      label.htmlFor = abundance.id;
      label.textContent = "Abondance";
      row.append(abundance, label); group.append(legend, row);
      if (!extension?.available) {
        row.title = "Abondance n’est pas encore disponible.";
        const info = document.createElement("p");
        info.id = "earth-abundance-info";
        info.textContent = row.title;
        abundance.setAttribute("aria-describedby", info.id);
        group.append(info);
      }
      form.append(group);
      watchers = watchersCheckbox(form, "earth-allow-watchers");
    },
  );
}

function openJoinModal(game: EarthGame, role: "player" | "watcher", nickname = ""): void {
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
      await postJson(EARTH, `api/games/${game.id}/join`, {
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

export function renderEarthTab(
  container: HTMLDivElement,
  query: string,
  pager: Pager,
  lockWhenFull: (button: HTMLButtonElement) => HTMLButtonElement,
): void {
  const shown = highlightedFirst(games.filter((game) => earthMatches(game, query)), (game) => game.code);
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
    for (const game of pager.slice(EARTH_TAB, shown)) {
      const row = document.createElement("tr");
      if (isHighlighted(game.code)) row.className = "highlighted";
      const codeCell = document.createElement("td");
      codeCell.textContent = game.code;
      codeCell.title = game.status === "waiting" ? "En attente des joueurs" : `Tour ${game.turn}`;
      if (game.version_name) codeCell.append(` (${game.version_name})`);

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
    const controls = pager.controls(EARTH_TAB, shown.length);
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
