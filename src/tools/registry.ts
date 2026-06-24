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

// Heterogeneous tools differ in their schema generic; erase it to `any` for the
// registry. Each tool keeps its strong typing at its definition site.
export const ALL_TOOLS: Tool<any>[] = [
  readFileTool,
  writeFileTool,
  editFileTool,
  listDirTool,
  globTool,
  grepTool,
  bashTool,
];

const TOOL_MAP = new Map<string, Tool<any>>(ALL_TOOLS.map((t) => [t.name, t]));

export function getTool(name: string): Tool<any> | undefined {
  return TOOL_MAP.get(name);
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
