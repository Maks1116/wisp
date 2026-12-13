// A StatusNotifierItem on the session bus, its menu as com.canonical.dbusmenu.
import dbus from "dbus-next";
import { argb, iconPixels, SIZES } from "./icon.ts";
import type { TrayView } from "./link.ts";
import { menu, needsYou, type Row, type TrayState, tooltip } from "./model.ts";

const { Interface } = dbus.interface;
const { Variant } = dbus;
type Pixmap = [number, number, Buffer][];

const pixmaps = (waiting: boolean): Pixmap => SIZES.map((s) => [s, s, Buffer.from(argb(iconPixels(s, waiting)))]);

class Item extends Interface {
  status = "Active";
  tip = "wisp";
  icon: Pixmap = [];
  attention: Pixmap = [];
  constructor(private activate: () => void) {
    super("org.kde.StatusNotifierItem");
  }
  get Category() {
    return "ApplicationStatus";
  }
  get Id() {
    return "wisp";
  }
  get Title() {
    return "wisp";
  }
  get Status() {
    return this.status;
  }
  get IconName() {
    return "";
  }
  get IconPixmap() {
    return this.icon;
  }
  get AttentionIconPixmap() {
    return this.attention;
  }
  get ToolTip() {
    return ["", [], "wisp", this.tip];
  }
  get Menu() {
    return "/MenuBar";
  }
  get ItemIsMenu() {
    return false;
  }
  Activate(_x: number, _y: number) {
    this.activate();
  }
  SecondaryActivate(_x: number, _y: number) {}
  ContextMenu(_x: number, _y: number) {}
  Scroll(_delta: number, _orientation: string) {}
  NewIcon() {}
  NewAttentionIcon() {}
  NewToolTip() {}
  NewStatus(status: string) {
    return status;
  }
}
Item.configureMembers({
  properties: Object.fromEntries(
    [
      ["Category", "s"],
      ["Id", "s"],
      ["Title", "s"],
      ["Status", "s"],
      ["IconName", "s"],
      ["IconPixmap", "a(iiay)"],
      ["AttentionIconPixmap", "a(iiay)"],
      ["ToolTip", "(sa(iiay)ss)"],
      ["Menu", "o"],
      ["ItemIsMenu", "b"],
    ].map(([n, s]) => [n!, { signature: s!, access: "read" }]),
  ),
  methods: {
    Activate: { inSignature: "ii" },
    SecondaryActivate: { inSignature: "ii" },
    ContextMenu: { inSignature: "ii" },
    Scroll: { inSignature: "is" },
  },
  signals: {
    NewIcon: { signature: "" },
    NewAttentionIcon: { signature: "" },
    NewToolTip: { signature: "" },
    NewStatus: { signature: "s" },
  },
});

type Layout = [number, Record<string, InstanceType<typeof Variant>>, InstanceType<typeof Variant>[]];

class Menu extends Interface {
  revision = 1;
  rows: Row[] = [];
  ids = new Map<number, string>();
  constructor(private clicked: (id: string) => void) {
    super("com.canonical.dbusmenu");
  }
  get Version() {
    return 3;
  }
  get TextDirection() {
    return "ltr";
  }
  get Status() {
    return "normal";
  }
  get IconThemePath() {
    return [];
  }
  layout(rows: Row[], id: number, label = ""): Layout {
    const props: Record<string, InstanceType<typeof Variant>> = id
      ? { label: new Variant("s", label) }
      : { "children-display": new Variant("s", "submenu") };
    const children = rows.map((r, i) => {
      const n = id * 100 + i + 1;
      this.ids.set(n, r.id);
      const [, p, c] = this.layout(r.children ?? [], n, r.label);
      if (r.separator) Object.assign(p, { type: new Variant("s", "separator") });
      if (r.enabled === false) Object.assign(p, { enabled: new Variant("b", false) });
      if (r.toggle !== undefined)
        Object.assign(p, {
          "toggle-type": new Variant("s", "checkmark"),
          "toggle-state": new Variant("i", r.toggle ? 1 : 0),
        });
      if (r.children) Object.assign(p, { "children-display": new Variant("s", "submenu") });
      return new Variant("(ia{sv}av)", [n, p, c]);
    });
    return [id, props, children];
  }
  GetLayout(parent: number, _depth: number, _names: string[]) {
    this.ids.clear();
    const whole = this.layout(this.rows, 0);
    const find = (l: Layout): Layout | undefined =>
      l[0] === parent ? l : l[2].map((v) => find(v.value as Layout)).find(Boolean);
    return [this.revision, find(whole) ?? whole];
  }
  GetGroupProperties(ids: number[], _names: string[]) {
    return ids.map((id) => [id, {}]);
  }
  GetProperty(_id: number, _name: string) {
    return new Variant("s", "");
  }
  Event(id: number, event: string, _data: unknown, _at: number) {
    const row = this.ids.get(id);
    if (event === "clicked" && row) this.clicked(row);
  }
  EventGroup(events: [number, string, unknown, number][]) {
    for (const [id, event, data, at] of events) this.Event(id, event, data, at);
    return [];
  }
  AboutToShow(_id: number) {
    return false;
  }
  AboutToShowGroup(_ids: number[]) {
    return [[], []];
  }
  LayoutUpdated(revision: number, parent: number) {
    return [revision, parent];
  }
}
Menu.configureMembers({
  properties: {
    Version: { signature: "u", access: "read" },
    TextDirection: { signature: "s", access: "read" },
    Status: { signature: "s", access: "read" },
    IconThemePath: { signature: "as", access: "read" },
  },
  methods: {
    GetLayout: { inSignature: "iias", outSignature: "u(ia{sv}av)" },
    GetGroupProperties: { inSignature: "aias", outSignature: "a(ia{sv})" },
    GetProperty: { inSignature: "is", outSignature: "v" },
    Event: { inSignature: "isvu" },
    EventGroup: { inSignature: "a(isvu)", outSignature: "ai" },
    AboutToShow: { inSignature: "i", outSignature: "b" },
    AboutToShowGroup: { inSignature: "ai", outSignature: "aiai" },
  },
  signals: { LayoutUpdated: { signature: "ui" } },
});

/** Registers the item with the StatusNotifierWatcher. A click calls `clicked` with the row id, "open" for the icon. */
export async function linuxTray(address: string, clicked: (id: string) => void): Promise<TrayView> {
  const bus = dbus.sessionBus({ busAddress: address });
  const item = new Item(() => clicked("open"));
  const rows = new Menu(clicked);
  item.icon = pixmaps(false);
  item.attention = pixmaps(true);
  bus.export("/StatusNotifierItem", item);
  bus.export("/MenuBar", rows);
  const name = `org.kde.StatusNotifierItem-${process.pid}-1`;
  await bus.requestName(name, 0);
  const watcher = await bus.getProxyObject("org.kde.StatusNotifierWatcher", "/StatusNotifierWatcher");
  await watcher.getInterface("org.kde.StatusNotifierWatcher").RegisterStatusNotifierItem!(name);
  return {
    update(state: TrayState) {
      const status = needsYou(state) ? "NeedsAttention" : "Active";
      if (status !== item.status) {
        item.status = status;
        item.NewStatus(status);
      }
      const tip = tooltip(state);
      if (tip !== item.tip) {
        item.tip = tip;
        item.NewToolTip();
      }
      rows.rows = menu(state);
      rows.LayoutUpdated(++rows.revision, 0);
    },
    stop: () => bus.disconnect(),
  };
}
