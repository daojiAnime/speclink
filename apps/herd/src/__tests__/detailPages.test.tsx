// 從看板打开的整頁詳情：怎麼進去與回來、內容從哪裡讀、开工與其他動作、用別的 app 打开文档。
// 詳情頁自己的內容見 packages/ui 的 changeDetailPage 与 discussionDetailPage 測試。
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { drop } from "./fakeDrag";
import { listed, main } from "./fakeTerminals";
import { onMac, press as pressShortcut } from "./onMac";
import { board, group, herdState, openMenu, project, row, speclinkStatus, work } from "./openApp";
import {
  cardOf, change, coded, column, COPY, detailActions as actions, detailName as shown, detailPage as page, flow, openBoard, openProject,
  ready, ROOT, stamped, started, talk,
} from "./openBoard";
import { isTicked, openByKeys, picker } from "./pickerParts";

vi.mock("@dnd-kit/core", async (original) => (await import("./fakeDrag")).withFakeDrag(await original()));

const TASK = { first: "tsk_01MAMD0MDXA1NDTSN8150PN1HA", second: "tsk_01MAMD0MDX5B2NDDNQAY3B5XTW" };
const TASKS = [
  "## 1. 佇列",
  "",
  `- [x] 1.1 创建佇列 <!-- speclink-task:${TASK.first} -->`,
  `- [ ] 1.2 逐列寫出 <!-- speclink-task:${TASK.second} -->`,
].join("\n");

/** 变更資料夾裡的文件；測試可以改它，像 agent 改了文件。 */
const filesOf = (extra: Record<string, string> = {}): Record<string, string> => ({
  "proposal.md": "## Why\n\n大量匯出會逾時。\n",
  "tasks.md": TASKS,
  "specs/export-queue/spec.md": "## ADDED Requirements\n\n### Requirement: 排隊匯出\n\n匯出 SHALL 排隊。\n",
  ...extra,
});
const reading = (files = filesOf()) => ({
  change_document: ({ artifact }: Record<string, unknown>) => files[artifact as string] ?? null,
  change_capabilities: () => ["export-queue"],
  discussion_document: () => ({ content: "# 匯出\n\n先排隊再寫檔。\n", cuts: [] }),
});

const applying = (name: string) => work({ change: name, skill: "speclink-apply" });
const step = { kind: "skill", skill: "speclink-apply" } as const;
const queue = change("add-export-queue");
/** 只有 `export-format` 這一場讨论。 */
const TALKING = { active: [talk("export-format")], archived: [] };

const inPage = () => within(page()!);
const back = (to: string) => main().getByRole("button", { name: `返回${to}` });
const isOnBoard = () => page() === null && column("proposed").closest("[inert]") === null;

const open = async (name: string) => {
  await userEvent.click(cardOf(name));
  await waitFor(() => expect(shown()).toBe(name));
};
/** 看板上只有 `add-export-queue`，打开它的詳情。 */
const openQueue = async (commands: Parameters<typeof openBoard>[2] = reading(), rows: Parameters<typeof openBoard>[1] = []) => {
  const opened = await openBoard(board([queue]), rows, commands);
  await open("add-export-queue");
  return opened;
};
const goTo = async (doc: string) => userEvent.click(inPage().getByRole("tab", { name: new RegExp(`^${doc}`) }));
const menuOf = async (scope: ReturnType<typeof within>, name: string) => {
  await userEvent.click(scope.getByRole("button", { name }));
  return within(await screen.findByRole("menu"));
};
const press = (key: string, extra: KeyboardEventInit = {}, on: Element = document.body) =>
  act(async () => void fireEvent.keyDown(on, { key, ...extra }));

afterEach(() => vi.unstubAllGlobals());

describe("打开整頁詳情", () => {
  it("點沒有 agent 的变更：主區換成它的詳情，先顯示提案；看板藏起來", async () => {
    const { app } = await openQueue();
    expect(await inPage().findByText("大量匯出會逾時。")).toBeTruthy();
    expect(inPage().getByRole("tab", { name: "提案" }).getAttribute("aria-selected")).toBe("true");
    expect(app.calls("change_document")).toContainEqual({ project: ROOT, change: "add-export-queue", artifact: "proposal.md" });
    expect(column("proposed").closest("[inert]")).not.toBeNull();
    expect(main().queryByRole("heading", { name: "提案中" })).toBeNull();
    await app.expectAccessible();
  });

  it("hc 停了：主區換成連線说明，左欄仍標示在看哪個项目；接上之後回到同一個詳情", async () => {
    const { app } = await openQueue();
    const section = await group("acme-web");
    const marks = () => [".bg-primary", ".bg-primary\\/12"].map((mark) => section.querySelectorAll(mark).length);
    expect(marks()).toEqual([1, 1]);
    await app.send({ ...listed([]), connection: { state: "notRunning", version: null } });
    expect([page(), marks()]).toEqual([null, [1, 1]]);
    await app.send(listed([]));
    await waitFor(() => expect(shown()).toBe("add-export-queue"));
  });

  it("點沒有 agent 的讨论：顯示那場讨论", async () => {
    const { app } = await openBoard(board([], { discussions: TALKING }), [], reading());
    await open("export-format");
    expect(await inPage().findByText("先排隊再寫檔。")).toBeTruthy();
    expect(app.calls("discussion_document")).toContainEqual({ project: ROOT, slug: "export-format" });
    await app.expectAccessible();
  });

  it("有 agent 在做的：點卡片一樣是詳情，agent 不受影响；按詳情裡的 agent 才进入终端", async () => {
    const rows = [
      row({ work: applying("bulk-export") }),
      row({ address: "t19a", work: work({ discussion: "export-format", skill: "speclink-discuss" }) }),
    ];
    const { app, terminals } = await openBoard(board([started("bulk-export")], { discussions: TALKING }), rows, reading());
    for (const name of ["export-format", "bulk-export"]) {
      await open(name);
      if (name === "export-format") await userEvent.click(back("看板"));
    }
    expect(terminals.opened).toHaveLength(0);
    expect([app.calls("terminal_interrupt"), app.calls("close_agents")]).toEqual([[], []]);

    await userEvent.click(actions().getByRole("button", { name: /t17p / }));
    await terminals.ready("t17p");
  });

  it.each([
    ["沒有 agent", []],
    ["有停下來的 agent", [row({ state: "done", work: applying("add-export-queue") })]],
  ])("%s的卡片：菜单裡沒有「看整頁詳情」，最下面也沒有多一條線", async (_, rows) => {
    await openBoard(board([queue]), rows);
    const menu = await menuOf(within(cardOf("add-export-queue")), "add-export-queue 的菜单");
    expect(menu.queryByRole("menuitem", { name: "看整頁詳情" })).toBeNull();
    expect(screen.getByRole("menu").lastElementChild!.textContent).toBe("更多技能");
  });
});

it("整頁詳情開著時按 ⌘T：開在它的项目，不是清單上的第一個", async () => {
  onMac();
  const { app } = await openBoard(board([queue]), [], { ...reading(), start_agent: () => new Promise(() => {}) });
  await app.send(herdState({ projects: [project("acme-api"), project("acme-web")] }));
  await open("add-export-queue");
  await act(async () => void pressShortcut("t"));
  expect(app.calls("start_agent")).toMatchObject([{ start: { project: ROOT } }]);
});

describe("從詳情打开技能跳窗", () => {
  const discussions = { active: [talk("export-format", { status: "concluded" })], archived: [] };

  it.each(["add-export-queue", "export-format"])("%s：⌘⇧N 與「⋯」的「更多技能」都先選好它，Esc 只關掉跳窗", async (name) => {
    onMac();
    const { app } = await openBoard(board([queue, change("add-export-page")], { discussions }), [], reading());
    await open(name);
    await openByKeys();
    await waitFor(() => expect(isTicked(name)).toBe(true));
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(shown()).toBe(name);

    const more = actions().getByRole("button", { name: `${name} 的菜单` });
    const menu = await menuOf(actions(), `${name} 的菜单`);
    await userEvent.click(menu.getByRole("menuitem", { name: "更多技能" }));
    await waitFor(() => expect(isTicked(name)).toBe(true));
    await userEvent.click(picker().getByRole("button", { name: "关闭" }));
    await waitFor(() => expect(document.activeElement).toBe(more));
    expect(shown()).toBe(name);
    await app.expectAccessible();
  });
});

describe("回到原本的地方", () => {
  it.each([
    ["左上角的按鈕", () => userEvent.click(back("看板"))],
    ["Esc", () => press("Escape")],
  ])("%s：回到看板，捲動位置與搜索的文字都在", async (_, leave) => {
    await openBoard(board([queue, change("add-export-page")]), [], reading());
    const search = main().getByPlaceholderText<HTMLInputElement>("搜索看板卡片…");
    await userEvent.type(search, "queue");
    const scroller = column("proposed").querySelector<HTMLElement>(".overflow-y-auto")!;
    scroller.scrollTop = 120;
    await open("add-export-queue");
    await leave();
    expect(isOnBoard()).toBe(true);
    expect(search.isConnected && search.value).toBe("queue");
    expect(scroller.isConnected && scroller.scrollTop).toBe(120);
  });

  it("macOS 上 Esc 也一樣", async () => {
    onMac();
    await openQueue();
    await press("Escape");
    expect(isOnBoard()).toBe(true);
  });

  it("菜单或對話框開著時，Esc 只關掉它", async () => {
    await openQueue();
    await menuOf(actions(), "更多操作");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(shown()).toBe("add-export-queue");

    await userEvent.click((await menuOf(actions(), "更多操作")).getByRole("menuitem", { name: "删除" }));
    await screen.findByRole("alertdialog");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(shown()).toBe("add-export-queue");
    await press("Escape");
    expect(isOnBoard()).toBe(true);
  });

  it.each<[string, KeyboardEventInit]>([
    ["按住不放時重複的", { repeat: true }],
    ["加了修飾鍵的", { metaKey: true }],
  ])("%s Esc 不算", async (_, extra) => {
    await openQueue();
    await press("Escape", extra);
    expect(shown()).toBe("add-export-queue");
  });

  it("從变更點到来源讨论、再點回另一個变更：一層一層回去", async () => {
    const lists = { active: [talk("export-format", { promotedTo: ["add-export-queue", "add-export-page"] })], archived: [] };
    const from = { fromDiscussions: ["export-format"] };
    await openBoard(board([change("add-export-queue", from), change("add-export-page", from)], { discussions: lists }), [], reading());
    await open("add-export-queue");
    await userEvent.click(inPage().getByRole("button", { name: /export-format/ }));
    await waitFor(() => expect(shown()).toBe("export-format"));
    await userEvent.click(inPage().getByRole("button", { name: /add-export-page/ }));
    await waitFor(() => expect(shown()).toBe("add-export-page"));
    await userEvent.click(inPage().getByRole("button", { name: "add-export-queue" }));
    await waitFor(() => expect(shown()).toBe("add-export-queue"));

    await userEvent.click(back(" add-export-page"));
    await userEvent.click(back(" export-format"));
    expect(shown()).toBe("export-format");
    await userEvent.click(back(" add-export-queue"));
    expect(shown()).toBe("add-export-queue");
    await userEvent.click(back("看板"));
    expect(isOnBoard()).toBe(true);
  });

  it("從左欄點別的：不再回到詳情", async () => {
    const { terminals } = await openQueue(reading(), [row()]);
    await openProject();
    expect(isOnBoard()).toBe(true);

    await open("add-export-queue");
    await userEvent.click(within(await group("acme-web")).getByRole("button", { name: / t17p / }));
    await terminals.ready("t17p");
    await openProject();
    await waitFor(() => expect(isOnBoard()).toBe(true));
  });

  it.each([
    ["设置", () => userEvent.click(screen.getByRole("button", { name: "设置" }))],
    [
      "项目设置",
      async () => {
        const menu = await openMenu("acme-web");
        await userEvent.click(await menu.findByRole("menuitem", { name: "项目设置…" }));
      },
    ],
  ])("打开%s再按 Esc：只离开设置，還是同一頁詳情", async (_, openSettings) => {
    await openQueue();
    await openSettings();
    await waitFor(() => expect(page()).toBeNull());
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await press("Escape");
    await waitFor(() => expect(shown()).toBe("add-export-queue"));
  });

  it("詳情收起來的時候项目的设置壞了：回來是项目頁，標題列也是项目的", async () => {
    let state: "ready" | "broken" = "ready";
    await openQueue({ ...reading(), project_speclink: () => speclinkStatus({ state, reason: "讀不懂" } as never) });
    await userEvent.click(screen.getByRole("button", { name: "设置" }));
    state = "broken";
    await press("Escape");
    expect(await main().findByText("讀不懂")).toBeTruthy();
    await waitFor(() => expect(main().getByRole("tab", { name: /^Agent/ })).toBeTruthy());
    expect(main().queryByRole("button", { name: /^返回/ })).toBeNull();
  });

  it("打开詳情之後，剛才按下去開的 agent 不會把主區換走", async () => {
    const { setRows, terminals } = await openBoard(board([queue]), [], { ...reading(), start_agent: () => "t18k" });
    await userEvent.click(screen.getByRole("button", { name: "在 acme-web 打开新的 agent" }));
    await open("add-export-queue");
    await setRows([row({ address: "t18k" })]);
    expect(shown()).toBe("add-export-queue");
    expect(terminals.opened).toHaveLength(0);
  });
});

describe("從路线图打开", () => {
  const mode = () => main().getByRole("tab", { name: /^(看板|路线图)$/, selected: true }).textContent;
  const list = () => document.querySelector<HTMLElement>("[data-roadmap]")!;
  const isOnRoadmap = () => page() === null && mode() === "路线图" && list().closest("[inert]") === null;
  /** 打开 acme-web，切到路线图，再打开 `add-export-queue` 的详情。 */
  const openFromRoadmap = async () => {
    const opened = await openBoard(board([queue, change("add-export-page")]), [], reading());
    await userEvent.click(main().getByRole("tab", { name: "路线图" }));
    const scroller = list();
    scroller.scrollTop = 80;
    await userEvent.click(within(scroller).getByRole("button", { name: /^add-export-queue(?! 的菜单)/ }));
    await waitFor(() => expect(shown()).toBe("add-export-queue"));
    return { ...opened, scroller };
  };

  it.each([
    ["左上角的按鈕", () => userEvent.click(back("路线图"))],
    ["Esc", () => press("Escape")],
  ])("點沒有 agent 的列打开詳情；%s回到路线图，捲動位置不變", async (_, leave) => {
    const { app, scroller } = await openFromRoadmap();
    expect(await inPage().findByText("大量匯出會逾時。")).toBeTruthy();
    expect(scroller.closest("[inert]")).not.toBeNull();
    await app.expectAccessible();
    await leave();
    expect(isOnRoadmap()).toBe(true);
    expect(list()).toBe(scroller);
    expect(scroller.scrollTop).toBe(80);
  });

  it("在詳情按 ⌘F：回去仍是路线图，不會換成看板", async () => {
    await openFromRoadmap();
    await press("f", { metaKey: true });
    expect(shown()).toBe("add-export-queue");
    await press("Escape");
    expect(isOnRoadmap()).toBe(true);
  });

  it("詳情開著時变更归档了：按鈕寫回到路线图", async () => {
    const { app, backend } = await openFromRoadmap();
    backend.board = board([], { archivedChanges: [{ datedName: "2026-12-25-add-export-queue", date: "2026-12-25", name: "add-export-queue" }] });
    await app.sendChanged("acme-web");
    await userEvent.click(await main().findByRole("button", { name: "回到路线图" }));
    expect(isOnRoadmap()).toBe(true);
  });
});

describe("詳情的內容", () => {
  it("任务、规范與排期都看得到；還沒寫的设计说明沒有", async () => {
    await openBoard(board([queue, change("add-export-page")]), [], reading());
    await open("add-export-queue");
    await goTo("任务");
    expect(await inPage().findByText("逐列寫出")).toBeTruthy();
    await goTo("规范");
    expect(await inPage().findAllByText("排隊匯出")).not.toHaveLength(0);
    await goTo("设计");
    expect(await inPage().findByText("（此变更无设计文档）")).toBeTruthy();
    await goTo("排期");
    expect(await inPage().findByText("暂无前置依赖")).toBeTruthy();
  });

  it("文件改變：內容跟著更新，停在原本那一份文档，捲動位置不變", async () => {
    const files = filesOf();
    const { app } = await openQueue(reading(files));
    await goTo("任务");
    await inPage().findByText("逐列寫出");
    const scroller = page()!.querySelector("[data-detail-reading]")!;
    scroller.scrollTop = 90;
    files["tasks.md"] = TASKS.replace("逐列寫出", "一次寫完");
    await app.sendChanged("acme-web");
    expect(await inPage().findByText("一次寫完")).toBeTruthy();
    expect(scroller.isConnected && scroller.scrollTop).toBe(90);
    expect(inPage().getByRole("tab", { name: /^任务/ }).getAttribute("aria-selected")).toBe("true");
  });

  it("质量关卡进行中：看得到紀錄", async () => {
    const rounds = [{ index: 1, scope: ["src/csv.rs"], findings: [], notes: [] }];
    const { app } = await openBoard(board([started("bulk-export", 7, { ...coded, reviewStatus: "inReview" })]), [], {
      ...reading(),
      station_ticket: () => ({ rounds }),
    });
    await open("bulk-export");
    await goTo("审查");
    expect(app.calls("station_ticket")).toContainEqual({ project: ROOT, change: "bulk-export", station: "review" });
    expect(await inPage().findAllByText(/第 1 轮/)).not.toHaveLength(0);
  });

  it("一份文档讀不到：寫出原因，其他文档照常可以看", async () => {
    const files = reading();
    await openQueue({
      ...files,
      change_document: (args: Record<string, unknown>) =>
        args.artifact === "design.md" ? Promise.reject("Permission denied (os error 13)") : files.change_document(args),
    });
    expect(await inPage().findByText("大量匯出會逾時。")).toBeTruthy();
    await goTo("设计");
    expect(await inPage().findByText("读不到这份文档：Permission denied (os error 13)")).toBeTruthy();
  });

  it("文档裡的链接用瀏覽器打开，不讓視窗自己換頁；不是網址的说明打不開", async () => {
    const files = filesOf({ "proposal.md": "## Why\n\n見 [设计稿](https://example.com/a) 与 [设计](design.md)。\n" });
    const { app } = await openQueue({
      ...reading(files),
      open_url: ({ url }) => (url === "design.md" ? Promise.reject("error.notWebAddress") : null),
    });
    // 回傳 false 是已經攔下來。
    const link = async (name: string) => inPage().findByRole("link", { name });
    await act(async () => expect(fireEvent.click(await link("设计稿"))).toBe(false));
    expect(app.calls("open_url")).toEqual([{ url: "https://example.com/a" }]);
    await act(async () => expect(fireEvent.click(await link("设计"))).toBe(false));
    expect(await screen.findByText("只能打开 http 与 https 的网址")).toBeTruthy();
    // 右鍵菜单的「打开链接」也會讓視窗自己換頁。
    expect(fireEvent.contextMenu(await link("设计稿"))).toBe(false);
    expect(fireEvent.contextMenu(inPage().getByText(/^見/))).toBe(true);
  });

  it("讨论的记录讀不到：寫出原因", async () => {
    await openBoard(board([], { discussions: TALKING }), [], { discussion_document: () => Promise.reject("error.discussionGone") });
    await open("export-format");
    expect(await inPage().findByText("读不到这份文档：找不到这场讨论，它可能刚归档或删除")).toBeTruthy();
  });

  it("看板讀不到了：寫出原因，已經讀到的內容留著", async () => {
    const { app, backend } = await openQueue();
    await inPage().findByText("大量匯出會逾時。");
    backend.failure = "error.noSpecs";
    await app.sendChanged("acme-web");
    expect((await main().findByRole("alert")).textContent).toContain("这个项目的文件夹里没有规范");
    expect(inPage().getByText("大量匯出會逾時。")).toBeTruthy();
  });

  it.each([
    ["归档了", [{ datedName: "2026-12-25-add-export-queue", date: "2026-12-25", name: "add-export-queue" }], "add-export-queue 已经归档", ["回到看板", "打开已归档的那一份"]],
    ["删除了", [], "找不到 add-export-queue，它可能已经删除，或文件读不到", ["回到看板"]],
  ])("詳情開著時变更被%s：说明原因，並回得去看板", async (_, archivedChanges, title, buttons) => {
    const { app, backend } = await openQueue();
    backend.board = board([], { archivedChanges });
    await app.sendChanged("acme-web");
    const said = (await main().findByText(title)).parentElement!;
    expect(within(said).getAllByRole("button").map((one) => one.textContent)).toEqual(buttons);
    expect(page()).toBeNull();
    await app.expectAccessible();
    await userEvent.click(main().getByRole("button", { name: "回到看板" }));
    expect(isOnBoard()).toBe(true);
  });

  it("来源讨论已經归档：打开只读的记录，再回得去变更", async () => {
    const lists = { active: [], archived: [talk("export-format")] };
    await openBoard(board([change("add-export-queue", { fromDiscussions: ["export-format"] })], { discussions: lists }), [], reading());
    await open("add-export-queue");
    await userEvent.click(inPage().getByRole("button", { name: /export-format/ }));
    expect(await main().findByRole("heading", { level: 1, name: "export-format" })).toBeTruthy();
    expect(page()).toBeNull();
    await userEvent.click(back(" add-export-queue"));
    expect(shown()).toBe("add-export-queue");
  });
});

describe("在詳情裡开工與跑下一步", () => {
  it("看完就开工：主區停在詳情，右上角寫出 agent；按它进入终端", async () => {
    const { app, setRows, terminals } = await openBoard(flow([queue]), [], { ...reading(), start_agent: () => "t18k" });
    await open("add-export-queue");
    // 一定會開新的，所以只帶標誌，旁邊和提示都不寫。
    const start = actions().getByRole("button", { name: "Claude Code 开工" });
    expect(start.title).toBe("");
    expect(actions().queryByText(/^開新的/)).toBeNull();
    await userEvent.click(start);
    await userEvent.click(actions().getByRole("button", { name: "用 worktree" }));
    expect(app.calls("start_agent")).toMatchObject([
      { start: { prompt: "/speclink-apply-with-worktree add-export-queue", work: { change: "add-export-queue" } } },
    ]);
    await setRows([row({ address: "t18k", work: applying("add-export-queue"), step })]);
    expect(shown()).toBe("add-export-queue");
    expect(terminals.opened).toHaveLength(0);
    const agent = actions().getByRole("button", { name: /t18k 实现 工作中$/ });
    await app.expectAccessible();
    await userEvent.click(agent);
    await terminals.ready("t18k");
  });

  it("被擋住：沒有「开工」，寫出在等哪兩個", async () => {
    const waiting = change("add-export-page", { wave: 2, blockedBy: ["add-export-queue", "add-export-storage"] });
    await openBoard(board([waiting]), [], reading());
    await open("add-export-page");
    expect(actions().queryByRole("button", { name: /开工/ })).toBeNull();
    expect(actions().getByText("等待：add-export-queue、add-export-storage")).toBeTruthy();
  });

  it("下一步送给正在做它的 agent，和卡片相同", async () => {
    const rows = [row({ address: "t18k", state: "done", work: applying("bulk-export") })];
    const { app } = await openBoard(board([started("bulk-export", 7, coded)]), rows, reading());
    await open("bulk-export");
    expect(actions().getByText("发给 t18k")).toBeTruthy();
    await userEvent.click(actions().getByRole("button", { name: "质量关卡" }));
    expect(app.calls("send_work")).toHaveLength(1);
    expect(shown()).toBe("bulk-export");
  });

  it("讨论也有下一步", async () => {
    const lists = { active: [talk("export-format", { status: "concluded", concluded: true })], archived: [] };
    const { app } = await openBoard(board([], { discussions: lists }), [], { ...reading(), start_agent: () => "t18k" });
    await open("export-format");
    await userEvent.click(actions().getByRole("button", { name: /写提案$/ }));
    expect(app.calls("start_agent")).toMatchObject([{ start: { work: { discussion: "export-format", skill: "propose" } } }]);
    expect(shown()).toBe("export-format");
  });
});

describe("詳情裡的其他動作", () => {
  const REPORT = { change_id: "add-export-queue", dimensions: [], findings: [], artifacts_analyzed: ["proposal"], artifacts_missing: [] };

  it("分析：結果顯示在頁內；失敗時寫出原因", async () => {
    let fail = false;
    const { app } = await openQueue({
      ...reading(),
      analyze_change: () =>
        fail ? Promise.reject("error.changeGone") : { validate: { valid: true, errors: [] }, analyze: REPORT },
    });
    await userEvent.click(actions().getByRole("button", { name: "分析" }));
    expect(await inPage().findByText("结构验证通过")).toBeTruthy();
    expect(app.calls("analyze_change")).toEqual([{ project: ROOT, change: "add-export-queue" }]);
    await userEvent.click(actions().getByRole("button", { name: "分析" }));
    expect(inPage().queryByText("结构验证通过")).toBeNull();
    fail = true;
    await userEvent.click(actions().getByRole("button", { name: "分析" }));
    expect(await inPage().findByText("找不到这个变更，它可能刚归档或删除")).toBeTruthy();
  });

  it("退回提案中：先確認；已經做過的寫出原因", async () => {
    const refused = JSON.stringify({ kind: "revertBlocked", checkedTasks: 3, touchedFiles: [] });
    const { app } = await openBoard(board([started("bulk-export")]), [], {
      ...reading(),
      revert_change: () => Promise.reject(refused),
    });
    await open("bulk-export");
    await userEvent.click(actions().getByRole("button", { name: "退回提案中" }));
    const dialog = within(await screen.findByRole("alertdialog", { name: "退回提案中？" }));
    expect(app.calls("revert_change")).toEqual([]);
    await userEvent.click(dialog.getByRole("button", { name: "退回" }));
    const why = within(await screen.findByRole("alertdialog", { name: "无法退回提案中" }));
    expect(why.getByText("可在任务标签页取消勾选后重试。")).toBeTruthy();
    await userEvent.click(why.getByRole("button"));
    expect(shown()).toBe("bulk-export");
  });

  const remove = async () => {
    await userEvent.click((await menuOf(actions(), "更多操作")).getByRole("menuitem", { name: "删除" }));
    return within(await screen.findByRole("alertdialog", { name: "删除变更？" }));
  };

  it("删除提案：確認後主區回到看板，看板上沒有它", async () => {
    const { app, backend } = await openBoard(board([queue, change("add-export-history")]), [], {
      ...reading(),
      delete_change: () => void (backend.board = board([queue])),
    });
    await open("add-export-history");
    const dialog = await remove();
    expect(dialog.getByText(/add-export-history/)).toBeTruthy();
    await app.expectAccessible();
    expect(app.calls("delete_change")).toEqual([]);
    await userEvent.click(dialog.getByRole("button", { name: "删除" }));
    expect(app.calls("delete_change")).toEqual([{ project: ROOT, change: "add-export-history" }]);
    await waitFor(() => expect(isOnBoard()).toBe(true));
    await waitFor(() => expect(cardOf("add-export-history")).toBeNull());
  });

  it("還在刪的時候去看別的变更：刪完後停在正在看的那一頁", async () => {
    let finish = () => {};
    const { app } = await openBoard(board([queue, change("add-export-page")]), [], {
      ...reading(),
      delete_change: () => new Promise<void>((done) => (finish = done)),
    });
    await open("add-export-queue");
    await userEvent.click((await remove()).getByRole("button", { name: "删除" }));
    await waitFor(() => expect(app.calls("delete_change")).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await press("Escape");
    await open("add-export-page");
    await act(async () => finish());
    expect(shown()).toBe("add-export-page");
  });

  it("刪不掉：停在詳情，寫出原因", async () => {
    await openQueue({ ...reading(), delete_change: () => Promise.reject("Permission denied") });
    await userEvent.click((await remove()).getByRole("button", { name: "删除" }));
    expect(await screen.findByText("Permission denied")).toBeTruthy();
    expect(shown()).toBe("add-export-queue");
  });

  it("勾任务：用任务的 ID；寫不進去時恢復成沒有勾，寫出原因", async () => {
    let fail = false;
    const { app } = await openBoard(board([started("bulk-export")]), [], {
      ...reading(),
      set_task_done: () => (fail ? Promise.reject("error.changeGone") : null),
    });
    await open("bulk-export");
    await goTo("任务");
    const box = () => inPage().getByRole("checkbox", { name: "任务 2" });
    await inPage().findByText("逐列寫出");
    const reads = app.calls("read_board").length;
    await userEvent.click(box());
    expect(app.calls("set_task_done")).toEqual([{ project: ROOT, change: "bulk-export", task: TASK.second, done: true }]);
    await waitFor(() => expect(app.calls("read_board").length).toBeGreaterThan(reads));

    // 个文件案沒有真的改變，重讀之後又是沒有勾。
    await waitFor(() => expect(box().getAttribute("aria-checked")).toBe("false"));
    fail = true;
    await userEvent.click(box());
    expect(await inPage().findByText("写回失败：找不到这个变更，它可能刚归档或删除")).toBeTruthy();
    expect(box().getAttribute("aria-checked")).toBe("false");
  });

  it("全部已完成與重置任务；寫不進去時寫出原因並重讀", async () => {
    let fail = false;
    const { app } = await openBoard(board([started("bulk-export")]), [], {
      ...reading(),
      set_all_tasks: () => (fail ? Promise.reject("Permission denied") : null),
    });
    await open("bulk-export");
    await goTo("任务");
    await userEvent.click(await inPage().findByRole("button", { name: "全部已完成" }));
    await userEvent.click(await inPage().findByRole("button", { name: "重置任务" }));
    expect(app.calls("set_all_tasks")).toEqual([
      { project: ROOT, change: "bulk-export", done: true },
      { project: ROOT, change: "bulk-export", done: false },
    ]);
    fail = true;
    const reads = app.calls("read_board").length;
    await userEvent.click(inPage().getByRole("button", { name: "全部已完成" }));
    expect(await screen.findByText("Permission denied")).toBeTruthy();
    await waitFor(() => expect(app.calls("read_board").length).toBeGreaterThan(reads));
  });

  it("移動任务：說出從第幾項移到第幾項；讀到移動之後的看板前，清單不能再動", async () => {
    const cards = board([started("bulk-export")]);
    /** 還在讀看板的；叫了就讀完。 */
    const pending: (() => void)[] = [];
    let slow = false;
    const { app } = await openBoard(cards, [], {
      ...reading(filesOf({ "tasks.md": `${TASKS}\n\n## 2. 收尾\n\n- [ ] 2.1 寫说明\n` })),
      read_board: () => (slow ? new Promise((done) => pending.push(() => done(cards))) : cards),
    });
    const finishOne = async () => {
      await waitFor(() => expect(pending).toHaveLength(1));
      await act(async () => pending.pop()!());
    };
    await open("bulk-export");
    await goTo("任务");
    await inPage().findByText("逐列寫出");
    const locked = () => inPage().getByRole<HTMLButtonElement>("button", { name: "重置任务" }).disabled;
    expect(locked()).toBe(false);
    slow = true;
    // agent 剛改了文件，看板已經在讀了。
    await app.sendChanged("acme-web");
    await waitFor(() => expect(pending).toHaveLength(1));
    // 放在下一組的標題上：排到那一組的最前面。
    drop(2, "g-3");
    await waitFor(() => expect(app.calls("move_task")).toHaveLength(1));
    expect(app.calls("move_task")).toEqual([{ project: ROOT, change: "bulk-export", from: 2, to: 3, before: true }]);
    await finishOne();
    expect(locked()).toBe(true);
    await finishOne();
    await waitFor(() => expect(locked()).toBe(false));
  });

  it("移除前置依赖；引擎拒絕時寫出原因", async () => {
    let fail = false;
    const { app } = await openBoard(
      board([change("add-export-page", { wave: 2, blockedBy: ["add-export-queue"], dependsOn: ["add-export-queue"] }), queue]),
      [],
      { ...reading(), set_change_depends: () => (fail ? Promise.reject("依賴成環") : null) },
    );
    await open("add-export-page");
    await goTo("排期");
    const drop = () => inPage().findByRole("button", { name: "移除前置 add-export-queue" });
    await userEvent.click(await drop());
    expect(app.calls("set_change_depends")).toEqual([
      { project: ROOT, change: "add-export-page", on: ["add-export-queue"], remove: true },
    ]);
    fail = true;
    await userEvent.click(await drop());
    expect(await screen.findByText("依賴成環")).toBeTruthy();
  });

  it("沒有直接归档：已就绪的变更與有结论的讨论都沒有", async () => {
    const lists = { active: [talk("export-format", { status: "concluded", concluded: true })], archived: [] };
    await openBoard(board([change("cleanup-api-errors", { ...ready, ...stamped })], { discussions: lists }), [], reading());
    await open("cleanup-api-errors");
    // 「归档并提交」是交给 agent 的下一步。
    const names = () => actions().getAllByRole("button").map((one) => one.getAttribute("aria-label") ?? one.textContent!.trim());
    expect(names()).not.toContain("归档");
    const menu = await menuOf(actions(), "更多操作");
    expect(menu.getAllByRole("menuitem").map((one) => one.textContent)).toEqual([expect.stringMatching(/^删除/)]);
    await userEvent.keyboard("{Escape}");
    await userEvent.click(back("看板"));
    await open("export-format");
    expect(names()).not.toContain("归档");
  });
});

describe("用別的 app 打开文档", () => {
  const SPEC = "speclink/changes/bulk-export/specs/export-queue/spec.md";
  const located = { path: `${COPY.path}/${SPEC}`, relative: SPEC };
  const openWith = () => menuOf(inPage(), "打开");
  const specFile = { kind: "change", name: "bulk-export", artifact: "specs/export-queue/spec.md" };

  it("只說是哪一份文档，不傳路徑；复制的是後端查到的位置", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    onMac();
    const { app } = await openBoard(board([started("bulk-export", 3, { worktree: COPY })]), [], {
      ...reading(),
      document_location: () => located,
    });
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { clipboard: { writeText } }));
    await open("bulk-export");
    await goTo("规范");
    await inPage().findAllByText("排隊匯出");
    for (const label of ["使用默认应用打开", "在 Finder 中显示", "复制路径"]) {
      const menu = await openWith();
      await waitFor(() => expect(menu.getByRole("menuitem", { name: label }).getAttribute("aria-disabled")).toBeNull());
      await userEvent.click(menu.getByRole("menuitem", { name: label }));
    }
    expect(app.calls("document_location")[0]).toEqual({ project: ROOT, document: specFile });
    expect(app.calls("open_document")).toEqual([{ project: ROOT, document: specFile }]);
    expect(app.calls("reveal_document")).toEqual([{ project: ROOT, document: specFile }]);
    expect(writeText).toHaveBeenCalledWith(located.path);
  });

  it.each([
    ["文件不見了", () => null],
    ["变更剛归档", () => Promise.reject("error.changeGone")],
  ])("%s：每一項都停用", async (_, location) => {
    const { app } = await openQueue({ ...reading(), document_location: location });
    const menu = await openWith();
    await waitFor(() => expect(app.calls("document_location")).toHaveLength(1));
    const items = menu.getAllByRole("menuitem");
    expect(items).toHaveLength(3);
    for (const one of items) expect(one.getAttribute("aria-disabled")).toBe("true");
  });

  it.each([
    ["文件剛剛才不見", "error.documentGone", "找不到这份文档，它可能刚移走或删除"],
    ["其實是別種文件", "fs.notDocument", "只能使用默认应用打开 markdown 文档"],
  ])("打不開，%s：寫出原因", async (_, reason, text) => {
    const { app } = await openBoard(board([], { discussions: TALKING }), [], {
      ...reading(),
      document_location: () => ({ path: "/x.md", relative: "x.md" }),
      open_document: () => Promise.reject(reason),
    });
    await open("export-format");
    const menu = await openWith();
    await waitFor(() => expect(menu.getAllByRole("menuitem")[0].getAttribute("aria-disabled")).toBeNull());
    await userEvent.click(menu.getAllByRole("menuitem")[0]);
    expect(app.calls("open_document")).toEqual([{ project: ROOT, document: { kind: "discussion", name: "export-format" } }]);
    expect(await screen.findByText(text)).toBeTruthy();
  });
});

it("hc 停了：詳情收起來，接回來之後還在；這時按 Esc 不會把它關掉", async () => {
  const { app } = await openQueue();
  await app.send(herdState({ connection: { state: "notRunning", version: null }, projects: [project("acme-web")] }));
  expect(page()).toBeNull();
  await press("Escape");
  await app.send(herdState({ projects: [project("acme-web")] }));
  await waitFor(() => expect(shown()).toBe("add-export-queue"));
});
