import { z } from "npm:zod@4.6.7";
import { dirname, isAbsolute, join } from "node:path";

const input = z.object({ target: z.string().min(1) });
const schema = z.object({
  git: z.enum(["missing", "clean", "dirty", "unsupported"]),
  beads: z.enum(["missing", "local-store", "restore-required"]),
  swamp: z.boolean(),
  agents: z.boolean(),
  claude: z.enum(["missing", "include", "review"]),
  missingIgnoreRules: z.array(z.string()),
  actions: z.array(z.string()),
  conflicts: z.array(z.string()),
});

function stat(path: string) {
  try {
    return Deno.lstatSync(path);
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
}

export function inspect(target: string): z.infer<typeof schema> {
  if (!isAbsolute(target) || !Deno.statSync(target).isDirectory) {
    throw Error("Select an absolute project directory");
  }
  if (
    Object.keys(Deno.env.toObject()).some((k) =>
      /^(GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR)|BEADS_(DIR|DB))$/i.test(k)
    )
  ) throw Error("Unset repository overrides");
  const root = Deno.realPathSync(target);
  const entry = (name: string) => stat(join(root, name));
  const actions: string[] = [], conflicts: string[] = [];
  if (dirname(root) === root) {
    conflicts.push("Select a project, not a filesystem root");
  }
  for (
    let parent = dirname(root);
    parent !== dirname(parent);
    parent = dirname(parent)
  ) {
    if (
      stat(join(parent, ".git")) ||
      stat(join(parent, ".beads", "metadata.json"))
    ) {
      conflicts.push("Nested project; select the intended root");
      break;
    }
  }
  function read(name: string) {
    const info = entry(name);
    if (!info) return;
    if (!info.isFile) {
      conflicts.push("Review non-regular " + name);
      return;
    }
    return Deno.readTextFileSync(join(root, name));
  }
  function gitRead(...args: string[]) {
    const out = new Deno.Command("git", {
      cwd: root,
      args: ["--no-optional-locks", "-c", "core.fsmonitor=false", ...args],
      stdin: "null",
      stderr: "piped",
      stdout: "piped",
      env: { GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0" },
    }).outputSync();
    if (!out.success) throw Error("Cannot inspect Git " + args[0]);
    return new TextDecoder().decode(out.stdout).trim();
  }
  let git: z.infer<typeof schema>["git"] = "missing";
  if (entry(".git")?.isDirectory) {
    git = gitRead("status", "--porcelain") ? "dirty" : "clean";
  } else if (entry(".git")) {
    git = "unsupported";
    conflicts.push("Review linked worktree or unusual Git layout");
  } else actions.push("Initialize Git");
  const agents = read("AGENTS.md") !== undefined;
  const text = read("CLAUDE.md");
  const claude = text === undefined
    ? "missing"
    : text.trim() === "@AGENTS.md"
    ? "include"
    : "review";
  if (!agents) actions.push("Create AGENTS.md");
  if (claude === "missing") actions.push("Create CLAUDE.md include");
  if (claude === "review") {
    conflicts.push("Review CLAUDE.md before normalization");
  }
  const swamp = read(".swamp.yaml") !== undefined;
  if (!swamp) actions.push("Initialize Swamp with codex enrollment");
  const dir = entry(".beads");
  const beads = !dir && !entry(".dolt")
    ? "missing"
    : dir?.isDirectory && entry(".beads/metadata.json")?.isFile &&
        (entry(".beads/embeddeddolt")?.isDirectory ||
          entry(".beads/dolt")?.isDirectory)
    ? "local-store"
    : "restore-required";
  if (beads === "missing") {
    actions.push(
      "Review AGENTS.md and .gitignore: bd init may commit them; require --allow-commit",
    );
    if (git === "dirty" && gitRead("diff", "--cached", "--name-only")) {
      conflicts.push("Review staged changes first");
    }
  } else if (beads === "restore-required") {
    conflicts.push("Check database and remote history before running bd");
  }
  if (dir?.isDirectory) {
    const config = read(".beads/config.yaml") ?? "";
    const block = config.match(/^sync:[ \t]*\r?\n((?:[ \t]+.*(?:\r?\n|$))*)/m)
      ?.[1];
    const remote = block?.match(/^[ \t]+remote:[ \t]*"?([^"\s]+)"?/m)?.[1];
    if (remote) {
      const origin = (git === "clean" || git === "dirty") &&
          gitRead("remote").split(/\r?\n/).includes("origin")
        ? gitRead("remote", "get-url", "origin")
        : "";
      if (
        !origin ||
        remote.replace(/\.git$/, "") !== "git+" + origin.replace(/\.git$/, "")
      ) conflicts.push("Beads sync.remote differs from origin");
    }
  }
  const lines = (read(".gitignore") ?? "").split(/\r?\n/);
  const missingIgnoreRules = [
    ".swamp/",
    ".swamp-sources.yaml",
    ".dolt/",
    "*.db",
    ".beads-credential-key",
    "*.gate.lock*",
    ".claude/settings.local.json",
  ].filter((rule) => !lines.includes(rule));
  return {
    git,
    beads,
    swamp,
    agents,
    claude,
    missingIgnoreRules,
    actions,
    conflicts,
  };
}
type Context = {
  writeResource: (
    spec: string,
    name: string,
    data: Record<string, unknown>,
  ) => Promise<{ name: string }>;
};
export const behavior = {
  type: "@local/bootstrap-inspection",
  version: "2026.12.16.1",
  globalArguments: z.object({}),
  resources: {
    plan: {
      description: "Local setup preflight without paths or remote URLs",
      schema,
      lifetime: "infinite",
      garbageCollection: 10,
    },
  },
  methods: {
    inspect: {
      description:
        "Inspect an existing trusted directory without initializing tools",
      arguments: input,
      execute: async ({ target }: z.infer<typeof input>, ctx: Context) => ({
        dataHandles: [
          await ctx.writeResource("plan", "inspection", inspect(target)),
        ],
      }),
    },
  },
};
