import type { Profile } from "../../protocol.ts";
import { profileLabel } from "../accounts.ts";
import type { Line, Span } from "../grid.ts";
import { openAgent, type State } from "../state.ts";
import { truncate, width } from "../text.ts";
import { LABEL, type SettingRow } from "./settings.ts";
import { AT_MACHINE } from "./settings-remote.ts";
import { limitGroups } from "./status.ts";

/** The command that signs a profile in, run by hand. */
export const signInCommand = (dir?: string) => (dir ? `CLAUDE_CONFIG_DIR=${dir} claude` : "claude");

/** The Account section: each profile, then the row that adds one, or the add in progress. */
export function accountRows(state: State): SettingRow[] {
  const view = state.settingsView!;
  const rows = state.profiles.flatMap((p) => profileRows(state, p));
  const input = view.input?.id === "account.add" ? view.input : undefined;
  if (input) {
    const name = input.editor.text;
    const prompt = "  name ".padEnd(LABEL);
    rows.push({
      id: "account.add",
      act: { kind: "add" },
      cursor: width(prompt) + width(name.slice(0, input.editor.cursor)),
      line: [
        { text: prompt, style: { fg: "textDim" } },
        { text: name, style: { fg: "text" } },
        { text: `   folder ~/.claude-${name || "<name>"}`, style: { fg: "textMute" } },
        { text: "   letters, digits and dashes", style: { fg: "textMute" } },
      ],
    });
  } else if (!state.local) rows.push({ line: [{ text: `  adding an account happens ${AT_MACHINE}`, style: { fg: "textMute" } }] });
  else rows.push({ id: "account.add", act: { kind: "add" }, line: [{ text: `  ${state.settings.glyphs.plus} add an account`, style: { fg: "text" } }], hint: "enter asks for a name" });
  if (view.offer)
    rows.push({
      id: "account.offer",
      act: { kind: "signIn", profile: view.offer.profile, dir: view.offer.dir },
      line: [{ text: `  open Claude Code in ${view.offer.dir} to sign in there`, style: { fg: "text" } }],
      hint: "enter opens it: /login, then exit",
    });
  return rows;
}

function profileRows(state: State, p: Profile): SettingRow[] {
  const { glyphs, layout, keys } = state.settings;
  const view = state.settingsView!;
  const current = p.id === (openAgent(state)?.profile ?? "default");
  const a = p.account;
  const parts: Span[] = [];
  const add = (text: string | undefined, fg: string) => text && parts.push({ text: (parts.length ? "   " : "") + text, style: { fg } });
  let copy: string | undefined;
  if (view.confirm === p.id) add(`remove ${profileLabel(state.profiles, p.id)} from the config? its folder stays   y/n`, "warn");
  else if (a) {
    add(a.plan, "text");
    if (layout.showEmail) add(a.email, "textDim");
    // A personal account's organization is named after its email, so it is shown only with it.
    if (a.organization && a.organization !== a.email && (layout.showEmail || !a.organization.includes("@"))) add(a.organization, "textDim");
  } else {
    copy = signInCommand(p.dir);
    add("not signed in", "warn");
    add(copy, "textDim");
  }
  if (view.confirm !== p.id) add(`profile ${p.id}`, "textMute");
  const input = view.input?.id === `profile.${p.id}` ? view.input : undefined;
  const name = input ? input.editor.text : truncate(profileLabel(state.profiles, p.id), LABEL - 3, glyphs.ellipsis);
  const head: Line = [
    { text: current ? glyphs.current : " ", style: { fg: "success" } },
    { text: " " + name + " ".repeat(Math.max(1, LABEL - 2 - width(name))), style: { fg: input ? "text" : p.available ? "text" : "textMute" } },
    ...(input ? [{ text: "enter keeps the label, an empty one goes back to the default", style: { fg: "textMute" } }] : parts),
  ];
  const hints = ["enter switches", `${keys.relabel[0] ?? ""} renames`];
  if (state.local) hints.push(...(p.id === "default" ? [] : [`${keys.removeProfile[0] ?? ""} removes`]), ...(a ? [] : [`${keys.signIn[0] ?? ""} signs in`]));
  const rows: SettingRow[] = [
    { line: head, id: `profile.${p.id}`, act: { kind: "profile", id: p.id }, ...(copy ? { copy } : {}), ...(input ? { cursor: 2 + width(input.editor.text.slice(0, input.editor.cursor)) } : { hint: hints.join("   ") }) },
  ];
  const meters = limitGroups(state, state.profileLimits[p.id] ?? []);
  if (meters.length) rows.push({ line: [{ text: " ".repeat(LABEL) }, ...meters.flatMap((g, i) => (i ? [{ text: "   " }, ...g] : g))] });
  return rows;
}
