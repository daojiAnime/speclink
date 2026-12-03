// 面板和技能跳窗共用的 Herdr 小工具。
import { exec, focused, hc, panes, run, setShared, shared, spaces } from "herdr";
import { tr } from "./i18n.js";
import {
  FINGERPRINT_SCRIPT,
  READ_STATIONS_SCRIPT,
  agyPluginFolders,
  hasSpeclinkSkills,
  inside,
  parseConfigTools,
  parseStations,
  pluginFolders,
  resolveGitRoot,
  skillEntries,
  skillFolders,
  stampedPaths,
  tabRunForSpace,
} from "./model.js";

const DEFAULT_AGENT_KEY = "speclink.defaultAgent";

// 读取持久化的默认 agent（优先会话内共享值，其次 localStorage）；null 表示自动模式。
export function loadPreferredAgent() {
  const fromShared = shared("speclink.agent");
  if (fromShared) return fromShared;
  try {
    const saved = localStorage.getItem(DEFAULT_AGENT_KEY) || null;
    if (saved) setShared("speclink.agent", saved);
    return saved;
  } catch {
    return null;
  }
}

// 保存默认 agent：写入 localStorage 并同步到 shared，传 null 则切回自动模式。
export function savePreferredAgent(key) {
  const next = key || null;
  try {
    if (next) localStorage.setItem(DEFAULT_AGENT_KEY, next);
    else localStorage.removeItem(DEFAULT_AGENT_KEY);
  } catch {
    // 某些检查环境无 localStorage 时忽略持久化。
  }
  setShared("speclink.agent", next);
}

// 读取项目 .speclink.yaml 中已配置的内置工具（转为 Herdr agent key 列表）。
export async function readProjectTools(root, on) {
  if (!root) return [];
  const r = await exec("sh", ["-c", "cat .speclink.yaml 2>/dev/null"], { cwd: root, on }).catch(() => null);
  return r?.code === 0 ? parseConfigTools(r.stdout) : [];
}

// 读取变更的单个产物正文（proposal / tasks / design），用于面板内建详情预览。
export async function readChangeArtifact(change, artifact, cwd, on) {
  const r = await exec("speclink", ["artifact", "cat", artifact, "--change", change, "--no-color"], { cwd, on }).catch((e) => ({
    code: 1,
    stdout: "",
    stderr: String(e.message ?? e),
  }));
  if (r.code !== 0) return { ok: false, error: firstLine(r.stderr) || tr("未找到 {0} 文档", artifact) };
  return { ok: true, text: r.stdout };
}

// 切换项目的 worktree 流程开关（写入 config.yaml 并由 CLI 自动同步 worktree 技能）。
export async function setWorktreePolicy(enabled, cwd, on) {
  const value = enabled ? "true" : "false";
  const r = await exec("speclink", ["workflow-config", "set", "worktree", value, "--no-color"], { cwd, on }).catch((e) => ({
    code: 1,
    stdout: "",
    stderr: String(e.message ?? e),
  }));
  if (r.code !== 0) {
    return {
      ok: false,
      error: firstLine(r.stderr) || tr("speclink {0} 退出码 {1}", `workflow-config set worktree ${value}`, r.code),
    };
  }
  return { ok: true };
}

export const firstLine = (text) => text.trim().split("\n")[0];

// 目前 space 所在的資料夾：焦點所在的終端機，否則該 space 第一個終端機。spaces() 的 folder
// 只是開新終端機的起點，不一定是它現在的位置。
export function location() {
  const space = spaces().find((s) => s.active);
  const f = focused();
  const ps = panes();
  const pane = f?.pane ? ps.find((p) => p.pane === f.pane) : null;
  const tabs = new Set(space?.tabs.map((t) => t.id));
  const first = ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd;
  return {
    cwd: pane?.cwd || f?.cwd || first || space?.folder || null,
    on: space?.machine ?? null,
    branch: pane?.branch ?? space?.branch ?? null,
  };
}

// 主文件夹：在 worktree 里也要回到主 checkout，变更清单才完整；兼容 git submodule（common dir 不以 /.git 结尾）。
export async function projectRoot(cwd, on) {
  const r = await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on });
  if (r.code !== 0) return cwd;
  const commonDir = r.stdout.trim();
  const direct = resolveGitRoot(commonDir);
  if (direct) return direct;
  const wt = await exec("git", ["config", "--file", `${commonDir}/config`, "--get", "core.worktree"], { cwd, on }).catch(() => null);
  const resolved = wt?.code === 0 ? resolveGitRoot(commonDir, wt.stdout.trim()) : null;
  if (resolved) return resolved;
  const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on }).catch(() => null);
  return top?.code === 0 ? top.stdout.trim() : cwd;
}

// 新分頁開在已經待在這個資料夾的 space，目前的 space 優先。
export function spaceFor(folder) {
  const all = spaces();
  const ps = panes();
  const holds = (s) => ps.some((p) => s.tabs.some((t) => t.id === p.tab) && inside(p.cwd, folder));
  return all.find((s) => s.active && holds(s)) ?? all.find(holds);
}

const trimTrailingSlash = (path) => (path ?? "").replace(/\/+$/, "") || (path ? "/" : "");

// 按 worktree 路径和所属机器匹配已存在的 Herdr space，优先当前活跃 space。
export function spaceForWorktree(folder, on = null) {
  const target = trimTrailingSlash(folder);
  if (!target) return null;
  const machine = on ?? null;
  const all = spaces();
  const ps = panes();
  const matches = (s) => {
    if ((s.machine ?? null) !== machine) return false;
    if (s.folder && inside(trimTrailingSlash(s.folder), target)) return true;
    return ps.some((p) => s.tabs.some((t) => t.id === p.tab) && inside(trimTrailingSlash(p.cwd), target));
  };
  return all.find((s) => s.active && matches(s)) ?? all.find(matches) ?? null;
}

// 切到已有 worktree space，或在侧边栏主仓库下新建嵌套 space（不传 name 让 Herdr 自动归组）。
export function openWorktreeSpace(folder, { on = null, focus = true } = {}) {
  const existing = spaceForWorktree(folder, on);
  if (existing) {
    if (focus) run("space.select", { id: existing.id });
    return existing;
  }
  run("space.new", { folder, machine: on ?? "", focus });
  return null;
}

// 跑 speclink 动词并读取其 JSON。失败时抛出 CLI 的第一行信息。
export async function speclinkJson(verb, cwd, on) {
  const r = await exec("speclink", [...verb, "--json"], { cwd, on });
  if (r.code !== 0) throw new Error(firstLine(r.stderr) || tr("speclink {0} 退出码 {1}", verb.join(" "), r.code));
  return JSON.parse(r.stdout);
}

// 進行中的變更還剩幾個程式任務，手動任務（[M]）不算。list 和 plan 沒有這個數字，要問 instructions。
// 有 worktree 的要到 worktree 裡問，主資料夾的副本不會更新。查不到的不放進結果。
export async function codeRemaining(list, plan, root, on) {
  const folders = new Map(list.changes.map((c) => [c.name, c.worktree?.path ?? root]));
  const names = plan.changes.filter((c) => c.stage === "in-progress").map((c) => c.name);
  const answers = await Promise.all(
    names.map((name) =>
      speclinkJson(["instructions", "apply", "--change", name], folders.get(name) ?? root, on).catch(() => null),
    ),
  );
  return Object.fromEntries(names.flatMap((name, i) => (answers[i]?.progress ? [[name, answers[i].progress.codeRemaining]] : [])));
}

async function fingerprints(paths, cwd, on) {
  const r = await exec("perl", ["-MDigest::SHA=sha256_hex", "-0777", "-e", FINGERPRINT_SCRIPT, "--", ...paths], { cwd, on }).catch(() => null);
  if (r?.code !== 0) return null;
  return Object.fromEntries(r.stdout.split("\n").filter(Boolean).map((line) => [line.slice(66), line.slice(0, 64)]));
}

// 品質關卡的章和工單。CLI 沒有給，只好讀檔；有 worktree 的要到 worktree 裡讀，主資料夾的副本不會更新。
// 提案中的變更還沒有章。讀不到時沒有章，封存時引擎還會再查一次。
export async function stationFacts(list, plan, root, on) {
  const folders = new Map(list.changes.map((c) => [c.name, c.worktree?.path ?? root]));
  const names = plan.changes.filter((c) => c.stage !== "proposed").map((c) => c.name);
  const facts = await Promise.all(
    names.map(async (name) => {
      const cwd = folders.get(name) ?? root;
      const r = await exec("sh", ["-c", READ_STATIONS_SCRIPT, "sh", name], { cwd, on }).catch(() => null);
      const stations = parseStations(r?.stdout ?? "");
      const paths = stampedPaths(stations);
      return [name, { ...stations, hashes: paths.length > 0 ? await fingerprints(paths, cwd, on) : null }];
    }),
  );
  return Object.fromEntries(facts);
}

// hc run 回來時分頁可能還沒出現，等它出現才能改名。focus 是 true 的分頁，出現後畫面切過去。
const nameTabs = (waiting, cx, tries = 20) =>
  new Promise((done) => {
    const left = waiting.filter(({ address, name, focus }) => {
      const pane = panes().find((p) => p.terminal === address);
      if (pane) {
        run("tab.rename", { id: pane.tab, name });
        if (focus) run("pane.focus", { terminal: address });
      }
      return !pane;
    });
    if (left.length === 0 || tries === 0) return done();
    cx.timer.after(150, (cx) => nameTabs(left, cx, tries - 1).then(done));
  });

// 依序開新分頁並取名。中途失敗就停下來，已經開好的分頁留著，回傳失敗的結果；全部成功時回傳 null。
export async function openTabs(plans, cx) {
  const opened = [];
  let failed = null;
  for (const plan of plans) {
    const r = await hc(plan.hc);
    if (r.code !== 0) {
      failed = r;
      break;
    }
    opened.push({ address: JSON.parse(r.stdout).address, name: plan.tabName, focus: plan.focus });
  }
  await nameTabs(opened, cx);
  return failed;
}

const FIND_CHANGE_DIR_SCRIPT = `custom=$(sed -n 's/^spec_dir:[[:space:]]*//p' .speclink.yaml 2>/dev/null | head -n 1 | sed "s/^[\\"']//;s/[\\"']$//")
for d in "$custom" speclink openspec; do
  [ -n "$d" ] || continue
  [ -d "$d/changes/$1" ] && { printf '%s' "$d/changes/$1"; exit 0; }
done`;

// 为变更准备独立的 git worktree：已存在则只补 submodule；否则隔离提交变更文档、校验无脏证据源码后创建并初始化 submodule。
export async function ensureSpeclinkWorktree({ root, change, path: wtPath, branch, on = null }) {
  const git = (cwd, args, timeout) =>
    exec("git", args, { cwd, on, ...(timeout ? { timeout } : {}) }).catch((e) => ({
      code: 1,
      stdout: "",
      stderr: String(e.message ?? e),
    }));

  // Step 1: 已存在该路径的 worktree 时跳过文档提交与创建，直接检查 submodule。
  const targetWt = trimTrailingSlash(wtPath);
  const listed = await git(root, ["worktree", "list", "--porcelain"]);
  const wtExists =
    listed.code === 0 &&
    listed.stdout
      .split(/\r?\n/)
      .some((line) => line.startsWith("worktree ") && trimTrailingSlash(line.slice("worktree ".length).trim()) === targetWt);

  if (!wtExists) {
    // Step 2 (P3): 只暂存并提交当前变更文档目录（--only 避免误带其他已暂存文件）。
    const dirRes = await exec("sh", ["-c", FIND_CHANGE_DIR_SCRIPT, "sh", change], { cwd: root, on }).catch(() => null);
    const changeDir = dirRes?.code === 0 ? dirRes.stdout.trim() : "";
    if (changeDir) {
      const status = await git(root, ["status", "--porcelain", "--", changeDir]);
      if (status.stdout.trim()) {
        if (status.stdout.split(/\r?\n/).some((line) => /^(UU|AA|DD|UD|DU|AU|UA)/.test(line))) {
          return { ok: false, error: tr("变更文档存在合并冲突，请先解决后再开 worktree") };
        }
        const added = await git(root, ["add", "--", changeDir]);
        if (added.code !== 0) {
          return { ok: false, error: firstLine(added.stderr || added.stdout) || tr("提交变更文档失败") };
        }
        const committed = await git(root, ["commit", "--only", "-m", `docs(speclink): add ${change} change artifacts`, "--", changeDir]);
        if (committed.code !== 0) {
          return { ok: false, error: firstLine(committed.stderr || committed.stdout) || tr("提交变更文档失败") };
        }
      }
    }

    // Step 3 (P3.5): 若变更已记录关联源码文件且主目录存在未提交改动，阻止开 worktree 以防遗漏。
    const evRes = await exec("speclink", ["evidence", "show", change, "--json"], { cwd: root, on }).catch(() => null);
    if (evRes?.code === 0) {
      let ev = null;
      try {
        ev = JSON.parse(evRes.stdout);
      } catch {
        ev = null;
      }
      if (Array.isArray(ev?.files) && ev.files.length > 0) {
        const dirty = await git(root, ["status", "--porcelain", "--", ...ev.files]);
        if (dirty.stdout.trim()) {
          return { ok: false, error: tr("主目录存在未提交的变更代码，请先提交后再开 worktree") };
        }
      }
    }

    // Step 4 (P4): 复用已有分支或新建分支创建 worktree。
    const branchRef = await git(root, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`]);
    const exists = branchRef.code === 0;
    const addedWt = await git(root, exists ? ["worktree", "add", wtPath, branch] : ["worktree", "add", "-b", branch, wtPath], 600_000);
    if (addedWt.code !== 0) {
      return { ok: false, error: firstLine(addedWt.stderr || addedWt.stdout) || tr("创建 worktree 失败") };
    }
  }

  // Step 5: 若 worktree 内有未初始化的 submodule，递归拉齐。
  const sub = await git(wtPath, ["submodule", "status"]);
  if (sub.code === 0 && sub.stdout.split(/\r?\n/).some((line) => line.startsWith("-"))) {
    const upd = await git(wtPath, ["submodule", "update", "--init", "--recursive"], 600_000);
    if (upd.code !== 0) {
      return { ok: false, error: firstLine(upd.stderr || upd.stdout) || tr("创建 worktree 失败") };
    }
  }

  return { ok: true, path: wtPath };
}

// 等待 space.new 创建的终端出现后，补贴 Speclink 标签。
const waitAndLabelNewSpaceTerminal = ({ beforeSpaces, beforeTerminals, folder, on, labels }, cx, tries = 30) =>
  new Promise((done) => {
    const target = trimTrailingSlash(folder);
    const machine = on ?? null;
    const allSpaces = spaces();
    const pane = panes().find((p) => {
      if (!p.terminal || beforeTerminals.has(p.terminal)) return false;
      const s = allSpaces.find((sp) => sp.tabs.some((t) => t.id === p.tab));
      if (!s || (s.machine ?? null) !== machine) return false;
      const inTarget = (Boolean(s.folder) && inside(trimTrailingSlash(s.folder), target)) || inside(trimTrailingSlash(p.cwd), target);
      return inTarget || (!beforeSpaces.has(s.id) && !s.folder);
    });
    if (pane) {
      if (labels.length > 0) hc(["label", pane.terminal, ...labels]).catch(() => null).then(done);
      else done();
      return;
    }
    if (tries === 0) return done();
    cx.timer.after(150, (nextCx) => waitAndLabelNewSpaceTerminal({ beforeSpaces, beforeTerminals, folder, on, labels }, nextCx, tries - 1).then(done));
  });

// 顺序处理启动计划：普通计划走 hc run；worktree 计划先按需建好 worktree，再复用已有 space 或新建嵌套侧边栏 space。
export async function openWorktreeTabs(plans, cx, { on = null, agents = [] } = {}) {
  const opened = [];
  let failed = null;
  for (const plan of plans) {
    if (!plan.worktree) {
      const r = await hc(plan.hc);
      if (r.code !== 0) {
        failed = r;
        break;
      }
      opened.push({ address: JSON.parse(r.stdout).address, name: plan.tabName, focus: Boolean(plan.focus) });
      continue;
    }

    const targetOn = plan.on ?? on ?? null;
    if (plan.needsWorktreePrep) {
      const prep = await ensureSpeclinkWorktree({ ...plan.worktree, on: targetOn });
      if (!prep.ok) {
        failed = { code: 1, stderr: prep.error };
        break;
      }
    }

    const existingSpace = spaceForWorktree(plan.worktree.path, targetOn);
    if (existingSpace) {
      const hcArgs = tabRunForSpace(plan, { space: existingSpace.id, on: targetOn, agents });
      const r = await hc(hcArgs);
      if (r.code !== 0) {
        failed = r;
        break;
      }
      if (plan.focus) run("space.select", { id: existingSpace.id });
      opened.push({ address: JSON.parse(r.stdout).address, name: plan.tabName, focus: Boolean(plan.focus) });
    } else {
      const beforeSpaces = new Set(spaces().map((s) => s.id));
      const beforeTerminals = new Set(panes().map((p) => p.terminal).filter(Boolean));
      const cleanLabels = (plan.labels ?? []).filter((l) => !l.endsWith("="));
      run("space.new", {
        folder: plan.worktree.path,
        machine: targetOn ?? "",
        tab: plan.tabName,
        argv: plan.argv,
        task: plan.text,
        focus: plan.focus ?? true,
      });
      await waitAndLabelNewSpaceTerminal(
        { beforeSpaces, beforeTerminals, folder: plan.worktree.path, on: targetOn, labels: cleanLabels },
        cx,
      );
    }
  }
  if (opened.length > 0) await nameTabs(opened, cx);
  return failed;
}

// Herdr 沒有「只貼上不按 Enter」的指令，所以暫時當一個看不見的檢視者：hc attach 要真的終端機才肯跑，
// script 給它一個。送出括號貼上（程式會當成貼上，不是打字），再按 ctrl+\ 離開。
// 大小用終端機現在的大小，它才不會跳動。ctrl+\ 要和貼上分開送，同一次讀到時 hc 不會當成離開；
// alarm 確保失敗時不會一直掛著。script 的用法是 macOS 的，其他系統會失敗並回報。
const PASTE = `{ sleep 0.2; printf '\\033[200~%s\\033[201~' "$4"; sleep 0.15; printf '\\034'; } | perl -e 'alarm 3; exec @ARGV' script -q /dev/null sh -c 'stty rows "$2" cols "$3"; exec hc attach "$1"' sh "$1" "$2" "$3" >/dev/null 2>&1`;

// 照 placePlan 或 attachPlan 的結果貼進輸入框，再把焦點切過去。失敗時回傳結果，sendError 讀得懂。
export async function placeInInput(plan) {
  const { address } = plan.agent;
  const got = await hc(["get", address, "--json"]);
  if (got.code !== 0) return got;
  const { rows, cols } = JSON.parse(got.stdout);
  const r = await exec("sh", ["-c", PASTE, "sh", address, String(rows), String(cols), plan.text]);
  if (r.code !== 0) return { ...r, stderr: tr("无法粘贴到 {0}（退出码 {1}）", address, r.code) };
  // 附加名称不算开始做，所以只有技能指令带标签。
  if (plan.labels) await hc(["label", address, ...plan.labels]);
  run("pane.focus", { terminal: address });
  return null;
}

export function sendError(result) {
  try {
    return JSON.parse(result.stderr).error.message;
  } catch {
    return firstLine(result.stderr) || tr("hc 退出码 {0}", result.code);
  }
}

// 讀資料夾裡每個技能 SKILL.md 開頭的欄位。多行的值接在同一欄後面。位元組原樣輸出，JSON 還是 UTF-8。
// 參數一個資料夾一個：來源、名稱前綴、資料夾，用 tab 隔開。
const READ_SKILLS = String.raw`
my @out;
for my $spec (@ARGV) {
  my ($source, $prefix, $dir) = split /\t/, $spec, 3;
  (my $abs = $dir) =~ s{^~(?=/)}{$ENV{HOME}};
  for my $file (sort glob(qq{"$abs"/*/SKILL.md})) {
    open(my $fh, "<", $file) or next;
    my $first = <$fh>;
    next unless defined $first && $first =~ /^---\s*$/;
    my (%f, $key);
    while (my $line = <$fh>) {
      last if $line =~ /^---\s*$/;
      if ($line =~ /^([A-Za-z-]+):\s*(.*?)\s*$/) { $key = $1; $f{$key} = $2; }
      elsif (defined $key && $line =~ /^\s+(\S.*?)\s*$/) { $f{$key} .= " $1"; }
    }
    my ($base) = $file =~ m{([^/]+)/SKILL\.md$};
    push @out, { source => $source, name => $prefix . ($f{name} // $base), description => $f{description} // "", invocable => $f{"user-invocable"} // "", path => "$dir/$base" };
  }
}
print JSON::PP->new->encode(\@out);
`;

async function readJson(path, options) {
  const r = await exec("sh", ["-c", `cat "${path}"`], options).catch(() => null);
  try {
    return JSON.parse(r?.stdout ?? "");
  } catch {
    return null;
  }
}

// 這個 agent 的技能：我的技能頁的清單，和這個專案有沒有它用的 Speclink 技能。
export async function readSkills(key, root, on) {
  const options = { cwd: root, on };
  const folders = skillFolders(key);
  if (key === "claude") {
    const paths = ["$HOME/.claude/settings.json", ".claude/settings.json", ".claude/settings.local.json"];
    const [installed, ...settings] = await Promise.all(["$HOME/.claude/plugins/installed_plugins.json", ...paths].map((path) => readJson(path, options)));
    folders.push(...pluginFolders(installed, settings, root));
  } else if (key === "antigravity") {
    const [pluginOut, wsOut] = await Promise.all([
      exec("agy", ["plugin", "list", "--json"], options).catch(() => null),
      exec("sh", ["-c", 'for d in .agents/plugins/*; do [ -d "$d/skills" ] && basename "$d"; done'], options).catch(() => null),
    ]);
    let installed = null;
    try {
      if (pluginOut?.code === 0) installed = JSON.parse(pluginOut.stdout);
    } catch {
      installed = null;
    }
    const workspacePlugins =
      wsOut?.code === 0
        ? wsOut.stdout
            .split("\n")
            .map((s) => s.trim())
            .filter(Boolean)
            .map((name) => ({ name, enabled: true, workspace: true, path: `.agents/plugins/${name}` }))
        : [];
    folders.push(...agyPluginFolders(installed, workspacePlugins));
  }
  const specs = folders.map(({ source, prefix, dir }) => `${source}\t${prefix}\t${dir}`);
  const r = await exec("perl", ["-MJSON::PP", "-e", READ_SKILLS, "--", ...specs], options);
  if (r.code !== 0) throw new Error(firstLine(r.stderr) || tr("perl 退出码 {0}", r.code));
  const found = JSON.parse(r.stdout);
  return { skills: skillEntries(found), hasSpeclink: hasSpeclinkSkills(found) };
}
