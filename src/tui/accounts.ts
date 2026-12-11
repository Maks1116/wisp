import type { Profile } from "../protocol.ts";

const ORGANIZATION = /^\s*(\S+)[^'’]*['’]s?\s+(organi[sz]ation|org|workspace|team)\s*$/i;

/**
 * How a response names the account that produced it, or undefined when responses are not labelled:
 * `never`, or `auto` with one profile. A profile no longer configured shows its raw id.
 */
export function responseNamer(profiles: Profile[], mode: "auto" | "always" | "never"): ((id: string | undefined) => string | undefined) | undefined {
  if (mode === "never" || (mode === "auto" && profiles.length < 2)) return undefined;
  return (id) => (id === undefined ? undefined : profileLabel(profiles, id));
}

/**
 * How a profile is named on screen: the `label` its config gives, else the first name in an
 * organization such as "Ann's Organization", else "acc 1", "acc 2" by position. Never the email.
 */
export function profileLabel(profiles: Profile[], id: string): string {
  const at = profiles.findIndex((p) => p.id === id);
  const profile = profiles[at];
  if (!profile) return id;
  if (profile.label) return profile.label;
  const name = ORGANIZATION.exec(profile.account?.organization ?? "")?.[1];
  return name && !name.includes("@") ? name : `acc ${at + 1}`;
}
