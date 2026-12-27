// 左欄的第二行寫什麼：做到哪裡，或 null（照舊寫文字）。怎麼畫見 projectColumn.test.tsx。
import { describe, expect, it } from "vitest";

import type { Row, Work } from "../herdState";
import { rowProgress } from "../rowProgress";
import { change, ready, started, talk } from "./openBoard";
import { board, row, work } from "./openApp";

const web = board([change("add-export-queue"), started("bulk-export", 4, { totalTasks: 15 }), change("add-team-invites", ready)], {
  discussions: { active: [talk("background-exports", { rounds: 2 })], archived: [talk("rewrite-install-guide")] },
});
const doing = (labels: Partial<Work>, extra: Partial<Row> = {}) => rowProgress(row({ work: work(labels), ...extra }), web);

describe("第二行用圖示與進度寫出做到哪裡", () => {
  it.each([
    ["add-export-queue", "proposed"],
    ["bulk-export", "in-progress"],
    ["add-team-invites", "ready"],
  ])("標記了变更 %s：它的阶段是 %s", (name, stage) => {
    const shown = doing({ change: name, skill: "speclink-apply" });
    expect(shown).toEqual({ kind: "change", change: web.changes.find((one) => one.name === name), stage });
  });

  it("正在写提案：不論变更的文件寫到哪裡，都是提案中", () => {
    expect(doing({ change: "bulk-export", skill: "speclink-propose" })).toMatchObject({ kind: "change", stage: "proposed" });
    expect(doing({ discussion: "background-exports", skill: "speclink-propose" })).toEqual({ kind: "proposing" });
    // 轉成提案的讨论可能已經归档。
    expect(doing({ discussion: "rewrite-install-guide", skill: "speclink-propose" })).toEqual({ kind: "proposing" });
  });

  it.each<[string, Row["state"], unknown]>([
    ["還在寫", "working", { kind: "proposing" }],
    ["在等用户", "blocked", { kind: "proposing" }],
    ["出錯", "error", { kind: "proposing" }],
    ["空闲", "idle", { kind: "discussion", rounds: 2 }],
    ["做完", "done", { kind: "discussion", rounds: 2 }],
  ])("只標記了讨论的写提案，%s", (_, state, shown) => {
    expect(doing({ discussion: "background-exports", skill: "speclink-propose" }, { state })).toEqual(shown);
  });

  it("標記了讨论：有幾個回合", () => {
    expect(doing({ discussion: "background-exports", skill: "speclink-discuss" })).toEqual({ kind: "discussion", rounds: 2 });
  });

  it("同時有变更與讨论：以变更為準，变更找不到時也不換成讨论", () => {
    const both = { discussion: "background-exports", skill: "speclink-apply" };
    expect(doing({ ...both, change: "bulk-export" })).toMatchObject({ kind: "change", stage: "in-progress" });
    expect(doing({ ...both, change: "already-archived" })).toBeNull();
  });
});

describe("沒有進度可寫時照舊寫文字", () => {
  const marked = { change: "bulk-export", skill: "speclink-apply" };
  it.each<[string, Partial<Work>]>([
    ["沒有標記变更也沒有標記讨论", {}],
    ["只是 speclink 命令碰過的变更", { focus: "bulk-export" }],
    ["变更已經归档", { change: "already-archived", skill: "speclink-archive" }],
    ["讨论已經归档", { discussion: "rewrite-install-guide", skill: "speclink-discuss" }],
    ["在代測手动任务", { ...marked, check: "test:tsk_1" }],
  ])("%s", (_, labels) => {
    expect(doing(labels)).toBeNull();
  });

  it("還沒讀到看板", () => {
    expect(rowProgress(row({ work: work(marked) }), undefined)).toBeNull();
    // 正在写提案不必看看板，但沒有看板的项目（例如规范在伺服器上）都寫文字。
    expect(rowProgress(row({ work: work({ discussion: "background-exports", skill: "speclink-propose" }) }), undefined)).toBeNull();
  });

  it("通用终端：標籤是 speclink 命令自動貼的，不代表在做事", () => {
    expect(doing(marked, { agent: "terminal", state: null })).toBeNull();
  });

  it("修手动验收的问题仍算在做那個变更", () => {
    expect(doing({ ...marked, check: "fix:tsk_1" })).toMatchObject({ kind: "change" });
  });
});
