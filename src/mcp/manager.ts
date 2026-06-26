import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { scrubSecrets } from "../security/secrets.js";
import { truncate } from "../tools/util.js";

interface McpServerConfig {
  command: string;
  args?: string[];
  cwd?: string;
  env?: Record<string, string>;
}

interface McpConfig {
  servers?: Record<string, McpServerConfig>;
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

interface McpTool {
  name: string;
  description?: string;
  inputSchema?: unknown;
}

const connections = new Map<string, McpConnection>();

function configFiles(cwd: string): string[] {
  return [join(homedir(), ".grokcode", "mcp.json"), join(cwd, ".grokcode", "mcp.json")];
}

function loadConfig(cwd: string): Record<string, McpServerConfig> {
  const servers: Record<string, McpServerConfig> = {};
  for (const file of configFiles(cwd)) {
    if (!existsSync(file)) continue;
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8")) as McpConfig;
      Object.assign(servers, parsed.servers ?? {});
    } catch {
      /* ignore malformed config files */
    }
  }
  return servers;
}

class McpConnection {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private nextId = 1;
  private pending = new Map<number, PendingRequest>();
  private buffer = "";
  private stderr = "";
  private initialized = false;

  constructor(
    private name: string,
    private config: McpServerConfig,
    private projectCwd: string,
  ) {}

  private start(): void {
    if (this.proc) return;
    this.proc = spawn(this.config.command, this.config.args ?? [], {
      cwd: this.config.cwd ?? this.projectCwd,
      env: { ...process.env, ...(this.config.env ?? {}) },
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.proc.stdout.on("data", (chunk) => this.handleStdout(chunk.toString()));
    this.proc.stderr.on("data", (chunk) => {
      this.stderr = truncate(`${this.stderr}${chunk.toString()}`, 20_000);
    });
    this.proc.on("exit", () => {
      this.proc = null;
      this.initialized = false;
      for (const pending of this.pending.values()) {
        clearTimeout(pending.timer);
        pending.reject(new Error(`MCP server exited: ${this.name}`));
      }
      this.pending.clear();
    });
  }

  private handleStdout(chunk: string): void {
    this.buffer += chunk;
    for (;;) {
      const newline = this.buffer.indexOf("\n");
      if (newline === -1) return;
      const line = this.buffer.slice(0, newline).trim();
      this.buffer = this.buffer.slice(newline + 1);
      if (!line) continue;
      let message: any;
      try {
        message = JSON.parse(line);
      } catch {
        continue;
      }
      if (typeof message.id !== "number") continue;
      const pending = this.pending.get(message.id);
      if (!pending) continue;
      clearTimeout(pending.timer);
      this.pending.delete(message.id);
      if (message.error) {
        pending.reject(new Error(message.error.message ?? JSON.stringify(message.error)));
      } else {
        pending.resolve(message.result);
      }
    }
  }

  private request(method: string, params: unknown = {}, timeoutMs = 20_000): Promise<unknown> {
    this.start();
    const proc = this.proc;
    if (!proc) throw new Error(`MCP server did not start: ${this.name}`);
    const id = this.nextId++;
    const payload = JSON.stringify({ jsonrpc: "2.0", id, method, params });
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP request timed out: ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      proc.stdin.write(`${payload}\n`);
    });
  }

  private notify(method: string, params: unknown = {}): void {
    this.start();
    this.proc?.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
  }

  async ensureInitialized(): Promise<void> {
    if (this.initialized) return;
    await this.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "GrokCode", version: "0.2.0" },
    });
    this.notify("notifications/initialized");
    this.initialized = true;
  }

  async listTools(): Promise<McpTool[]> {
    await this.ensureInitialized();
    const result = (await this.request("tools/list")) as { tools?: McpTool[] };
    return Array.isArray(result.tools) ? result.tools : [];
  }

  async callTool(name: string, args: unknown): Promise<unknown> {
    await this.ensureInitialized();
    return this.request("tools/call", { name, arguments: args ?? {} }, 60_000);
  }

  errorTail(): string {
    return scrubSecrets(this.stderr.trim());
  }
}

async function connectionFor(cwd: string, serverName: string): Promise<McpConnection> {
  const config = loadConfig(cwd)[serverName];
  if (!config?.command) throw new Error(`No MCP server configured: ${serverName}`);
  const key = `${cwd}:${serverName}`;
  let connection = connections.get(key);
  if (!connection) {
    connection = new McpConnection(serverName, config, cwd);
    connections.set(key, connection);
  }
  return connection;
}

export function listMcpServers(cwd: string): string[] {
  return Object.keys(loadConfig(cwd)).sort();
}

export async function listMcpTools(cwd: string): Promise<string> {
  const servers = listMcpServers(cwd);
  if (!servers.length) return "No MCP servers configured.";

  const lines: string[] = [];
  for (const server of servers) {
    try {
      const connection = await connectionFor(cwd, server);
      const tools = await connection.listTools();
      lines.push(
        `Server: ${server}`,
        ...(tools.length
          ? tools.map((tool) => `- ${tool.name}: ${tool.description ?? "No description"}`)
          : ["- No tools"]),
      );
    } catch (err) {
      lines.push(`Server: ${server}`, `- Error: ${(err as Error).message}`);
    }
  }
  return truncate(lines.join("\n"));
}

export async function callMcpTool(
  cwd: string,
  serverName: string,
  toolName: string,
  args: unknown,
): Promise<string> {
  const connection = await connectionFor(cwd, serverName);
  const result = await connection.callTool(toolName, args);
  const json = JSON.stringify(result, null, 2);
  const stderr = connection.errorTail();
  return truncate(stderr ? `${json}\n\n[stderr]\n${stderr}` : json);
}
