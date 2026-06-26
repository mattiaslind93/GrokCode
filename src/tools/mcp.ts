import { z } from "zod";
import type { Tool } from "./types.js";
import { callMcpTool, listMcpTools } from "../mcp/manager.js";

const listSchema = z.object({});

export const mcpListToolsTool: Tool<typeof listSchema> = {
  name: "mcp_list_tools",
  description:
    "List tools exposed by configured MCP servers. Servers are configured in ~/.grokcode/mcp.json or .grokcode/mcp.json.",
  schema: listSchema,
  requiresApproval: false,
  async run(_args, ctx) {
    const output = await listMcpTools(ctx.cwd);
    return { output, summary: "Listed MCP tools" };
  },
};

const callSchema = z.object({
  server: z.string().describe("Configured MCP server name."),
  tool: z.string().describe("MCP tool name to call."),
  arguments: z.record(z.unknown()).optional().describe("JSON object arguments for the MCP tool."),
});

export const mcpCallTool: Tool<typeof callSchema> = {
  name: "mcp_call_tool",
  description:
    "Call a tool exposed by a configured MCP server. Use mcp_list_tools first to inspect available servers and tool names.",
  schema: callSchema,
  requiresApproval: true,
  async preview(args) {
    return { kind: "command", command: `mcp:${args.server}/${args.tool}` };
  },
  async run(args, ctx) {
    try {
      const output = await callMcpTool(ctx.cwd, args.server, args.tool, args.arguments ?? {});
      return {
        output,
        summary: `MCP ${args.server}/${args.tool}`,
      };
    } catch (err) {
      return {
        output: `Error calling MCP tool: ${(err as Error).message}`,
        summary: `MCP ${args.server}/${args.tool} failed`,
        isError: true,
      };
    }
  },
};
