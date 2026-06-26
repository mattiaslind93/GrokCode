import { zodToJsonSchema } from "zod-to-json-schema";
import type { ChatCompletionTool } from "openai/resources/chat/completions";
import type { FunctionTool } from "openai/resources/responses/responses";
import type { Tool } from "./types.js";
import { readFileTool } from "./readFile.js";
import { writeFileTool } from "./writeFile.js";
import { editFileTool } from "./editFile.js";
import { listDirTool } from "./listDir.js";
import { globTool } from "./glob.js";
import { grepTool } from "./grep.js";
import { bashTool } from "./bash.js";
import { updatePlanTool } from "./updatePlan.js";
import { webFetchTool } from "./webFetch.js";
import {
  readBackgroundBashTool,
  startBackgroundBashTool,
  stopBackgroundBashTool,
} from "./backgroundBash.js";
import { taskTool } from "./task.js";
import { mcpCallTool, mcpListToolsTool } from "./mcp.js";
import { useSkillTool } from "./useSkill.js";
import type { Mode } from "../agent/modes.js";

// Heterogeneous tools differ in their schema generic; erase it to `any` for the
// registry. Each tool keeps its strong typing at its definition site.
export const ALL_TOOLS: Tool<any>[] = [
  readFileTool,
  writeFileTool,
  editFileTool,
  listDirTool,
  globTool,
  grepTool,
  webFetchTool,
  bashTool,
  startBackgroundBashTool,
  readBackgroundBashTool,
  stopBackgroundBashTool,
  taskTool,
  mcpListToolsTool,
  mcpCallTool,
  useSkillTool,
  updatePlanTool,
];

const TOOL_MAP = new Map<string, Tool<any>>(ALL_TOOLS.map((t) => [t.name, t]));

// Plan mode is read-only: research + checklist, never modify the project.
const PLAN_TOOL_NAMES = new Set([
  "read_file",
  "list_dir",
  "glob",
  "grep",
  "web_fetch",
  "read_background_bash",
  "mcp_list_tools",
  "use_skill",
  "update_plan",
]);

export function getTool(name: string): Tool<any> | undefined {
  return TOOL_MAP.get(name);
}

/** Tools available for a given mode (chat gets none). */
export function toolsForMode(mode: Mode): Tool<any>[] {
  if (mode === "chat") return [];
  if (mode === "plan") return ALL_TOOLS.filter((t) => PLAN_TOOL_NAMES.has(t.name));
  return ALL_TOOLS;
}

/** Build the OpenAI/xAI `tools` array for a mode (undefined when no tools). */
export function toolSchemasFor(mode: Mode): ChatCompletionTool[] | undefined {
  const tools = toolsForMode(mode);
  if (!tools.length) return undefined;
  return tools.map((tool) => {
    const json = zodToJsonSchema(tool.schema, { target: "openAi" }) as Record<string, unknown>;
    delete json.$schema;
    return {
      type: "function",
      function: { name: tool.name, description: tool.description, parameters: json },
    };
  });
}

/** Build the Responses API function-tool array for a mode (undefined when none). */
export function responseToolSchemasFor(mode: Mode): FunctionTool[] | undefined {
  const tools = toolsForMode(mode);
  if (!tools.length) return undefined;
  return tools.map((tool) => {
    const json = zodToJsonSchema(tool.schema, { target: "openAi" }) as Record<string, unknown>;
    delete json.$schema;
    return {
      type: "function",
      name: tool.name,
      description: tool.description,
      parameters: json,
      strict: false,
    };
  });
}

/** Build the OpenAI/xAI `tools` array from the registry. */
export function toolSchemas(): ChatCompletionTool[] {
  return ALL_TOOLS.map((tool) => {
    const json = zodToJsonSchema(tool.schema, { target: "openAi" }) as Record<
      string,
      unknown
    >;
    // zod-to-json-schema wraps in $schema/definitions noise we don't need.
    delete json.$schema;
    return {
      type: "function",
      function: {
        name: tool.name,
        description: tool.description,
        parameters: json,
      },
    };
  });
}

/** Build the xAI/OpenAI Responses API function-tool shape. */
export function responseToolSchemas(): FunctionTool[] {
  return ALL_TOOLS.map((tool) => {
    const json = zodToJsonSchema(tool.schema, { target: "openAi" }) as Record<
      string,
      unknown
    >;
    delete json.$schema;
    return {
      type: "function",
      name: tool.name,
      description: tool.description,
      parameters: json,
      strict: false,
    };
  });
}
