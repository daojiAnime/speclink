/** 內建 AI 工具的勾選清單：初始化確認、啟用確認、checkout 綁定與設定頁 AI 工具卡共用。
 * 名稱與引擎 `Tool::parse` 認得的內建名一致，標籤直接顯示原始工具名。 */
export const BUILTIN_TOOLS = ["claude", "codex", "copilot", "pi", "cursor", "agy", "omp"] as const;
export type BuiltinTool = (typeof BUILTIN_TOOLS)[number];

/** 内建工具的产品显示名（子代理模型页的工具栏）；产品名不翻译。 */
export const BUILTIN_TOOL_NAMES: Record<BuiltinTool, string> = {
  claude: "Claude Code",
  codex: "Codex",
  copilot: "Copilot",
  pi: "pi",
  cursor: "Cursor",
  agy: "Antigravity",
  omp: "oh-my-pi",
};
