// Private refereed games (Hautefort access.py; request of 2026-11-21, arbitration
// QVKSwpZheRzCoc1PBCPNS3). A private module is listed only under the "Privés" tabs,
// and only once the player gave an authorization code that opens it. One code at a
// time (q4), kept for the visit only (q5, sessionStorage). The code travels with the
// lobby sockets (?access_code=) and with every creation and join
// (X-Hautefort-Access-Code): Hautefort checks it each time, this lock is a convenience.
// On the development machine Hautefort asks no code: its lobbies say "authorized".

const CODE_STORAGE = "obg_access_code";

interface ServiceAccess {
  restricted: boolean;
  authorized: boolean;
}

// what the lobby socket of each refereed service (by URL) says of it
const services = new Map<string, ServiceAccess>();
// the open lobby sockets, closed and reopened at once when the code changes
const sockets = new Set<WebSocket>();
const reopening = new WeakSet<WebSocket>();

export function accessCode(): string {
  try {
    return window.sessionStorage.getItem(CODE_STORAGE) ?? "";
  } catch {
    return "";
  }
}

function storeCode(code: string): void {
  try {
    if (code) window.sessionStorage.setItem(CODE_STORAGE, code);
    else window.sessionStorage.removeItem(CODE_STORAGE);
  } catch {
    // storage refused: the code is asked again on the next page
  }
}

/** the header that carries the code, when one was given */
export function accessHeaders(): Record<string, string> {
  const code = accessCode();
  return code ? { "X-Hautefort-Access-Code": code } : {};
}

/** the URL of the lobby socket of a refereed service, with the code given */
export function lobbySocketUrl(base: URL): URL {
  const url = new URL("ws/lobby", base);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  const code = accessCode();
  if (code) url.searchParams.set("access_code", code);
  return url;
}

/** a lobby socket to reopen as soon as the code changes */
export function trackLobbySocket(ws: WebSocket): void {
  sockets.add(ws);
  ws.addEventListener("close", () => sockets.delete(ws));
}

/** the wait before reopening a lobby socket: none when it was closed for a new code */
export function reconnectDelay(ws: WebSocket, delay: number): number {
  return reopening.has(ws) ? 0 : delay;
}

function reopenLobbies(): void {
  for (const ws of [...sockets]) {
    reopening.add(ws);
    ws.close();
  }
}

/** what the lobby event of a refereed service says of its access */
export function setServiceAccess(base: URL, event: { restricted?: boolean; authorized?: boolean }): void {
  services.set(base.href, { restricted: event.restricted === true, authorized: event.authorized !== false });
}

/** a private refereed service, its code given or not */
export function serviceRestricted(base: URL): boolean {
  return services.get(base.href)?.restricted === true;
}

/** a private refereed service whose games this visitor may see */
export function serviceAuthorized(base: URL): boolean {
  const state = services.get(base.href);
  return state?.restricted === true && state.authorized;
}

/**
 * Asks Hautefort whether that code exists; kept (replacing the former one) when it
 * does, and the lobbies reopen with it. Returns the error to show, or null.
 */
export async function giveAccessCode(code: string): Promise<string | null> {
  // same base as serviceModal.serviceUrl (not imported: serviceModal imports this module)
  const response = await fetch(new URL("hautefort/api/access", new URL(import.meta.env.BASE_URL, window.location.href)), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ access_code: code }),
  });
  if (!response.ok) return "Code d'autorisation inconnu.";
  storeCode(code);
  reopenLobbies();
  return null;
}

/** the code is forgotten (the player asked, or Hautefort no longer knows it) */
export function forgetAccessCode(): void {
  if (!accessCode()) return;
  storeCode("");
  reopenLobbies();
}

/**
 * The content of the "Privés" tab before a code opens a game: a field for the code.
 * `onOpened` is called once the code is accepted.
 */
export function renderAccessCodeForm(container: HTMLElement, message: string, onOpened: () => void): void {
  const panel = document.createElement("div");
  panel.className = "prototype-lock";
  const text = document.createElement("p");
  text.textContent = message;
  const input = document.createElement("input");
  input.type = "password";
  input.placeholder = "Code d'autorisation";
  input.autocomplete = "off";
  input.maxLength = 64;
  const button = document.createElement("button");
  button.className = "create-game-btn";
  button.textContent = "Valider";
  const error = document.createElement("div");
  error.className = "prototype-lock-error";
  const submit = async (): Promise<void> => {
    const code = input.value.trim();
    if (!code) return;
    button.disabled = true;
    error.textContent = "";
    try {
      const refused = await giveAccessCode(code);
      if (refused) error.textContent = refused;
      else onOpened();
    } catch {
      error.textContent = "Le serveur ne répond pas.";
    } finally {
      button.disabled = false;
    }
  };
  button.onclick = () => void submit();
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") void submit();
  });
  const row = document.createElement("div");
  row.className = "prototype-lock-row";
  row.append(input, button);
  panel.append(text, row, error);
  container.appendChild(panel);
}
