// The model, effort and mode last picked on this page, for the next new session on that core and
// computer, as the terminal keeps them (src/tui/remember.ts). Never yolo, never ultracode.
type Choice = { model?: string; effort?: string; mode?: string };

const KEY = "wisp.choices";
const YOLO = "bypassPermissions";

function all(): Record<string, Choice> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, Choice>;
  } catch {
    return {};
  }
}

const slot = (core: string | undefined, worker: string | undefined) => `${core ?? ""}|${worker ?? ""}`;

/** Notes a change the core took. */
export function rememberChange(core: string | undefined, worker: string | undefined, change: Choice) {
  const kept = all();
  const choice = { ...kept[slot(core, worker)] };
  if (change.model) choice.model = change.model;
  if (change.effort) choice.effort = change.effort;
  if (change.mode && change.mode !== YOLO) choice.mode = change.mode;
  kept[slot(core, worker)] = choice;
  try {
    localStorage.setItem(KEY, JSON.stringify(kept));
  } catch {
    // A page without storage keeps nothing, as it keeps no pairing.
  }
}

/** Sends the remembered choices to a new session, each on its own, a refusal leaving the default quietly. */
export async function applyRemembered(
  ask: (body: object, core?: string) => Promise<unknown>,
  core: string | undefined,
  worker: string | undefined,
  session: string,
) {
  const choice = all()[slot(core, worker)] ?? {};
  for (const [key, value] of Object.entries(choice)) {
    if (key === "mode" && value === YOLO) continue;
    await ask({ type: "configure_agent", session, [key]: value }, core).catch(() => {});
  }
}
