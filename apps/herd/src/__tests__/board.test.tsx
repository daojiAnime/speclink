import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { cardDndId } from "@speclink/ui";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Row } from "../herdState";
import { drop, pickUp } from "./fakeDrag";
import { main } from "./fakeTerminals";
import { answering, board, group, herdState, menuButton, openApp, project, row, rowsIn, select, speclinkStatus, work } from "./openApp";
import { agentOn, agentsOn, cardOf, cardsIn, change, coded, column, COPY, detailActions, detailName, openBoard, openCardMenu, openProject, started, talk } from "./openBoard";

vi.mock("@dnd-kit/core", async (original) => (await import("./fakeDrag")).withFakeDrag(await original()));
const chg = (name: string) => cardDndId("change", name);

const search = () => main().getByPlaceholderText<HTMLInputElement>("搜索看板卡片…");
const applying = (name: string) => work({ change: name, skill: "speclink-apply" });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("點有 Speclink 的项目顯示看板", () => {
  it("由左到右是讨论、提案中、进行中、已就绪", async () => {
    const { app } = await openBoard(
      board([change("add-team-invites"), started("bulk-export")], {
        discussions: { active: [talk("export-format")], archived: [] },
      }),
    );
    expect(app.calls("read_board")[0]).toEqual({ project: "/work/acme-web" });
    expect(main().getAllByRole("heading", { level: 2 }).map((one) => one.textContent)).toEqual([
      "变更",
      "讨论",
      "提案中",
      "进行中",
      "已就绪",
    ]);
    expect([cardsIn("discussions"), cardsIn("proposed"), cardsIn("in-progress"), cardsIn("ready")]).toEqual([
      ["export-format"],
      ["add-team-invites"],
      ["bulk-export"],
      [],
    ]);
    await app.expectAccessible();
  });

  it("切換看法緊接在「变更」後面，三種各有圖示；切換時標題列不變", async () => {
    await openBoard(board([started("add-sso-login", 7, { codeTotal: 7, codeComplete: 7, codeRemaining: 0 })]));
    const heading = () => main().getByRole("heading", { name: "变更" });
    const views = () => within(heading().nextElementSibling as HTMLElement).getAllByRole("tab");
    const icons = ["columns-3", "route", "hand"];
    for (const name of ["看板", "路线图", "手动验收"]) {
      await userEvent.click(views().find((one) => one.textContent!.startsWith(name))!);
      expect(views().map((one) => one.textContent)).toEqual(["看板", "路线图", "手动验收1"]);
      expect(views().map((one, at) => one.querySelector(`.lucide-${icons[at]}`) !== null)).toEqual([true, true, true]);
      expect(views().find((one) => one.getAttribute("aria-selected") === "true")!.textContent).toContain(name);
      // 每一種看法的標題下面都沒有说明，切換時才不會上下移動。
      expect(heading().closest("[data-page-header]")!.querySelector("p")).toBeNull();
    }
  });

  it("启用之後再點一次项目：四欄都是空的，各欄说明沒有項目", async () => {
    let enabled = false;
    openApp(herdState({ projects: [project("docs-site")] }), {
      project_speclink: () => speclinkStatus({ state: enabled ? "ready" : "none" }),
      enable_speclink: () => void (enabled = true),
    });
    await openProject("docs-site");
    const enable = await main().findByRole<HTMLButtonElement>("button", { name: "启用" });
    await waitFor(() => expect(enable.disabled).toBe(false));
    await userEvent.click(enable);
    await main().findByRole("heading", { name: "已经启用，从哪里开始？" });
    await openProject("docs-site");
    await main().findByText("暂无讨论");
    expect(within(column("proposed")).getByText("没有提案中的变更")).toBeTruthy();
    expect(within(column("in-progress")).getByText("没有进行中的变更")).toBeTruthy();
    expect(within(column("ready")).getByText("没有已就绪的变更")).toBeTruthy();
  });

  it("沒在做变更的 agent 不在看板上，左欄照常列出它", async () => {
    await openBoard(board([started("bulk-export")]), [row()]);
    expect(rowsIn(await group("acme-web"))).toHaveLength(1);
    expect(main().queryByText("t17p")).toBeNull();
  });
});

describe("看板的欄位與卡片照 Desktop", () => {
  it("欄內順序照後端给的，卡片寫出任务数與章", async () => {
    await openBoard(
      board([
        change("add-team-invites"),
        change("add-export-page", { reviewStatus: "reviewed" }),
        started("bulk-export", 3),
      ]),
    );
    expect(cardsIn("proposed")).toEqual(["add-team-invites", "add-export-page"]);
    expect(within(cardOf("bulk-export")).getByText("3/8")).toBeTruthy();
    expect(within(cardOf("add-export-page")).getByLabelText("已审查")).toBeTruthy();
  });

  it("搜索只留名称或描述符合的，清掉後恢復", async () => {
    await openBoard(
      board([change("add-team-invites"), change("bulk-export"), change("add-links", { summary: "invite 的链接" })]),
    );
    await userEvent.type(search(), "invite");
    expect(cardsIn("proposed")).toEqual(["add-team-invites", "add-links"]);
    await userEvent.clear(search());
    expect(cardsIn("proposed")).toHaveLength(3);
  });

  it("搜索文档的內容：只剩找到的卡片，寫出文档與前後文；清掉後恢復", async () => {
    const found = { kind: "change", id: "bulk-export", artifact: "design.md", snippet: "…匯出成 CSV 个文件案…" };
    const { app } = await openBoard(board([change("bulk-export"), change("add-team-invites")]), [], {
      search_board: ({ query }) => (query === "CSV" ? [found] : []),
    });
    await userEvent.type(search(), "CSV");
    await waitFor(() => expect(cardsIn("proposed")).toEqual(["bulk-export"]));
    const card = within(cardOf("bulk-export"));
    expect(card.getByText("design.md")).toBeTruthy();
    expect(cardOf("bulk-export").textContent).toContain("…匯出成 CSV 个文件案…");
    // 停下來才查，不是每個字查一次。
    expect(app.calls("search_board")).toEqual([{ project: "/work/acme-web", query: "CSV" }]);
    await userEvent.clear(search());
    expect(cardsIn("proposed")).toHaveLength(2);
    expect(card.queryByText("design.md")).toBeNull();
  });

  it("沒有查到文档的內容：仍然比對名称；清掉之後才回來的結果不算", async () => {
    let answer = { done: (_: unknown) => {}, fail: (_: unknown) => {} };
    const { app } = await openBoard(board([change("bulk-export"), change("add-team-invites")]), [], {
      search_board: () => new Promise((done, fail) => (answer = { done, fail })),
    });
    await userEvent.type(search(), "bulk");
    await waitFor(() => expect(app.calls("search_board")).toHaveLength(1));
    await act(async () => answer.fail("Permission denied"));
    expect(cardsIn("proposed")).toEqual(["bulk-export"]);
    expect(main().queryByRole("alert")).toBeNull();
    await userEvent.type(search(), "-");
    await waitFor(() => expect(app.calls("search_board")).toHaveLength(2));
    await userEvent.clear(search());
    await act(async () => answer.done([{ kind: "change", id: "bulk-export", artifact: "design.md", snippet: "bulk-" }]));
    expect(within(cardOf("bulk-export")).queryByText("design.md")).toBeNull();
  });

  it("依賴成環時说明原因", async () => {
    await openBoard(board([change("bulk-export")], { planError: "bulk-export → bulk-export" }));
    expect(main().getByRole("note").textContent).toBe("依赖成环：bulk-export → bulk-export");
  });
});

describe("文件改變時自動更新看板", () => {
  it("agent 勾了一項任务：不必重新點项目，搜索的文字與捲動位置都留著", async () => {
    const { app, backend } = await openBoard(board([started("bulk-export", 3)]));
    expect(app.calls("watch_board")).toEqual([{ project: "/work/acme-web" }]);
    await userEvent.type(search(), "bulk");
    const card = cardOf("bulk-export");
    backend.board = board([started("bulk-export", 4)]);
    await app.sendChanged("acme-web");
    expect(await within(card).findByText("4/8")).toBeTruthy();
    // 同一個元素：沒有重新掛載，捲動位置才會留著。
    expect(cardOf("bulk-export")).toBe(card);
    expect(search().value).toBe("bulk");
    // 可能多了 worktree，要再請後端看一次該監看哪裡。
    expect(app.calls("watch_board")).toHaveLength(2);
  });

  it("別的项目的文件改變時不重讀", async () => {
    const { app } = await openBoard();
    const before = app.calls("read_board").length;
    await app.sendChanged("acme-api");
    expect(app.calls("read_board")).toHaveLength(before);
  });

  it("還沒讀完又改變：同時只讀一份，讀完補讀一次", async () => {
    const answers: ((next: unknown) => void)[] = [];
    const { app } = await openBoard(undefined, [], { read_board: () => new Promise((done) => answers.push(done)) });
    const answer = (n: number) => act(async () => answers[n](board([started("bulk-export", n + 1)])));
    // 剛打开時讀兩次，先讀完，後面的才是文件改變引起的。
    await answer(0);
    await answer(1);
    expect(answers).toHaveLength(2);
    for (let n = 0; n < 4; n++) await app.sendChanged("acme-web");
    expect(answers).toHaveLength(3);
    await answer(2);
    expect(answers).toHaveLength(4);
    await answer(3);
    expect(within(cardOf("bulk-export")).getByText("4/8")).toBeTruthy();
    expect(answers).toHaveLength(4);
  });

  it("監看還沒掛好就看得到卡片；掛好之後補讀一次，中間的改變才不會漏掉", async () => {
    let mounted = () => {};
    const { app, backend } = await openBoard(board([started("bulk-export", 3)]), [], {
      watch_board: () => new Promise<void>((done) => (mounted = done)),
    });
    expect(await within(cardOf("bulk-export")).findByText("3/8")).toBeTruthy();
    backend.board = board([started("bulk-export", 4)]);
    await act(async () => mounted());
    expect(await within(cardOf("bulk-export")).findByText("4/8")).toBeTruthy();
    // 个文件案改變之後要先重新監看才讀，否則會漏掉剛多出來的 worktree。
    const before = app.calls("read_board").length;
    await app.sendChanged("acme-web");
    expect(app.calls("read_board")).toHaveLength(before);
    await act(async () => mounted());
    expect(app.calls("read_board")).toHaveLength(before + 1);
  });

  it("監看掛不上：照樣讀得到看板", async () => {
    await openBoard(board([started("bulk-export")]), [], { watch_board: () => Promise.reject("too many files") });
    await waitFor(() => expect(cardsIn("in-progress")).toEqual(["bulk-export"]));
  });

  it("變成讀不懂：说明原因，保留最後一次的卡片；修好之後收起说明", async () => {
    const { app, backend } = await openBoard(board([started("bulk-export")]));
    backend.failure = ".speclink.yaml: 第 1 行讀不懂";
    await app.sendChanged("acme-web");
    const alert = await main().findByRole("alert");
    expect(alert.textContent).toContain(".speclink.yaml: 第 1 行讀不懂");
    expect(cardsIn("in-progress")).toEqual(["bulk-export"]);
    await app.expectAccessible();
    backend.failure = null;
    await app.sendChanged("acme-web");
    await waitFor(() => expect(main().queryByRole("alert")).toBeNull());
  });

  it("第一次就讀不到：不說「沒有变更」；再點一次项目時重讀", async () => {
    let failure = true;
    await openBoard(undefined, [], {
      read_board: () => (failure ? Promise.reject("error.notFolder") : board([started("bulk-export")])),
    });
    expect((await main().findByRole("alert")).textContent).toContain("找不到这个文件夹");
    expect(main().queryByText("没有进行中的变更")).toBeNull();
    failure = false;
    await openProject();
    await waitFor(() => expect(cardsIn("in-progress")).toEqual(["bulk-export"]));
  });

  it("離開看板後不再監看", async () => {
    const { app } = await openBoard();
    await userEvent.click(screen.getByRole("button", { name: "设置" }));
    await waitFor(() => expect(app.calls("watch_board")).toEqual([{ project: "/work/acme-web" }, { project: null }]));
  });
});

describe("拖曳調整卡片順序", () => {
  const three = board([change("add-export-page"), change("add-team-invites"), change("bulk-export"), started("cleanup")]);

  it("拖到第一張：寫進项目，再讀一次", async () => {
    const { app, backend } = await openBoard(three, [], {
      reorder_card: () => void (backend.board = board([change("bulk-export"), change("add-export-page")])),
    });
    pickUp(chg("bulk-export"));
    drop(chg("bulk-export"), chg("add-export-page"));
    expect(app.calls("reorder_card")).toEqual([
      { project: "/work/acme-web", kind: "change", id: "bulk-export", prev: null, next: "add-export-page" },
    ]);
    await waitFor(() => expect(cardsIn("proposed")).toEqual(["bulk-export", "add-export-page"]));
  });

  it("拖到別的欄位什麼都不改", async () => {
    const { app } = await openBoard(three);
    pickUp(chg("bulk-export"));
    drop(chg("bulk-export"), chg("cleanup"));
    expect(app.calls("reorder_card")).toEqual([]);
  });

  it("拖到它依賴的变更前面：回到原位", async () => {
    const { app } = await openBoard(board([change("add-export-page"), change("bulk-export", { dependsOn: ["add-export-page"] })]));
    pickUp(chg("bulk-export"));
    drop(chg("bulk-export"), chg("add-export-page"));
    expect(app.calls("reorder_card")).toEqual([]);
    expect(cardsIn("proposed")).toEqual(["add-export-page", "bulk-export"]);
  });

  it("拖到一半进入终端，之後才放開：看不到看板時仍然不讀", async () => {
    const { app } = await openBoard(three, [row()]);
    pickUp(chg("bulk-export"));
    await select("t17p");
    drop(chg("bulk-export"), chg("cleanup"));
    const reads = () => app.calls("read_board").length;
    const before = reads();
    await app.sendChanged("acme-web");
    expect(reads()).toBe(before);
    await userEvent.click(main().getByRole("button", { name: "返回看板" }));
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
  });

  it("沒有寫成功：说明原因並重讀", async () => {
    const { app } = await openBoard(three, [], { reorder_card: () => Promise.reject("違反依賴") });
    const before = app.calls("read_board").length;
    pickUp(chg("bulk-export"));
    drop(chg("bulk-export"), chg("add-export-page"));
    expect(await screen.findByText("違反依賴")).toBeTruthy();
    await waitFor(() => expect(app.calls("read_board")).toHaveLength(before + 1));
  });

  it("拖曳時文件改變：放開之後才更新，手上的卡片不會被換掉", async () => {
    const { app, backend } = await openBoard(three);
    pickUp(chg("bulk-export"));
    backend.board = board([change("add-team-invites")]);
    await app.sendChanged("acme-web");
    expect(cardsIn("proposed")).toHaveLength(3);
    drop(chg("bulk-export"), "proposed");
    await waitFor(() => expect(cardsIn("proposed")).toEqual(["add-team-invites"]));
  });
});

describe("卡片寫出誰在做", () => {
  it("正在实现：圖示、編號、步驟與状态", async () => {
    const { app } = await openBoard(board([started("bulk-export")]), [
      row({ work: applying("bulk-export"), step: { kind: "skill", skill: "speclink-apply" } }),
    ]);
    const agent = agentOn("bulk-export", "t17p");
    expect(agent.getByRole("img", { name: "Claude Code" })).toBeTruthy();
    for (const text of ["t17p", "实现"]) expect(agent.getByText(text).closest(".sr-only")).toBeNull();
    // 轉圈圈就看得出在工作；文字在提示與螢幕閱讀器裡。
    const enter = agent.getByRole("button", { name: "Claude Code t17p 实现 工作中" });
    expect(enter.querySelector(".animate-spin")!.classList).toContain("text-status-progress");
    expect(agent.getByText("工作中").classList).toContain("sr-only");
    expect(agent.getByText("实现").closest("[title]")!.getAttribute("title")).toBe("实现 · 工作中");
    await app.expectAccessible();
  });

  it("agent 直接接在卡片底部，沒有自己的外框；好幾個時以分隔線隔開，最下面是下一步與菜单", async () => {
    await openBoard(board([started("bulk-export")]), [
      row({ address: "t17p", created: 1, state: "done", work: applying("bulk-export") }),
      row({ address: "t19a", created: 2, state: "done", work: applying("bulk-export") }),
    ]);
    const footer = cardOf("bulk-export").querySelector<HTMLElement>("[data-card-footer]")!;
    const agents = within(footer).getAllByRole("group");
    expect(agents.map((one) => one.getAttribute("aria-label"))).toEqual(["t17p", "t19a"]);
    for (const one of agents) expect(one.className).not.toMatch(/(^| )(border|bg-card|shadow|rounded)/);
    expect(agents[0].parentElement).toBe(agents[1].parentElement);
    expect(agents[0].parentElement!.className).toContain("divide-y");
    const menu = within(footer).getByRole("button", { name: "bulk-export 的菜单" });
    expect(agents[1].compareDocumentPosition(menu) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(agents[0].parentElement!.classList).toContain("border-b");
  });

  it("第一行是標誌、編號標籤與圓點，第二行是正在做的事；要用户處理時接著寫出状态，整行換顏色", async () => {
    const working = row({ work: applying("bulk-export"), step: { kind: "skill", skill: "speclink-apply" } });
    const { setRows } = await openBoard(board([started("bulk-export")]), [working]);
    const lines = () => {
      const enter = agentOn("bulk-export", "t17p").getByRole("button", { name: /t17p.*实现/ });
      return [...enter.children] as HTMLElement[];
    };
    /** 看得到的字；其他的只在提示與螢幕閱讀器裡。 */
    const seen = () =>
      lines().map((one) => {
        const copy = one.cloneNode(true) as HTMLElement;
        copy.querySelectorAll(".sr-only").forEach((hidden) => hidden.remove());
        return copy.textContent!.trim().replace(/\s+/g, " ");
      });
    const second = () => lines()[1];
    expect([seen(), second().title]).toEqual([["t17p", "实现"], "实现 · 工作中"]);
    expect(second().className).not.toMatch(/text-(status|destructive)/);
    await setRows([{ ...working, state: "blocked", waiting: "question" }]);
    expect([seen(), second().title]).toEqual([["t17p", "实现 · 在问你问题"], "实现 · 在问你问题"]);
    expect(second().className).toContain("text-status-warning");
    // 列位窄的時候截短的是正在做的事，不是状态。
    expect(within(second()).getByText("实现").classList).toContain("truncate");
    expect(within(second()).getByText("在问你问题").classList).toContain("shrink-0");
    await setRows([{ ...working, state: "error" }]);
    expect(seen()[1]).toBe("实现 · 出错了");
    expect(second().className).toContain("text-destructive");
    for (const [state, text] of [["done", "做完了"], ["idle", "空闲"]] as const) {
      await setRows([{ ...working, state }]);
      expect([seen(), second().title]).toEqual([["t17p", "实现"], `实现 · ${text}`]);
      expect(second().className).not.toMatch(/text-(status|destructive)/);
      expect(lines()[0].querySelector(".rounded-full")!.className).not.toContain("animate-");
    }
  });

  it("開始等用户：換成橘色，寫出在等什麼", async () => {
    const working = row({ work: applying("bulk-export") });
    const { setRows } = await openBoard(board([started("bulk-export")]), [working]);
    await setRows([{ ...working, state: "blocked", waiting: "question" }]);
    const text = agentOn("bulk-export", "t17p").getByText("在问你问题");
    expect(text.closest("[title]")!.className).toContain("text-status-warning");
  });

  it("沒有標籤、在 worktree 裡的也算；別的变更的 worktree 不算", async () => {
    const at = (path: string) => ({ worktree: { branch: "speclink/x", path } });
    await openBoard(
      board([
        started("add-team-invites", 1, at("/work/acme-web.worktrees/add-team-invites")),
        started("add-team", 1, at("/work/acme-web.worktrees/add-team")),
      ]),
      [row({ address: "t18k", folder: "/work/acme-web.worktrees/add-team-invites/src" })],
    );
    expect([agentsOn("add-team-invites"), agentsOn("add-team")]).toEqual([["t18k"], []]);
  });

  it("沒有变更的標籤，但最後碰過這個变更的也算", async () => {
    const both = board([started("bulk-export"), started("add-team-invites")]);
    await openBoard(both, [
      row({ address: "t21c", work: work({ focus: "bulk-export" }) }),
      row({ address: "t18k", work: work({ change: "add-team-invites", focus: "bulk-export" }) }),
    ]);
    expect([agentsOn("bulk-export"), agentsOn("add-team-invites")]).toEqual([["t21c"], ["t18k"]]);
  });

  it("寫完提案停下來的不算；還在寫的算", async () => {
    const proposing = (address: string, state: "done" | "working") =>
      row({ address, state, work: work({ change: "bulk-export", skill: "speclink-propose" }) });
    await openBoard(board([change("bulk-export")]), [proposing("t18k", "done"), proposing("t19a", "working")]);
    expect(agentsOn("bulk-export")).toEqual(["t19a"]);
  });

  it("寫完提案停下來，但沒有变更的標籤：最後碰過這個变更的仍然算", async () => {
    await openBoard(board([change("bulk-export")]), [
      row({ address: "t18k", state: "done", work: work({ focus: "bulk-export", skill: "speclink-propose" }) }),
    ]);
    expect(agentsOn("bulk-export")).toEqual(["t18k"]);
  });

  it("算在讨论上的：列在讨论卡上；工作資料夾在別的变更的 worktree 裡時，也列在那張变更卡上", async () => {
    const cards = board([started("bulk-export", 3, { worktree: COPY }), change("add-export-page")], {
      discussions: { active: [talk("export-plan", { status: "promoted", hold: true, promotedTo: ["add-export-page"] })], archived: [] },
    });
    await openBoard(cards, [
      row({ address: "t20b", state: "done", folder: COPY.path, work: work({ discussion: "export-plan", skill: "speclink-propose" }) }),
    ]);
    expect(["export-plan", "bulk-export", "add-export-page"].map(agentsOn)).toEqual([["t20b"], ["t20b"], []]);
  });

  it("好幾個 agent 依打开的先後；通用终端不算", async () => {
    const worktree = { branch: "speclink/bulk-export", path: "/work/acme-web.worktrees/bulk-export" };
    await openBoard(board([started("bulk-export", 3, { worktree })]), [
      row({ address: "t17p", created: 1, folder: worktree.path }),
      row({ address: "t19a", created: 2, work: applying("bulk-export") }),
      row({ address: "t20b", created: 3, agent: "terminal", state: null, work: applying("bulk-export") }),
    ]);
    expect(agentsOn("bulk-export")).toEqual(["t17p", "t19a"]);
  });

  it("讨论的卡片也列出正在談的 agent", async () => {
    await openBoard(
      board([], { discussions: { active: [talk("export-format"), talk("invite-links")], archived: [] } }),
      [row({ work: work({ discussion: "export-format", skill: "speclink-discuss" }) })],
    );
    expect([agentsOn("export-format"), agentsOn("invite-links")]).toEqual([["t17p"], []]);
  });
});

describe("點卡片打开整頁詳情，點 agent 进入终端", () => {
  const showing = (name: string) => waitFor(() => expect(detailName()).toBe(name));
  const two = (second: Partial<Parameters<typeof row>[0]> = {}) => [
    row({ address: "t17p", created: 1, work: applying("bulk-export") }),
    row({ address: "t19a", created: 2, work: applying("bulk-export"), ...second }),
  ];
  const cards = board([started("bulk-export"), change("add-team-invites")]);

  it("有 agent 在做的变更：點名称或空白處都是它的整頁詳情，兩個 agent 照舊", async () => {
    const { app, terminals } = await openBoard(cards, two({ state: "blocked", waiting: "question" }));
    for (const spot of [() => within(cardOf("bulk-export")).getByText("bulk-export"), () => cardOf("bulk-export")]) {
      await userEvent.click(spot());
      await showing("bulk-export");
      await userEvent.click(main().getByRole("button", { name: "返回看板" }));
    }
    expect(terminals.opened).toHaveLength(0);
    expect(["terminal_interrupt", "close_agents", "send_work"].flatMap((command) => app.calls(command))).toEqual([]);
  });

  it("點其中一列，進入那一個", async () => {
    const { terminals } = await openBoard(cards, two({ state: "blocked", waiting: "question" }));
    await userEvent.click(agentOn("bulk-export", "t17p").getByRole("button", { name: /t17p.*工作中/ }));
    await terminals.ready("t17p");
    expect(terminals.opened).toHaveLength(1);
  });

  const talks = (...active: ReturnType<typeof talk>[]) => board([], { discussions: { active, archived: [] } });

  it("還有刀沒轉出的讨论：寫完提案停下來的 agent 列在卡片上，點卡片是讨论的詳情", async () => {
    const stopped = row({ address: "t20b", state: "done", work: work({ discussion: "export-plan", skill: "speclink-propose" }) });
    const { terminals } = await openBoard(talks(talk("export-plan", { status: "promoted", hold: true, promotedTo: ["add-export-queue"] })), [stopped]);
    expect(agentsOn("export-plan")).toEqual(["t20b"]);
    await userEvent.click(cardOf("export-plan"));
    await showing("export-plan");
    expect(terminals.opened).toHaveLength(0);
  });

  it("正在談的讨论：先是整頁詳情，再點裡面的 agent 才进入终端", async () => {
    const talking = row({ address: "t21d", work: work({ discussion: "background-exports", skill: "speclink-discuss" }) });
    const { terminals } = await openBoard(talks(talk("background-exports")), [talking]);
    await userEvent.click(cardOf("background-exports"));
    await showing("background-exports");
    expect(terminals.opened).toHaveLength(0);
    await userEvent.click(detailActions().getByRole("button", { name: /t21d / }));
    await terminals.ready("t21d");
  });
});

describe("卡片寫出在等什麼", () => {
  const blocked = change("add-export-page", { wave: 2, blockedBy: ["add-export-queue", "add-export-storage"] });
  const manual = started("add-sso-login", 11, {
    stage: "in-progress",
    totalTasks: 13,
    codeTotal: 11,
    codeComplete: 11,
    codeRemaining: 0,
  });

  it("被擋住：寫出在等幾個，滑鼠移上去看得到名称", async () => {
    await openBoard(board([blocked]));
    const text = within(cardOf("add-export-page")).getByText("等前面 2 个归档");
    expect(text.closest("[title]")!.getAttribute("title")).toBe("等待：add-export-queue、add-export-storage");
  });

  it("只剩手动任务：寫出有幾個可以試", async () => {
    const { app } = await openBoard(board([manual]));
    expect(within(cardOf("add-sso-login")).getByText("2 个手动任务，可以试了")).toBeTruthy();
    await app.expectAccessible();
  });

  it("被擋住，也轮次到用户：兩個都寫", async () => {
    await openBoard(board([{ ...manual, wave: 2, blockedBy: ["add-export-queue"] }]));
    const card = within(cardOf("add-sso-login"));
    expect(card.getByText("等前面 1 个归档")).toBeTruthy();
    expect(card.getByText("2 个手动任务，可以试了")).toBeTruthy();
  });

  it("有 agent 在做時不寫", async () => {
    await openBoard(board([blocked, manual]), [
      row({ address: "t17p", work: applying("add-export-page") }),
      row({ address: "t18k", work: applying("add-sso-login") }),
    ]);
    expect(main().queryByText("等前面 2 个归档")).toBeNull();
    expect(main().queryByText("2 个手动任务，可以试了")).toBeNull();
  });
});

const peek = async (name: string, address: string) => {
  await userEvent.click(agentOn(name, address).getByRole("button", { name: `看 ${address} 的最后几行` }));
  return agentOn(name, address);
};
const input = (name: string, address: string) =>
  agentOn(name, address).getByRole<HTMLInputElement>("textbox", { name: `发给 ${address}` });

describe("在卡片上看最後幾行並傳一句話", () => {
  const cards = board([started("bulk-export"), started("add-team-invites")]);
  const done = row({ address: "t18k", state: "done", work: applying("bulk-export") });
  const reading = (addresses: unknown) => (addresses as string[]).map((address) => ({ address, lines: [`${address} 的画面`] }));

  it("展开前不讀它的畫面；展开後看得到，收起來後不再讀", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { app } = await openBoard(cards, [done, row({ address: "t17p", work: applying("bulk-export") })], {
      read_cards: ({ addresses }) => reading(addresses),
    });
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(app.calls("read_cards")).toEqual([]);
    const agent = await peek("bulk-export", "t18k");
    expect(await agent.findByText("t18k 的画面")).toBeTruthy();
    await app.expectAccessible();
    const before = app.calls("read_cards").length;
    await act(() => vi.advanceTimersByTimeAsync(2500));
    expect(app.calls("read_cards").length).toBeGreaterThan(before);
    expect(app.calls("read_cards").every(({ addresses }) => String(addresses) === "t18k")).toBe(true);

    await peek("bulk-export", "t18k");
    const after = app.calls("read_cards").length;
    await act(() => vi.advanceTimersByTimeAsync(6000));
    expect(app.calls("read_cards")).toHaveLength(after);
    expect(agent.queryByRole("textbox")).toBeNull();
  });

  it("看不到看板時不讀，回來之後接著讀；展开的仍然展开，讀到的留著", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { app } = await openBoard(cards, [done], { read_cards: ({ addresses }) => reading(addresses) });
    await (await peek("bulk-export", "t18k")).findByText("t18k 的画面");
    const reads = () => app.calls("read_cards").length;
    const tab = (name: RegExp) => userEvent.click(main().getByRole("tab", { name }));
    const away = [
      { leave: () => select("t18k"), back: () => userEvent.click(main().getByRole("button", { name: "返回看板" })) },
      { leave: () => tab(/^规范/), back: () => tab(/^变更/) },
      { leave: () => userEvent.click(within(cardOf("add-team-invites")).getByText("add-team-invites")), back: () => userEvent.keyboard("{Escape}") },
    ];
    for (const { leave, back } of away) {
      await leave();
      const before = reads();
      await act(() => vi.advanceTimersByTimeAsync(6000));
      expect(reads()).toBe(before);
      await back();
      expect(agentOn("bulk-export", "t18k").getByText("t18k 的画面")).toBeTruthy();
      await waitFor(() => expect(reads()).toBeGreaterThan(before));
    }
  });

  it("請它補測試：发送後仍在看板", async () => {
    const { app, terminals } = await openBoard(cards, [done]);
    await peek("bulk-export", "t18k");
    await userEvent.type(input("bulk-export", "t18k"), "補上空資料的測試{Enter}");
    expect(app.calls("send_text")).toEqual([{ address: "t18k", text: "補上空資料的測試" }]);
    expect(input("bulk-export", "t18k").value).toBe("");
    expect(terminals.opened).toHaveLength(0);
  });

  it("发送的瞬間開始等用户：保留文字並说明", async () => {
    await openBoard(cards, [done], { send_text: () => Promise.reject({ kind: "blocked" }) });
    await peek("bulk-export", "t18k");
    await userEvent.type(input("bulk-export", "t18k"), "補測試{Enter}");
    expect(input("bulk-export", "t18k").value).toBe("補測試");
    expect(agentOn("bulk-export", "t18k").getByRole("alert").textContent).toBe("t18k 在等你回答，请进入终端回答。");
  });

  it("发送後进入终端，才知道沒有送到：看不到卡片上的说明，所以另外通知；回來時文字與说明都在", async () => {
    let fail = (_: unknown) => {};
    const { terminals } = await openBoard(cards, [done], { send_text: () => new Promise((_, reject) => (fail = reject)) });
    await peek("bulk-export", "t18k");
    await userEvent.type(input("bulk-export", "t18k"), "補測試{Enter}");
    await select("t18k");
    await terminals.ready("t18k");
    await act(async () => fail({ kind: "blocked" }));
    expect(await screen.findByText("t18k 没有收到你发的话")).toBeTruthy();
    await userEvent.click(main().getByRole("button", { name: "返回看板" }));
    expect(input("bulk-export", "t18k").value).toBe("補測試");
    expect(agentOn("bulk-export", "t18k").getByRole("alert").textContent).toBe("t18k 在等你回答，请进入终端回答。");
  });

  it("輸入到一半，另一個变更的文件改變：文字、游標與展开都留著", async () => {
    const { app, backend } = await openBoard(cards, [done]);
    await peek("bulk-export", "t18k");
    const box = input("bulk-export", "t18k");
    await userEvent.type(box, "補上空資料");
    box.setSelectionRange(2, 2);
    backend.board = board([started("bulk-export"), started("add-team-invites", 5)]);
    await app.sendChanged("acme-web");
    expect(await within(cardOf("add-team-invites")).findByText("5/8")).toBeTruthy();
    expect(input("bulk-export", "t18k")).toBe(box);
    expect([box.value, box.selectionStart, document.activeElement]).toEqual(["補上空資料", 2, box]);
  });
});

describe("從卡片关闭 agent", () => {
  it("做完的：那一列消失，卡片留在原位", async () => {
    const working = row({ address: "t17p", work: applying("bulk-export") });
    const done = row({ address: "t18k", state: "done", created: 2, work: applying("bulk-export") });
    const { app, setRows } = await openBoard(board([started("bulk-export", 3)]), [working, done], answering());
    await userEvent.click(agentOn("bulk-export", "t18k").getByRole("button", { name: "关闭 t18k" }));
    expect(app.calls("close_agents")).toEqual([
      { terminals: [{ address: "t18k", seenState: "done" }], confirmed: false },
    ]);
    await setRows([working]);
    expect(agentsOn("bulk-export")).toEqual(["t17p"]);
    expect(within(cardOf("bulk-export")).getByText("3/8")).toBeTruthy();
    expect(await screen.findByText("已关闭 t18k")).toBeTruthy();
  });

  it("正在工作的：先變成「关闭？」，3 秒沒有再按就恢復", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { app } = await openBoard(
      board([started("bulk-export")]),
      [row({ work: applying("bulk-export") })],
      answering({ outcome: "needsConfirm", children: 0 }),
    );
    await userEvent.click(agentOn("bulk-export", "t17p").getByRole("button", { name: "关闭 t17p" }));
    expect(agentOn("bulk-export", "t17p").getByRole("button", { name: "关闭？" })).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(agentOn("bulk-export", "t17p").getByRole("button", { name: "关闭 t17p" })).toBeTruthy();
    expect(app.calls("close_agents")).toHaveLength(1);
  });
});

describe("卡片上的 agent 菜单", () => {
  const cards = board([started("bulk-export"), started("add-team-invites", 1)]);
  const working = row({ folder: "/work/acme-web.worktrees/x", work: applying("bulk-export") });

  it("中断、在 Finder 打开、复制编号", async () => {
    const { app } = await openBoard(cards, [working], { terminal_interrupt: () => "stopped" });
    const copied = vi.fn(async () => {});
    vi.stubGlobal("navigator", { userAgent: navigator.userAgent, clipboard: { writeText: copied } });
    const menu = await openCardMenu("bulk-export", "t17p");
    expect(menuButton().classList).toContain("data-[state=open]:bg-foreground/5");
    // 工作中時後面還有卡片自己的項目，見「沒有下一步可按時不多占一列」。
    expect(menu.getAllByRole("menuitem").slice(0, 3).map((one) => one.textContent)).toEqual([
      "中断",
      "打开文件夹",
      "复制编号",
    ]);
    await app.expectAccessible({ menuOpen: true });
    await userEvent.click(menu.getByRole("menuitem", { name: "中断" }));
    expect(app.calls("terminal_interrupt")).toEqual([{ address: "t17p" }]);
    await userEvent.click((await openCardMenu("bulk-export", "t17p")).getByRole("menuitem", { name: "打开文件夹" }));
    expect(app.calls("open_folder")).toEqual([{ path: "/work/acme-web.worktrees/x" }]);
    await userEvent.click((await openCardMenu("bulk-export", "t17p")).getByRole("menuitem", { name: "复制编号" }));
    expect(copied).toHaveBeenCalledWith("t17p");
  });

  it("沒有停下來：说明", async () => {
    await openBoard(cards, [working], { terminal_interrupt: () => "stillWorking" });
    await userEvent.click((await openCardMenu("bulk-export", "t17p")).getByRole("menuitem", { name: "中断" }));
    expect(await screen.findByText("它还没停下来，可以再按一次中断。")).toBeTruthy();
  });

  it("沒在工作時不能中断", async () => {
    await openBoard(cards, [{ ...working, state: "done" }]);
    const menu = await openCardMenu("bulk-export", "t17p");
    expect(menu.getByRole("menuitem", { name: "中断" }).getAttribute("aria-disabled")).toBe("true");
  });

  it("换成别的变更：移到那張卡片，工作沒有中断", async () => {
    const { app, setRows } = await openBoard(cards, [working]);
    const menu = await openCardMenu("bulk-export", "t17p");
    expect(menu.getByRole("menuitemradio", { name: "bulk-export" }).getAttribute("aria-checked")).toBe("true");
    await userEvent.click(menu.getByRole("menuitemradio", { name: "add-team-invites" }));
    expect(app.calls("set_work_change")).toEqual([{ address: "t17p", change: "add-team-invites" }]);
    await setRows([{ ...working, work: applying("add-team-invites") }]);
    expect([agentsOn("bulk-export"), agentsOn("add-team-invites")]).toEqual([[], ["t17p"]]);
    expect(app.calls("terminal_interrupt")).toEqual([]);
  });

  it("在 worktree 裡换成别的变更：只列在新的那張；不标记時照資料夾列回來", async () => {
    const worktree = { branch: "speclink/bulk-export", path: "/work/acme-web.worktrees/x" };
    const inside = board([started("bulk-export", 3, { worktree }), started("add-team-invites", 1)]);
    const { setRows } = await openBoard(inside, [working]);
    expect([agentsOn("bulk-export"), agentsOn("add-team-invites")]).toEqual([["t17p"], []]);
    await setRows([{ ...working, work: applying("add-team-invites") }]);
    expect([agentsOn("bulk-export"), agentsOn("add-team-invites")]).toEqual([[], ["t17p"]]);
    await setRows([{ ...working, work: work() }]);
    expect([agentsOn("bulk-export"), agentsOn("add-team-invites")]).toEqual([["t17p"], []]);
  });
});

describe("沒有下一步可按時不多占一列", () => {
  const doing = (extra: Partial<Row> = {}) =>
    row({ work: applying("bulk-export"), step: { kind: "skill", skill: "speclink-apply" }, ...extra });
  const footer = (name = "bulk-export") => cardOf(name).querySelector<HTMLElement>("[data-card-footer]")!;
  /** 卡片自己的「⋯」。 */
  const own = (name = "bulk-export") => within(cardOf(name)).queryByRole("button", { name: `${name} 的菜单` });
  /** 每一項的名称，不含後面寫的會交给誰或原因。 */
  const texts = (menu: Awaited<ReturnType<typeof openCardMenu>>) =>
    menu.getAllByRole("menuitem").map((one) => one.querySelector("span")!.textContent);
  const close = async () => {
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  };
  const AGENT_ITEMS = ["中断", "打开文件夹", "复制编号"];

  it.each<[string, Partial<Row>]>([
    ["工作中", { state: "working" }],
    ["在等用户", { state: "blocked", waiting: "question" }],
  ])("agent %s：最下面是它自己那一列；停下來之後出現下一步與卡片的「⋯」，項目一個都沒有少", async (_, extra) => {
    const { app, setRows } = await openBoard(board([started("bulk-export", 7, coded)]), [doing(extra)]);
    expect(footer().children).toHaveLength(1);
    expect(footer().textContent).not.toContain("停下来之后才有下一步");
    expect(own()).toBeNull();
    // 只剩這一列時，下面沒有分隔線。
    expect(footer().firstElementChild!.classList).not.toContain("border-b");
    const merged = await openCardMenu("bulk-export", "t17p");
    expect(texts(merged).slice(0, 3)).toEqual(AGENT_ITEMS);
    const mine = texts(merged).slice(3);
    expect(mine.slice(-2)).toEqual(["更多技能", "退回提案中"]);
    // 排在「复制编号」之後、換变更之前，前後各有一條線。
    const order = [...screen.getByRole("menu").children].map((one) => one.getAttribute("role"));
    expect(order.slice(2, 4)).toEqual(["menuitem", "separator"]);
    expect(order.slice(-2)).toEqual(["separator", "group"]);
    await app.expectAccessible({ menuOpen: true });
    await close();

    await setRows([doing({ state: "done" })]);
    expect(within(footer()).getByRole("button", { name: "质量关卡" })).toBeTruthy();
    expect(texts(await openCardMenu("bulk-export"))).toEqual(mine);
    await close();
    expect(texts(await openCardMenu("bulk-export", "t17p"))).toEqual(AGENT_ITEMS);
  });

  it("兩個 agent 都在忙：併進在等用户的那一個，都沒有在等時是最早開的", async () => {
    const both = (extra: Partial<Row> = {}) => [doing({ address: "t17p", created: 1 }), doing({ address: "t19a", created: 2, ...extra })];
    const { setRows } = await openBoard(board([started("bulk-export")]), both({ state: "blocked", waiting: "question" }));
    for (const [holder, other] of [["t19a", "t17p"], ["t17p", "t19a"]]) {
      expect(texts(await openCardMenu("bulk-export", holder))).toContain("更多技能");
      await close();
      expect(texts(await openCardMenu("bulk-export", other))).toEqual(AGENT_ITEMS);
      await close();
      await setRows(both());
    }
  });

  it.each(["done", "error", null] as const)("前面還有变更沒做完，下一步還不能做（%s）：也沒有那一列，原因寫在菜单裡", async (state) => {
    const waiting = started("bulk-export", 1, { wave: 2, blockedBy: ["add-export-queue"] });
    await openBoard(board([change("add-export-queue"), waiting]), [doing({ state })]);
    expect(footer().children).toHaveLength(1);
    const menu = await openCardMenu("bulk-export", "t17p");
    const apply = menu.getAllByRole("menuitem").find((one) => one.textContent!.startsWith("实现"))!;
    expect([apply.getAttribute("aria-disabled"), apply.textContent]).toEqual(["true", expect.stringContaining("add-export-queue")]);
  });

  it("agent 出錯，或看不出它在做什麼：仍有那一列，寫出原因", async () => {
    const { setRows } = await openBoard(board([started("bulk-export", 7, coded)]), [doing({ state: "error" })]);
    for (const [state, why] of [["error", /t17p 遇到错误/], [null, /t17p/]] as const) {
      await setRows([doing({ state })]);
      expect(footer().children).toHaveLength(2);
      expect(within(footer().lastElementChild as HTMLElement).getByText(why)).toBeTruthy();
      expect(own()).toBeTruthy();
    }
  });

  it("讨论的卡片相同；沒有 agent 的照舊有自己的「⋯」", async () => {
    const discussions = { active: [talk("export-format"), talk("invite-links")], archived: [] };
    const talking = (extra: Partial<Row> = {}) => row({ work: work({ discussion: "export-format", skill: "speclink-discuss" }), ...extra });
    const { app, setRows } = await openBoard(board([], { discussions }), [talking()]);
    expect(footer("export-format").children).toHaveLength(1);
    expect([own("export-format"), own("invite-links") !== null]).toEqual([null, true]);
    expect(texts(await openCardMenu("export-format", "t17p"))).toEqual([...AGENT_ITEMS, "更多技能"]);
    // 併進來的只有一項時，前後照樣各一條線，不會連著兩條。
    const lines = [...screen.getByRole("menu").children].map((one) => one.getAttribute("role") === "separator");
    expect(lines.some((line, at) => line && (lines[at + 1] ?? true))).toBe(false);
    await close();
    await setRows([talking({ state: "done" })]);
    expect(own("export-format")).toBeTruthy();
    await app.expectAccessible();
  });

  describe("那一列因為 agent 开始忙而消失時，鍵盤焦點移到 agent 的「⋯」", () => {
    const agentMenu = () => within(cardOf("bulk-export")).getByRole("button", { name: "t17p 的菜单" });
    const openIdle = async () => {
      const opened = await openBoard(board([started("bulk-export", 7, coded)]), [doing({ state: "done" })]);
      return { ...opened, work: () => opened.setRows([doing({ state: "working" })]) };
    };

    it("從卡片的「⋯」发送別的技能之後", async () => {
      const { work } = await openIdle();
      const menu = await openCardMenu("bulk-export");
      await userEvent.click(menu.getAllByRole("menuitem").find((one) => one.textContent!.startsWith("审查"))!);
      await waitFor(() => expect(document.activeElement).toBe(own()));
      await work();
      expect(own()).toBeNull();
      expect(document.activeElement).toBe(agentMenu());
    });

    it("菜单還開著：菜单關掉，沒有发送任何一項", async () => {
      const { app, work } = await openIdle();
      await openCardMenu("bulk-export");
      await work();
      expect(screen.queryByRole("menu")).toBeNull();
      await waitFor(() => expect(document.activeElement).toBe(agentMenu()));
      expect(app.calls("send_work")).toEqual([]);
      await userEvent.keyboard("{Enter}");
      expect(texts(within(await screen.findByRole("menu")))).toContain("更多技能");
    });

    it("技能跳窗開著：關掉之後才移過去", async () => {
      const { work } = await openIdle();
      await userEvent.click((await openCardMenu("bulk-export")).getByRole("menuitem", { name: "更多技能" }));
      const dialog = within(await screen.findByRole("alertdialog", { name: "技能" }));
      await work();
      expect(own()).toBeNull();
      await userEvent.click(dialog.getByRole("button", { name: "关闭" }));
      await waitFor(() => expect(document.activeElement).toBe(agentMenu()));
    });

    it("焦點在別的地方：不搶過來", async () => {
      const { work } = await openIdle();
      await userEvent.click(search());
      await work();
      expect(own()).toBeNull();
      expect(document.activeElement).toBe(search());
    });
  });

  it("從 agent 的「⋯」退回提案中", async () => {
    await openBoard(board([started("bulk-export")]), [doing()]);
    await userEvent.click((await openCardMenu("bulk-export", "t17p")).getByRole("menuitem", { name: "退回提案中" }));
    expect(await screen.findByRole("alertdialog", { name: "退回提案中？" })).toBeTruthy();
  });
});

describe("從卡片退回提案中", () => {
  it("誤按开工：確認後退回，卡片移到提案中；沒有 agent 的卡片也可以", async () => {
    const { app, backend } = await openBoard(board([started("bulk-export", 0)]), [], {
      revert_change: () => void (backend.board = board([change("bulk-export")])),
    });
    await userEvent.click((await openCardMenu("bulk-export")).getByRole("menuitem", { name: "退回提案中" }));
    const dialog = within(await screen.findByRole("alertdialog", { name: "退回提案中？" }));
    await app.expectAccessible();
    expect(app.calls("revert_change")).toEqual([]);
    await userEvent.click(dialog.getByRole("button", { name: "退回" }));
    expect(app.calls("revert_change")).toEqual([{ project: "/work/acme-web", change: "bulk-export" }]);
    await waitFor(() => expect(cardsIn("proposed")).toEqual(["bulk-export"]));
  });

  it("已經做了一部分：说明做了幾項，卡片留在进行中", async () => {
    const refused = JSON.stringify({ kind: "revertBlocked", checkedTasks: 3, touchedFiles: [] });
    await openBoard(board([started("bulk-export", 3)]), [row({ work: applying("bulk-export") })], {
      revert_change: () => Promise.reject(refused),
    });
    await userEvent.click((await openCardMenu("bulk-export", "t17p")).getByRole("menuitem", { name: "退回提案中" }));
    await userEvent.click(await screen.findByRole("button", { name: "退回" }));
    const dialog = within(await screen.findByRole("alertdialog", { name: "无法退回提案中" }));
    expect(dialog.getByText("已勾任务 3 个")).toBeTruthy();
    await userEvent.click(dialog.getByRole("button"));
    expect(cardsIn("in-progress")).toEqual(["bulk-export"]);
  });

  it("只有进行中的卡片可以退回", async () => {
    await openBoard(board([change("add-team-invites")]), [row({ work: applying("add-team-invites") })]);
    const menu = await openCardMenu("add-team-invites", "t17p");
    expect(menu.queryByRole("menuitem", { name: "退回提案中" })).toBeNull();
  });
});

it("看板不提供直接归档：已就绪的卡片沒有「归档」，拖曳時沒有归档的落點", async () => {
  const ready = change("cleanup-api-errors", { stage: "ready", completedTasks: 8, codeComplete: 8, codeRemaining: 0 });
  await openBoard(board([ready], { discussions: { active: [talk("export-format", { status: "concluded" })], archived: [] } }));
  pickUp(chg("cleanup-api-errors"));
  // 只有標題列開统筹者的那一顆。
  expect(main().getAllByRole("button", { name: /归档/ }).map((one) => one.textContent)).toEqual(["全部做到归档"]);
  expect(column("archived")).toBeNull();
});
