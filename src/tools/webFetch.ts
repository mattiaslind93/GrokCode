import { z } from "zod";
import type { Tool } from "./types.js";
import { truncate } from "./util.js";

const MAX_FETCH_BYTES = 1_500_000;
const MAX_OUTPUT_CHARS = 30_000;
const FETCH_TIMEOUT_MS = 15_000;

const schema = z.object({
  url: z.string().describe("HTTP or HTTPS URL to fetch."),
});

function cleanUrl(raw: string): URL {
  const url = new URL(raw.trim());
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("only http and https URLs can be fetched");
  }
  return url;
}

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'");
}

function htmlToText(html: string): string {
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim();
  const description = html
    .match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["'][^>]*>/i)?.[1]
    ?.trim();
  const body = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|section|article|main|header|footer|li|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  const parts = [title ? `Title: ${title}` : "", description ? `Description: ${description}` : "", body]
    .filter(Boolean)
    .join("\n\n");
  return decodeEntities(parts).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

async function readCappedBody(response: Response): Promise<string> {
  const contentLength = Number(response.headers.get("content-length") ?? 0);
  if (contentLength > MAX_FETCH_BYTES) {
    throw new Error(`response is too large (${contentLength} bytes)`);
  }

  if (!response.body) return await response.text();

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if (!value) continue;
    size += value.byteLength;
    if (size > MAX_FETCH_BYTES) {
      await reader.cancel();
      throw new Error(`response exceeded ${MAX_FETCH_BYTES} bytes`);
    }
    chunks.push(value);
  }

  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(body);
}

export const webFetchTool: Tool<typeof schema> = {
  name: "web_fetch",
  description:
    "Fetch a specific HTTP(S) URL and return readable text. Use this when the user provides a URL or when web_search finds a page that needs inspection.",
  schema,
  requiresApproval: false,
  async run(args, ctx) {
    let url: URL;
    try {
      url = cleanUrl(args.url);
    } catch (err) {
      return { output: `Error: ${(err as Error).message}`, isError: true };
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const abort = () => controller.abort();
    ctx.signal?.addEventListener("abort", abort, { once: true });

    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: {
          accept: "text/html, text/plain, application/json;q=0.9, */*;q=0.2",
          "user-agent": "GrokCode/0.2",
        },
      });
      if (!response.ok) {
        return {
          output: `Error fetching ${url.href}: HTTP ${response.status} ${response.statusText}`,
          isError: true,
        };
      }

      const contentType = response.headers.get("content-type") ?? "";
      const raw = await readCappedBody(response);
      const text = /html/i.test(contentType) || /<html[\s>]/i.test(raw)
        ? htmlToText(raw)
        : raw.trim();
      return {
        output: truncate(`URL: ${url.href}\nContent-Type: ${contentType || "unknown"}\n\n${text}`, MAX_OUTPUT_CHARS),
        summary: `Fetched ${url.hostname}`,
      };
    } catch (err) {
      const message = (err as Error).name === "AbortError" ? "request timed out" : (err as Error).message;
      return { output: `Error fetching ${url.href}: ${message}`, isError: true };
    } finally {
      clearTimeout(timeout);
      ctx.signal?.removeEventListener("abort", abort);
    }
  },
};
