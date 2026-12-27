// 「我的技能」：用户自己裝的技能。分組與過濾的規則見 panelRules.test.ts，掃資料夾見 apps/herd/core/src/skills/tests.rs。
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AgentId } from "../herdState";
import { fakeTerminals, listed, pasted } from "./fakeTerminals";
import { onMac } from "./onMac";
import { agentList, openApp, row, scan, speclinkStatus, work } from "./openApp";
import { change, flow, openBoard, ROOT } from "./openBoard";
import {
  clickSkills,
  CTRL_ENTER,
  give,
  isClosed,
  note,
  OPEN,
  openAtAgent,
  openByKeys,
  option,
  picker,
  recipient,
  submit,
  why,
  type Commands,
} from "./pickerParts";

afterEach(() => vi.unstubAllGlobals());

const RELEASE = { name: "release-notes", description: "写发布说明", source: "personal", path: "~/.claude/skills/release-notes" } as const;
const MINE = [
  RELEASE,
  { name: "pdf", description: "读写 PDF 文档", source: "project" as const },
  { name: "tools:shot", description: "截取画面", source: "plugin" as const, path: "~/.claude/plugins/cache/tools/skills/shot" },
];

const options = () => picker().queryAllByRole("option").map((one) => one.textContent);
const search = () => picker().getByRole<HTMLInputElement>("textbox", { name: "找名称或说明" });
const chosen = () => picker().queryByRole("option", { selected: true })?.textContent ?? null;

/** 打开 acme-web 的「我的技能」；`found` 是每種 agent 掃到的。 */
async function openMine(rows: Parameters<typeof openBoard>[1] = [], commands: Commands = {}) {
  const read_skills = ({ agent }: Record<string, unknown>) => scan(agent as AgentId, agent === "claude" ? MINE : []);
  const opened = await openBoard(flow([change("bulk-export")]), rows, { start_agent: () => "t18k", read_skills, ...commands });
  await clickSkills();
  await userEvent.click(await picker().findByRole("tab", { name: /^我的技能/ }));
  return opened;
}

describe("我的技能", () => {
  it("依用途分組，寫出來源與说明；沒有 Speclink 的與不能手动執行的", async () => {
    const hidden = { name: "internal", description: "只给 agent 用", invocable: false };
    const { app } = await openMine([], { read_skills: () => scan("claude", [...MINE, hidden]) });
    await waitFor(() => expect(options()).toHaveLength(3));
    const groups = picker().getAllByRole("group").filter((one) => one.querySelector("[role=option]"));
    expect(groups.length).toBeGreaterThan(1);
    expect(option("release-notes").textContent).toContain("个人");
    expect(picker().getByRole("option", { name: "release-notes", description: "个人，写发布说明" })).toBeTruthy();
    await userEvent.click(option("release-notes"));
    expect(picker().getByText("写发布说明")).toBeTruthy();
    expect(option("pdf").textContent).toContain("项目");
    expect(option("tools:shot").textContent).toContain("插件");
    await app.expectAccessible();
  });

  it("掃完之後，分頁上寫出有幾個", async () => {
    let answer = (_: ReturnType<typeof scan>) => {};
    const read_skills = () => new Promise<ReturnType<typeof scan>>((done) => (answer = done));
    await openMine([], { read_skills });
    const tab = () => picker().getByRole("tab", { name: /^我的技能/ }).textContent;
    expect(tab()).toBe("我的技能");
    await act(async () => answer(scan("claude", MINE)));
    expect(tab()).toBe("我的技能3");
    // 和项目主區的頁籤同一種數量。
    expect(picker().getByRole("tab", { name: /^我的技能/ }).querySelector("[data-tab-count]")!.textContent).toBe("3");
  });

  it("打开新的 Claude Code 並补充说明：沒有貼变更的標籤，主區換過去", async () => {
    const { app, setRows, terminals } = await openMine();
    await waitFor(() => option("release-notes"));
    expect(submit(OPEN).disabled).toBe(true);
    expect(picker().getByText("先选一个技能")).toBeTruthy();
    await userEvent.click(option("release-notes"));
    await userEvent.type(note(), "只寫這週的");
    expect(within(picker().getByRole("list", { name: "会发出的文字" })).getByText("/release-notes 只寫這週的")).toBeTruthy();
    await userEvent.click(submit(OPEN));
    await isClosed();
    const [{ start }] = app.calls("start_agent") as [{ start: Record<string, unknown> }];
    expect(start).toMatchObject({ project: ROOT, agent: "claude", prompt: "/release-notes 只寫這週的" });
    expect(start.work).toBeUndefined();
    await setRows([row({ address: "t18k" })]);
    await terminals.ready("t18k");
  });

  it("放進主區的 agent 的输入框：不发送，也不改它的標籤", async () => {
    const { app, input } = await openAtAgent({ work: work({ change: "bulk-export" }) }, undefined, { read_skills: () => scan("claude", MINE) });
    await userEvent.click(await picker().findByRole("tab", { name: /^我的技能/ }));
    await waitFor(() => option("release-notes"));
    // 兩顆按鈕的原因相同時只寫一次。
    expect([why(give()!), why(submit(OPEN))]).toEqual(["先选一个技能", "先选一个技能"]);
    expect(picker().getByText("先选一个技能")).toBeTruthy();
    await userEvent.click(option("release-notes"));
    await userEvent.type(note(), "只寫這週的");
    await userEvent.click(give()!);
    await isClosed();
    await waitFor(() => expect(input()).toBe(pasted("/release-notes 只寫這週的")));
    expect([app.calls("send_work"), app.calls("start_agent")]).toEqual([[], []]);
  });

  it("用名称與说明搜索；上下鍵移動，在搜索框也能用按鍵开工", async () => {
    const { app } = await openMine();
    await waitFor(() => expect(options()).toHaveLength(3));
    expect(chosen()).toBeNull();
    await userEvent.type(search(), "发布");
    expect(options()).toHaveLength(1);
    // 找到的第一個就是選中的，直接按鍵就會執行它。
    expect(chosen()).toContain("release-notes");
    await userEvent.clear(search());
    await userEvent.type(search(), "PDF");
    expect(options()).toHaveLength(1);
    await userEvent.clear(search());
    await userEvent.type(search(), "沒有這種");
    expect(options()).toEqual([]);
    expect(picker().getByText("没有符合的技能")).toBeTruthy();
    await userEvent.clear(search());
    await userEvent.type(search(), `release{ArrowDown}${CTRL_ENTER}`);
    await isClosed();
    expect(app.calls("start_agent")).toEqual([{ start: expect.objectContaining({ prompt: "/release-notes" }) }]);
  });

  it("主區是 agent：在搜索框按 Enter，把找到的那一個放進它的輸入區", async () => {
    const { app, input } = await openAtAgent({}, undefined, { read_skills: () => scan("claude", MINE) });
    await userEvent.click(await picker().findByRole("tab", { name: /^我的技能/ }));
    await waitFor(() => option("release-notes"));
    await userEvent.type(search(), "发布{Enter}");
    await isClosed();
    await waitFor(() => expect(input()).toBe(pasted("/release-notes")));
    expect(app.calls("start_agent")).toEqual([]);
  });

  it("搜索濾掉了選好的：按鍵不會发送看不見的那一個", async () => {
    const { app } = await openMine();
    await waitFor(() => option("release-notes"));
    await userEvent.click(option("release-notes"));
    await userEvent.type(search(), `沒有這種${CTRL_ENTER}`);
    expect(submit(OPEN).disabled).toBe(true);
    expect(app.calls("start_agent")).toEqual([]);
    await userEvent.clear(search());
    await userEvent.click(option("release-notes"));
    // 還看得到的不換掉。
    await userEvent.type(search(), "e");
    expect(chosen()).toContain("release-notes");
    await userEvent.type(search(), `{Backspace}pdf${CTRL_ENTER}`);
    await isClosed();
    expect(app.calls("start_agent")).toEqual([{ start: expect.objectContaining({ prompt: "/pdf" }) }]);
  });

  it("換一種 agent：清單換成它的；沒有任何其他技能時寫出找過哪些地方", async () => {
    const { app } = await openMine();
    await waitFor(() => option("release-notes"));
    await userEvent.click(option("release-notes"));
    await userEvent.click(recipient(/Codex/));
    expect(await picker().findByText("没有其他技能")).toBeTruthy();
    expect(picker().getByText(/Codex 会读的地方都找过了：\.agents\/skills、~\/\.agents\/skills/)).toBeTruthy();
    // 選過的技能 Codex 沒有，不能照樣发送。
    expect(submit(OPEN).disabled).toBe(true);
    await app.expectAccessible();
  });

  it("有技能檔讀不懂：其他的照常列出，寫出有幾個沒列", async () => {
    await openMine([], { read_skills: () => scan("claude", MINE, { failed: 1 }) });
    await waitFor(() => expect(options()).toHaveLength(3));
    expect(picker().getByText(/有 1 个技能文件读不懂/)).toBeTruthy();
  });

  it("整個讀不到：说明原因，不說成沒有技能", async () => {
    await openMine([], { read_skills: () => Promise.reject("error.notOffered") });
    const alert = await picker().findByRole("alert");
    expect(alert.textContent).toContain("读不到 Claude Code 的技能");
    expect(alert.textContent).toContain("只能用");
    expect(picker().queryByText("没有其他技能")).toBeNull();
  });

  it("沒有 Speclink 的项目：只有「我的技能」，一樣能发送", async () => {
    onMac();
    const app = openApp(listed([]), {
      ...fakeTerminals().commands,
      project_speclink: () => speclinkStatus({ state: "none", tools: [] }),
      read_skills: ({ agent }) => scan(agent as AgentId, MINE),
      start_agent: () => "t18k",
    });
    await screen.findByRole("main");
    await openByKeys();
    await waitFor(() => option("release-notes"));
    expect(picker().getAllByRole("tab").map((one) => one.textContent)).toEqual([expect.stringMatching(/^我的技能/)]);
    expect(document.activeElement).toBe(search());
    await app.expectAccessible();
    // 換一種 agent 時，焦點留在剛選的那一種。
    await userEvent.click(recipient(/Codex/));
    await waitFor(() => option("release-notes"));
    expect(document.activeElement).toBe(recipient(/Codex/));
    await userEvent.click(option("release-notes"));
    await userEvent.click(submit(OPEN));
    await isClosed();
    expect(app.calls("start_agent")).toHaveLength(1);
  });

  it("一種 agent 都没有安装：说明原因，不會一直停在讀取", async () => {
    const gone = { installed: false };
    await openMine([], { list_agents: () => agentList({ claude: gone, codex: gone, pi: gone, antigravity: gone, omp: gone }) });
    await waitFor(() => option("release-notes"));
    await userEvent.click(option("release-notes"));
    expect(submit(OPEN).disabled).toBe(true);
    expect(picker().getByText("找不到带有 speclink 技能的 agent")).toBeTruthy();
  });
});
