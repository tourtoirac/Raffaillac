// "Star Fleet Battles" tab of the lobby, among the refereed wargames. Its games live in
// the starfleet module of the Hautefort service, published next to the lobby under
// hautefort/starfleet/ (same origin: the Raffaillac nginx forwards it). This tab lists
// them, creates them through the API of the module, and opens its game page
// (serviceModal.ts). The owner picks the map edge (fixed or floating), the weapons
// status at start and the kind of game (lot 2 of the module): "Affrontement libre"
// (b1, b3: 2 to 4 named sides, the owner's side, a points limit per player; the others
// join in the side they choose while the game waits for its players), "Seul
// (entraînement)" (b2: the single seat of step 1) or "Choisir un scénario" (offered,
// not available yet).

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

// not "starfleet": the lobby compares game names whatever their case, and a table
// version of the game may exist in Chabanas
export const STAR_FLEET_TAB = "starfleet_refereed";
export const STAR_FLEET_LABEL = "Star Fleet Battles";

// the Star Fleet Battles module of Hautefort
export const STAR_FLEET = serviceUrl("hautefort/starfleet/");
// seat tokens, read back by the game page (same origin, same tab)
const SEATS_KEY = "starfleet_seats";

export interface StarFleetPlayer {
  nickname: string;
  side: string;
  camp: string | null;
  owner: boolean;
  connected: boolean;
  has_key: boolean;
}

export interface StarFleetGame {
  id: string;
  code: string;
  status: "waiting" | "playing" | "finished";
  turn: number;
  variant: string | null;
  variant_name: string | null;
  allows_watchers: boolean;
  has_access_key: boolean;
  players: StarFleetPlayer[];
  open_sides: { key: string; name: string; players: number }[];
  sides: { key: string; name: string }[];
  points: number | null;
  watchers: number;
}

interface Catalog {
  options: {
    map: { key: string; name: string }[];
    weapons_status: { key: number; name: string }[];
    // speed of the drones (i2, FD10.33-FD10.35), absent from a catalog older than step 3.2
    drone_speed?: { key: string; name: string; speed: number }[];
    drone_speed_default?: string;
    // lot 3.6 k3: standard cloak or hidden movement (G13.61), absent from a catalog older than step 3.6
    cloak?: { key: string; name: string }[];
    sides: { min: number; max: number; max_per_side: number; max_players: number };
    points: { min: number; max: number; default: number };
    empires?: string[]; // nationalities of the catalog ships
  };
}

const DEFAULT_SIDE_NAMES = ["Fédération", "Klingons", "Romuliens", "Kzintis"];

let games: StarFleetGame[] = [];
let catalog: Catalog | null = null;
let connected = false;
// an administrator may turn the module off (OBG /manage/ pages): its tab goes away
let active = true;
let rerender: () => void = () => {};

export function starFleetAvailable(): boolean {
  return connected && active;
}

// the games the module lists (not finished, not archived)
export function starFleetGames(): readonly StarFleetGame[] {
  return games;
}

export function starFleetMatches(game: StarFleetGame, query: string): boolean {
  return matchesSearch(query, game.code, game.players.map((p) => p.nickname));
}

// -------------------------------------------------
// Connection to the Star Fleet Battles module of Hautefort
// -------------------------------------------------

export function startStarFleetLobby(onChange: () => void): void {
  rerender = onChange;
  void fetch(new URL("api/catalog", STAR_FLEET))
    .then((r) => (r.ok ? (r.json() as Promise<Catalog>) : null))
    .then((c) => {
      catalog = c;
    })
    .catch(() => {});
  let delay = 2000;
  const open = (): void => {
    // the authorization code given (private games) travels with the socket
    const ws = new WebSocket(lobbySocketUrl(STAR_FLEET));
    trackLobbySocket(ws);
    ws.onmessage = (e) => {
      const data = JSON.parse(e.data as string) as { event: string; games?: StarFleetGame[]; active?: boolean; private?: boolean; restricted?: boolean; authorized?: boolean; documents?: SessionDocument[] };
      if (data.event !== "games") return;
      games = data.games ?? [];
      // absent from an older Hautefort: the module is on
      active = data.active !== false;
      // in prototyping: the lobby locks the tab until its key is given
      setServicePrivate(STAR_FLEET, data.private === true);
      // private to the authorization codes: listed under the "Privés" tabs
      setServiceAccess(STAR_FLEET, data);
      // its rules and charts, shown above its games
      setServiceDocuments(STAR_FLEET, data.documents);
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
  enterServiceGame(STAR_FLEET, SEATS_KEY, grant);
}

function openCreateModal(): void {
  const c = catalog;
  if (!c) {
    window.alert("Hautefort ne répond pas : impossible de créer une partie.");
    return;
  }
  let watchers: HTMLInputElement | null = null;
  // b3: the kind of game; a scenario is offered but cannot be chosen yet
  const kind = selectField("mode", "Partie", [
    { value: "free", label: "Affrontement libre" },
    { value: "training", label: "Seul (entraînement)" },
    { value: "scenario", label: "Choisir un scénario (bientôt)" },
  ]);
  ((kind.input as HTMLSelectElement).options[2]).disabled = true;
  // b1: the sides of a free battle, their names and the side of the owner; b3: the points per player
  const battle = document.createElement("div");
  battle.className = "sfb-battle";
  const count = document.createElement("select");
  for (let n = c.options.sides.min; n <= c.options.sides.max; n++) count.append(new Option(`${n} camps`, String(n)));
  const names = document.createElement("div");
  const mine = document.createElement("select");
  const points = document.createElement("input");
  points.type = "number";
  points.min = String(c.options.points.min);
  points.max = String(c.options.points.max);
  points.step = "10";
  points.value = String(c.options.points.default);
  const nameInputs: HTMLInputElement[] = [];
  // user request 2026-11-13: each side has a nationality; its players only buy ships of that empire
  const empires = c.options.empires ?? [];
  const empireSelect = (i: number): HTMLSelectElement => {
    const select = document.createElement("select");
    select.title = "Nationalité : seuls les vaisseaux de cette nationalité sont proposés";
    for (const e of empires) select.append(new Option(e, e));
    if (empires.length) select.value = empires[i % empires.length];
    return select;
  };
  const empireSelects: HTMLSelectElement[] = [];
  const sideRows: HTMLDivElement[] = [];
  const renderSides = (): void => {
    const n = Number(count.value);
    while (nameInputs.length < n) {
      const input = document.createElement("input");
      input.type = "text";
      input.maxLength = 30;
      input.value = DEFAULT_SIDE_NAMES[nameInputs.length] ?? `Camp ${nameInputs.length + 1}`;
      input.oninput = renderMine;
      const select = empireSelect(nameInputs.length);
      const row = document.createElement("div");
      row.className = "sfb-side";
      row.style.cssText = "display:flex;gap:6px;margin-bottom:4px";
      row.append(input, select);
      nameInputs.push(input);
      empireSelects.push(select);
      sideRows.push(row);
    }
    nameInputs.length = n;
    empireSelects.length = n;
    sideRows.length = n;
    names.replaceChildren(...sideRows);
    renderMine();
  };
  const renderMine = (): void => {
    const keep = mine.value;
    mine.replaceChildren(...nameInputs.map((input, i) => new Option(input.value.trim() || `Camp ${i + 1}`, `c${i + 1}`)));
    if ([...mine.options].some((o) => o.value === keep)) mine.value = keep;
  };
  count.onchange = renderSides;
  const label = (text: string): HTMLLabelElement => {
    const l = document.createElement("label");
    l.textContent = text;
    return l;
  };
  // b11: optional turn limit (empty = none)
  const turnLimit = document.createElement("input");
  turnLimit.type = "number";
  turnLimit.min = "1";
  turnLimit.max = "99";
  turnLimit.placeholder = "aucune";
  battle.append(label("Nombre de camps"), count, label("Noms et nationalités des camps"), names, label("Votre camp"), mine,
    label("Points par joueur (BPV, S2.1)"), points, label("Limite de tours (optionnel)"), turnLimit);
  // lot 3.6 k3: the optional hidden movement of the cloaked ships, the server being the judge (free battles only)
  const cloakRule = document.createElement("select");
  for (const o of c.options.cloak ?? []) cloakRule.append(new Option(o.name, o.key));
  if (c.options.cloak?.length) battle.append(label("Occultation"), cloakRule);
  renderSides();
  // training: the nationality of the single player
  const solo = document.createElement("div");
  solo.className = "sfb-battle";
  const soloEmpire = empireSelect(0);
  solo.append(label("Nationalité"), soloEmpire);
  const showKind = (): void => {
    battle.hidden = kind.input.value !== "free";
    solo.hidden = kind.input.value !== "training" || !empires.length;
  };
  kind.input.addEventListener("change", showKind);
  showKind();
  openModal(
    "Créer une partie — Star Fleet Battles",
    [
      textField("nickname", "Nickname (obligatoire)", "Votre pseudo"),
      textField("key", "Clé d'utilisateur (Optionnel)", "Clé de vérification"),
      kind,
      selectField("map", "Bord de carte", c.options.map.map((o) => ({ value: o.key, label: o.name }))),
      selectField("weapons_status", "État d'armement au départ (S4.1)",
        [...c.options.weapons_status].reverse().map((o) => ({ value: String(o.key), label: `État ${o.name}` }))),
      ...(c.options.drone_speed ? [selectField("drone_speed", "Vitesse des drones (FD10.3)",
        c.options.drone_speed.map((o) => ({ value: o.key, label: `Drones ${o.name}` })), c.options.drone_speed_default)] : []),
      textField("access_key", "Clé d'accès au jeu (optionnel)", "Clé d'accès au jeu"),
    ],
    "Créer",
    async (v) => {
      const free = v.mode === "free";
      enterGame(
        await postJson(STAR_FLEET, "api/games", {
          nickname: v.nickname,
          key: v.key,
          access_key: v.access_key,
          map: v.map,
          weapons_status: Number(v.weapons_status),
          ...(v.drone_speed ? { drone_speed: v.drone_speed } : {}),
          mode: v.mode,
          ...(free ? { sides: nameInputs.map((i) => i.value.trim()), camp: mine.value, points: Number(points.value) } : {}),
          ...(free && turnLimit.value ? { turn_limit: Number(turnLimit.value) } : {}),
          ...(free && cloakRule.value === "hidden" ? { hidden_cloak: true } : {}),
          ...(empires.length ? { empires: free ? empireSelects.map((e) => e.value) : [soloEmpire.value] } : {}),
          allows_watchers: watchers?.checked ?? true,
        }),
      );
    },
    (form, fields) => {
      // two columns (user request 2026-11-17: the form was too long, its buttons out of sight): the general
      // options on the left, the kind of game with its sides on the right
      form.classList.add("sfb-wide");
      const left = document.createElement("div");
      const right = document.createElement("div");
      const columns = document.createElement("div");
      columns.className = "sfb-columns";
      columns.append(left, right);
      fields.get("nickname")!.input.previousElementSibling!.before(columns);
      for (const [name, f] of fields) {
        const target = name === "mode" ? right : left;
        const fieldLabel = f.input.previousElementSibling;
        if (fieldLabel) target.append(fieldLabel);
        target.append(f.input);
      }
      right.append(battle, solo);
      watchers = watchersCheckbox(left, "sfb-allow-watchers");
    },
  );
}

function openJoinModal(game: StarFleetGame, role: "player" | "watcher", nickname = ""): void {
  const comingBack = nickname !== "";
  const fields: Field[] = [textField("nickname", "Nickname (obligatoire)", "Votre pseudo", nickname, comingBack)];
  if (role === "player" || comingBack) fields.push(textField("key", "Clé d'utilisateur (Optionnel)", "Clé de vérification"));
  // b1: a new player chooses their side, among those still open
  if (role === "player" && !comingBack && game.open_sides.length > 0) {
    fields.push(selectField("camp", "Votre camp", game.open_sides.map((s) => ({
      value: s.key, label: `${s.name} (${s.players} joueur${s.players > 1 ? "s" : ""})`,
    }))));
  }
  if (game.has_access_key) fields.push(textField("access_key", "Clé d'accès au jeu", "Clé d'accès au jeu"));
  const title = comingBack ? `Reprendre la place de ${nickname}` : role === "watcher" ? "Regarder la partie" : "Rejoindre la partie";
  openModal(`${title} ${game.code}`, fields, role === "watcher" && !comingBack ? "Regarder" : "Rejoindre", async (v) => {
    enterGame(
      await postJson(STAR_FLEET, `api/games/${game.id}/join`, {
        nickname: v.nickname,
        key: v.key ?? "",
        access_key: v.access_key ?? "",
        role,
        ...(v.camp ? { camp: v.camp } : {}),
      }),
    );
  });
}

// -------------------------------------------------
// Tab content
// -------------------------------------------------

export function renderStarFleetTab(
  container: HTMLDivElement,
  query: string,
  pager: Pager,
  lockWhenFull: (button: HTMLButtonElement) => HTMLButtonElement,
): void {
  const shown = highlightedFirst(games.filter((game) => starFleetMatches(game, query)), (game) => game.code);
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
    for (const game of pager.slice(STAR_FLEET_TAB, shown)) {
      const row = document.createElement("tr");
      if (isHighlighted(game.code)) row.className = "highlighted";
      const codeCell = document.createElement("td");
      codeCell.textContent = game.code;
      codeCell.title = (game.status === "waiting" ? "En attente des joueurs" : game.turn ? `Tour ${game.turn}` : "Mise en place") +
        (game.variant_name ? ` · ${game.variant_name}` : "") +
        (game.points ? ` · ${game.points} points par joueur` : "");
      const sideNames = new Map(game.sides.map((s) => [s.key, s.name]));

      const playersCell = document.createElement("td");
      for (const player of game.players) {
        // same rule as the OBG tables: a seat in play is green and locked, an
        // empty one can be taken back by its nickname
        const btn = document.createElement("button");
        btn.className = "player-btn" + (player.connected ? " connected" : "");
        btn.textContent = player.nickname;
        btn.disabled = player.connected;
        const camp = player.camp && game.sides.length > 1 ? sideNames.get(player.camp) : undefined;
        btn.title = (player.connected ? "En jeu" : "Rejoindre en tant que " + player.nickname) + (camp ? ` (${camp})` : "");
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
        joinBtn.textContent = "Rejoindre";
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
    const controls = pager.controls(STAR_FLEET_TAB, shown.length);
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
