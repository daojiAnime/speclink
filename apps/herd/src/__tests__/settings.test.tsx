import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { emit } from "@tauri-apps/api/event";
import { mockIPC } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readThemePreference, writeThemePreference } from "@speclink/ui";

import { loadSettings } from "../appSettings";
import { openCard } from "./fakeTerminals";
import { onMac, press } from "./onMac";
import { agent, agentList, coreUpdate, group, guideStatus, herdState, openApp, project, row } from "./openApp";

const working = herdState({ projects: [project("acme-web", [row()])] });

const openSettings = async () => userEvent.click(await screen.findByRole("button", { name: "设置" }));
const terminal = () => screen.findByRole("button", { name: / t17p / });
const showsTerminal = () => screen.queryByRole("region", { name: "t17p 的画面" }) !== null;
const pageTitle = () => screen.getByRole("heading", { level: 2 }).textContent;

afterEach(() => {
  document.documentElement.removeAttribute("data-theme");
  localStorage.clear();
});

const column = () => within(screen.getByRole("complementary"));
const main = () => within(screen.getByRole("main"));
const back = () => userEvent.click(column().getByRole("button", { name: "离开设置" }));
const categories = () => within(column().getByRole("navigation", { name: "设置分类" }));
const listed = () => categories().queryAllByRole("button").map((item) => item.textContent);
const query = () => column().getByRole<HTMLInputElement>("textbox", { name: "搜索设置" });
const find = (text: string) => fireEvent.change(query(), { target: { value: text } });

describe("從左欄下方打开设置", () => {
  it("左欄換成设置的分類，沒有 agent 清單、添加项目与 hc 那一行；搜索照常打得開", async () => {
    const app = openApp(working, { core_update_state: () => coreUpdate() });
    await terminal();
    await openSettings();
    expect(pageTitle()).toBe("通用");
    const names = column().getAllByRole("button").map((item) => item.textContent);
    expect(names).toEqual(["", "设置", "通用", "Agent", "Herdr 用法", "更新", "关于"]);
    expect(column().queryByRole("region")).toBeNull();
    expect(main().queryByRole("button", { name: /设置$/ })).toBeNull();
    // 有新版的圓點還在。
    expect(categories().getByRole("img", { name: "有新版" }).closest("button")!.textContent).toBe("更新");
    await app.expectAccessible();
    await userEvent.click(column().getByRole("button", { name: "搜索" }));
    expect(screen.getByRole("combobox", { name: "搜索" })).toBeTruthy();
  });

  it("设置開著時 agent 开始等用户：點系統通知就离开设置並進入它", async () => {
    const app = openApp(working);
    await terminal();
    await openSettings();
    await app.send(herdState({ projects: [project("acme-web", [row({ state: "blocked", waiting: "question" })])] }));
    expect(screen.queryByRole("button", { name: / t17p / })).toBeNull();
    await app.openAgent("t17p");
    expect(showsTerminal()).toBe(true);
    expect(await terminal()).toBeTruthy();
  });

  it("還沒選過 agent 或项目：返回之後主區和打开前相同", async () => {
    openApp(working);
    await terminal();
    await openSettings();
    await back();
    expect(await terminal()).toBeTruthy();
    expect(main().getByText("从左栏选一个 agent")).toBeTruthy();
  });

  it.each([
    ["按返回", back],
    ["按 Esc", () => userEvent.keyboard("{Escape}")],
  ])("%s 回到原本的终端", async (_, leave) => {
    openApp(working);
    await userEvent.click(await terminal());
    await openSettings();
    expect(showsTerminal()).toBe(false);
    await leave();
    expect(showsTerminal()).toBe(true);
    expect(await terminal()).toBeTruthy();
  });

  it("用鍵盤打开與離開：焦點先到目前的分類，返回之後回到左欄的「设置」", async () => {
    openApp(working);
    const settings = await screen.findByRole("button", { name: "设置" });
    act(() => settings.focus());
    await userEvent.keyboard("{Enter}");
    expect(document.activeElement?.textContent).toBe("通用");
    await userEvent.keyboard("{Escape}");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "设置" }));
  });

  it("從终端打开的：離開之後焦點回到终端，不是左欄", async () => {
    onMac();
    const { input, terminals } = await openCard();
    await act(async () => void press(","));
    expect(document.activeElement?.textContent).toBe("通用");
    await userEvent.keyboard("{Escape}");
    expect(terminals.region("t17p").contains(document.activeElement)).toBe(true);
    await userEvent.keyboard("ok");
    expect(input()).toBe("ok");
  });

  it("左欄捲到一半打开设置：離開之後還在原來的位置", async () => {
    openApp(working);
    const list = (await group("acme-web")).parentElement!;
    list.scrollTop = 40;
    await openSettings();
    await back();
    expect((await group("acme-web")).parentElement!.scrollTop).toBe(40);
  });

  it("連按兩下返回：第二下落在剛出現的项目上不算；之後照常可以按", async () => {
    openApp(working);
    await userEvent.click(await terminal());
    await openSettings();
    await back();
    const title = within(await group("acme-web")).getByRole("button", { name: "acme-web" });
    expect(fireEvent.mouseDown(title, { detail: 2 })).toBe(false);
    fireEvent.click(title, { detail: 2 });
    expect(showsTerminal()).toBe(true);
    await userEvent.click(title);
    expect(showsTerminal()).toBe(false);
  });

  it("Esc 先關掉展开的菜单，不离开设置", async () => {
    openApp(working);
    await openSettings();
    await userEvent.click(screen.getByRole("combobox", { name: "外观" }));
    await screen.findByRole("listbox");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    expect(pageTitle()).toBe("通用");
  });

  it("正在打字時按 Esc 不離開，打到一半的還在", async () => {
    openApp(working);
    await openSettings();
    await userEvent.click(screen.getByRole("button", { name: "Agent" }));
    await userEvent.type(await screen.findByRole("textbox", { name: "名称" }), "审查員{Escape}");
    expect(pageTitle()).toBe("Agent");
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "名称" }).value).toBe("审查員");
  });

  it("拖資料夾進左欄沒有作用；离开设置之後才加得進去", async () => {
    onMac();
    document.elementFromPoint = () => screen.getByRole("complementary").lastElementChild;
    const drop = () => act(() => emit("tauri://drag-drop", { paths: ["/work/acme-api"], position: { x: 140, y: 400 } }));
    const app = openApp(working, { add_project: ({ path }) => ({ outcome: "added", path }) });
    await terminal();
    await openSettings();
    await drop();
    expect(app.calls("add_project")).toEqual([]);
    await back();
    await drop();
    expect(app.calls("add_project")).toEqual([{ path: "/work/acme-api" }]);
    Reflect.deleteProperty(document, "elementFromPoint");
  });
});

describe("设置依分類分頁", () => {
  it("切換分類：換成那一頁，標示目前的分類", async () => {
    const app = openApp(working);
    await openSettings();
    expect(listed()).toEqual(["通用", "Agent", "Herdr 用法", "更新", "关于"]);
    await userEvent.click(categories().getByRole("button", { name: "Herdr 用法" }));
    expect(pageTitle()).toBe("Herdr 用法");
    expect(categories().getByRole("button", { current: "page" }).textContent).toBe("Herdr 用法");
    await main().findByText("没有找到已安装的 agent");
    await app.expectAccessible();
  });

  it("在设置裡再按一次 ⌘,：留在目前的分類", async () => {
    onMac();
    openApp(working);
    await openSettings();
    await userEvent.click(categories().getByRole("button", { name: "关于" }));
    await act(async () => void press(","));
    expect(pageTitle()).toBe("关于");
  });

  it("用那一頁裡的一列找到分類，右側不變；按下去看得到那一列", async () => {
    openApp(working);
    await openSettings();
    await userEvent.click(categories().getByRole("button", { name: "关于" }));
    await userEvent.type(query(), "外观");
    expect(listed()).toEqual(["通用"]);
    expect(pageTitle()).toBe("关于");
    await userEvent.click(categories().getByRole("button", { name: "通用" }));
    expect(main().getByRole("combobox", { name: "外观" })).toBeTruthy();
  });

  it("用分類的名称找，不分大小寫，前後的空白不算", async () => {
    openApp(working);
    await openSettings();
    find(" HERDR 用");
    expect(listed()).toEqual(["Herdr 用法"]);
    find("");
    expect(listed()).toHaveLength(5);
  });

  it("一個都沒有：说明没有符合的设置，右側不變；離開再回來時搜索是空的", async () => {
    const app = openApp(working);
    await openSettings();
    await userEvent.type(query(), "字型");
    expect(listed()).toEqual([]);
    expect(column().getByText("没有符合的设置")).toBeTruthy();
    expect(pageTitle()).toBe("通用");
    await app.expectAccessible();
    await back();
    await openSettings();
    expect(query().value).toBe("");
    expect(listed()).toHaveLength(5);
  });

  it("每一頁裡看得到的每一列都找得到", async () => {
    onMac();
    const custom = [{ id: "custom-1", name: "审查員", command: "review" }];
    openApp(working, {
      list_agents: () => agentList({ codex: { installed: false } }, { custom }),
      guide_status: () => guideStatus([agent("claude")]),
    });
    await openSettings();
    await main().findByRole("switch", { name: "agent 做完或出错时" });
    for (const name of listed() as string[]) {
      await userEvent.click(categories().getByRole("button", { name }));
      const rows = main().getAllByRole("group").map((one) => document.getElementById(one.getAttribute("aria-labelledby")!)!.textContent!);
      expect(rows.length).toBeGreaterThan(0);
      const missing = rows.filter((label) => (find(label), !listed().includes(name)));
      expect([name, missing]).toEqual([name, []]);
      find("");
    }
    // 沒有列出來的不能找得到：這台電腦沒有 Codex。
    find("codex");
    expect(listed()).toEqual([]);
  });

  it("沒有可以開的 agent：那一頁沒有「按“＋”时打开」，也就找不到它", async () => {
    const none = { installed: false };
    openApp(working, { list_agents: () => agentList({ claude: none, codex: none, antigravity: none, omp: none, pi: none }) });
    await openSettings();
    find("按“＋”时打开");
    expect(listed()).toEqual([]);
    find("agent");
    expect(listed()).toContain("Agent");
  });

  it("hc 沒連上，也還沒看過那一頁：一樣找得到「Herdr 用法」裡的 agent", async () => {
    openApp(herdState({ connection: { state: "notRunning", version: null } }), {
      list_agents: () => agentList({ claude: { installed: false } }),
      guide_status: () => guideStatus([agent("claude")]),
    });
    await openSettings();
    find("Claude Code");
    await waitFor(() => expect(listed()).toEqual(["Herdr 用法"]));
  });

  it("macOS 以外沒有通知與快捷键，也就找不到它們", async () => {
    openApp(working);
    await openSettings();
    find("打开终端");
    expect(listed()).toEqual([]);
    find("agent 在等用户时");
    expect(listed()).toEqual([]);
  });
});

describe("选择外观", () => {
  const choose = async (name: string) => {
    await userEvent.click(screen.getByRole("combobox", { name: "外观" }));
    await userEvent.click(await screen.findByRole("option", { name }));
  };
  const theme = () => document.documentElement.getAttribute("data-theme");

  it("默认跟随系统；選了立刻生效並保存", async () => {
    const app = openApp(working);
    await openSettings();
    expect(screen.getByRole("combobox", { name: "外观" }).textContent).toBe("跟随系统");
    await app.expectAccessible();
    await choose("浅色");
    expect([theme(), readThemePreference()]).toEqual(["light", "light"]);
    await choose("深色");
    expect([theme(), readThemePreference()]).toEqual(["dark", "dark"]);
    // 離開再回來，看到的是剛才選的。
    await userEvent.keyboard("{Escape}");
    await openSettings();
    expect(screen.getByRole("combobox", { name: "外观" }).textContent).toBe("深色");
    await choose("跟随系统");
    expect([theme(), readThemePreference()]).toEqual([null, null]);
  });

  it("重開後在畫面出現前就套用保存的外观，不必等设置檔讀完", async () => {
    mockIPC(() => ({ backup: null, startIn: "worktree" }));
    writeThemePreference("light");
    const loading = loadSettings();
    expect(theme()).toBe("light");
    expect(await loading).toEqual({ backup: null, startIn: "worktree" });
  });

  it("讀不到设置時以默认值打开", async () => {
    mockIPC(() => Promise.reject("壞了"));
    expect(await loadSettings()).toEqual({ backup: null, startIn: "ask" });
    expect(theme()).toBeNull();
  });

  it("设置檔壞掉：说明原因與備份的位置，這次不詢問要不要写入規則檔", async () => {
    const app = openApp(
      working,
      { guide_status: () => guideStatus([agent("claude", { enabled: null, state: "absent" })]) },
      { backup: "/config/settings.json.bak" },
    );
    expect(await screen.findByText("设置读不出来，已经换回默认值")).toBeTruthy();
    expect(screen.getByText(/\/config\/settings\.json\.bak/)).toBeTruthy();
    await waitFor(() => expect(app.calls("guide_status")).toHaveLength(1));
    await openSettings();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await app.expectAccessible();
  });
});

describe("选择要收到哪些通知", () => {
  const toggle = (name: string) => screen.findByRole("switch", { name });
  const isOn = async (name: string) => (await toggle(name)).getAttribute("aria-checked") === "true";
  const WAITING = "agent 在等用户时";
  const DONE = "agent 做完或出错时";

  beforeEach(onMac);

  it("默认都打开；關掉其中一個只保存那一個", async () => {
    const app = openApp(working, { set_notify: () => null });
    await openSettings();
    expect([await isOn(WAITING), await isOn(DONE)]).toEqual([true, true]);
    expect(screen.queryByText(/flockbell/)).toBeNull();
    await app.expectAccessible();
    await userEvent.click(await toggle(DONE));
    expect([await isOn(WAITING), await isOn(DONE)]).toEqual([true, false]);
    expect(app.calls("set_notify")).toEqual([{ kind: "done", on: false }]);
    await userEvent.click(await toggle(DONE));
    expect(await isOn(DONE)).toBe(true);
    expect(app.calls("set_notify")[1]).toEqual({ kind: "done", on: true });
  });

  it("每次打开都重讀：另一個視窗可能改過", async () => {
    let notify = { waiting: true, done: true };
    openApp(working, { get_settings: () => ({ backup: null, notify }) });
    await openSettings();
    expect(await isOn(WAITING)).toBe(true);
    await userEvent.keyboard("{Escape}");
    notify = { waiting: false, done: true };
    await openSettings();
    expect(await isOn(WAITING)).toBe(false);
  });

  it("保存失敗：開關維持原本的位置並说明原因", async () => {
    openApp(working, { set_notify: () => Promise.reject("磁碟滿了") });
    await openSettings();
    await userEvent.click(await toggle(WAITING));
    expect(await screen.findByText("磁碟滿了")).toBeTruthy();
    expect(await isOn(WAITING)).toBe(true);
  });

  it("還在存的時候兩個開關都不能按，存好之後才換", async () => {
    let done = () => {};
    openApp(working, { set_notify: () => new Promise<void>((resolve) => (done = resolve)) });
    await openSettings();
    const switches = [await toggle(WAITING), await toggle(DONE)] as HTMLButtonElement[];
    await userEvent.click(switches[0]);
    expect(switches.map(({ disabled }) => disabled)).toEqual([true, true]);
    expect(await isOn(WAITING)).toBe(true);
    await act(async () => done());
    expect(switches.map(({ disabled }) => disabled)).toEqual([false, false]);
    expect(await isOn(WAITING)).toBe(false);
  });

  it("flockbell 打开著：说明目前由它通知，開關仍可以調整；它結束後说明就消失", async () => {
    const app = openApp(working, { flockbell_running: () => true });
    await openSettings();
    expect(await screen.findByText(/flockbell 开着，目前由它通知/)).toBeTruthy();
    expect(((await toggle(WAITING)) as HTMLButtonElement).disabled).toBe(false);
    await app.expectAccessible();
    await app.sendFlockbell(false);
    expect(screen.queryByText(/flockbell/)).toBeNull();
    await app.sendFlockbell(true);
    expect(screen.getByText(/flockbell 开着，目前由它通知/)).toBeTruthy();
  });
});

describe("列出快捷键", () => {
  it("在 macOS 上列出每一個可以用的", async () => {
    onMac();
    openApp(working);
    await openSettings();
    const card = within(screen.getByRole("region", { name: "快捷键" }));
    const listed = card.getAllByRole("group").map((line) => [line.textContent, line.querySelector("kbd")!.textContent]);
    expect(listed).toEqual([
      ["打开 agent⌘T", "⌘T"],
      ["打开终端⌘⇧T", "⌘⇧T"],
      ["关闭⌘W", "⌘W"],
      ["跳到下一个在等的⌘J", "⌘J"],
      ["搜索⌘K", "⌘K"],
      ["技能⌘⇧N", "⌘⇧N"],
      ["设置⌘,", "⌘,"],
    ]);
  });

  it("macOS 以外還沒有通知與快捷键：兩張卡片都不列出", async () => {
    openApp(working);
    await openSettings();
    expect(screen.getByRole("region", { name: "界面" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "通知" })).toBeNull();
    expect(screen.queryByRole("region", { name: "快捷键" })).toBeNull();
  });
});

describe("关于頁顯示版本與來源", () => {
  const openAbout = async () => {
    await openSettings();
    await userEvent.click(screen.getByRole("button", { name: "关于" }));
  };

  it("顯示兩個版本、授權與链接，可以一次复制兩個版本", async () => {
    const app = openApp(working);
    await openAbout();
    expect((await screen.findByRole("group", { name: "Speclink Herd" })).textContent).toContain("0.24.0");
    expect(screen.getByRole("group", { name: "herdr-core" }).textContent).toContain("0.1.23");
    expect(screen.getByText("MIT License")).toBeTruthy();
    await app.expectAccessible();

    const copied = vi.fn(() => Promise.resolve());
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { clipboard: { writeText: copied } }));
    await userEvent.click(screen.getByRole("button", { name: "复制版本信息" }));
    vi.unstubAllGlobals();
    expect(copied).toHaveBeenCalledWith("Speclink Herd 0.24.0\nherdr-core 0.1.23");

    await userEvent.click(screen.getByRole("button", { name: /源码/ }));
    await userEvent.click(screen.getByRole("button", { name: /反馈问题/ }));
    const urls = app.calls("plugin:opener|open_url").map((args) => args.url);
    expect(urls).toEqual([
      "https://github.com/MomoChenisMe/speclink",
      `https://github.com/MomoChenisMe/speclink/issues/new?body=${encodeURIComponent("Speclink Herd 0.24.0\nherdr-core 0.1.23")}`,
    ]);
  });

  it("沒連上時说明沒有 herdr-core 的版本", async () => {
    openApp(herdState({ connection: { state: "notRunning", version: null } }));
    await openAbout();
    expect((await screen.findByRole("group", { name: "herdr-core" })).textContent).toContain("没有连上");
  });
});
