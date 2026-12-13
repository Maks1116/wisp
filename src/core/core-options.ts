import type { Account, LimitWindow, Option } from "../protocol.ts";
import type { UsageAnswer } from "./claude-usage.ts";
import type { CoreConfig } from "./config.ts";
import type { AgentChoice, Baseline, DriverFactory } from "./driver.ts";
import type { Clock } from "./limits-refresh.ts";
import type { ProfileSpec } from "./profiles.ts";
import type { CoreInside, RemoteLayer } from "./remote-layer.ts";

/** What a core is started with. */
export type CoreOptions = {
  data: string;
  socket: string;
  makeDriver: DriverFactory;
  note(line: string): void;
  /** Model, effort and mode for the agent of every new session. */
  defaults?: AgentChoice;
  /** Each backend's permission modes, for the welcome. */
  modes?: Record<string, Option[]>;
  /** Account profiles. `default` is added first when missing. */
  profiles?: ProfileSpec[];
  /** Move an agent to the next profile when its own reaches its limit, in `switchOrder` (else listing) order. */
  switchOnLimit?: boolean;
  switchOrder?: string[];
  /** `[agent] limitsEvery`, and how to ask Claude Code for a profile's limits (see limits.ts). */
  limitsEvery?: number;
  usage?(profile: ProfileSpec): Promise<UsageAnswer>;
  limitsClock?: Clock;
  /** `[remote]`: the encrypted listener for devices elsewhere. Off without `listen`. */
  remote?: CoreConfig["remote"];
  /**
   * The account a profile is signed into, as the backend reports it, or undefined when it is not
   * signed in. Asked only for profiles whose folder exists.
   */
  account?(profile: ProfileSpec): Promise<Account | undefined>;
  /** What the backend runs with under a profile when nothing is chosen. Asked at start, never awaited by `welcome`. */
  baseline?(profile: ProfileSpec): Promise<Baseline | undefined>;
  /** Drops what the backend keeps for a profile, so the next ask probes it afresh. */
  forget?(profile: ProfileSpec): void;
  /** For `core_info` and `set_config`: the config file, and the flags the core was started with. */
  config?: string;
  flags?: { allowBypass: boolean; keepApiKey: boolean };
  /** Reads the config file again. The core watches `config` and calls it on each change. */
  reload?(): { ok: true; config: CoreConfig } | { ok: false; problem: string };
  /** How long a client may take none of what is queued for it before it is dropped. */
  stallMs?: number;
  /** How long a worker's call may take, in ms, when it names no timeout of its own. */
  workMs?: number;
  /** How long a worker's link may be gone before `worker_left` is said, in ms. Ten seconds by default. */
  workerGraceMs?: number;
  /** How often the config file is looked at, in ms. */
  watchMs?: number;
  /** Starts the remote side once the core runs: pairing, devices and the encrypted listener. */
  remoteLayer?(core: CoreInside): RemoteLayer;
};
