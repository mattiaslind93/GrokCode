import React from "react";

interface Props {
  servers: string[];
  loading: boolean;
  onRefresh: () => void;
  onClose: () => void;
}

export function McpModal({ servers, loading, onRefresh, onClose }: Props) {
  return (
    <div className="overlay">
      <div className="settings-modal mcp-modal">
        <div className="settings-head">
          <div>
            <span className="badge">MCP</span>
            <h2>Servers</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close MCP panel">
            x
          </button>
        </div>

        <div className="mcp-server-list">
          {servers.length === 0 ? (
            <div className="mcp-empty">No MCP servers configured.</div>
          ) : (
            servers.map((server) => (
              <div key={server} className="mcp-server-row">
                <span className="memory-state-dot synced" />
                <span>{server}</span>
              </div>
            ))
          )}
        </div>

        <div className="mcp-note">
          Config files: <code>~/.grokcode/mcp.json</code> and project <code>.grokcode/mcp.json</code>.
        </div>

        <div className="settings-foot">
          <button type="button" className="btn deny" onClick={onClose}>
            Close
          </button>
          <button type="button" className="btn approve" onClick={onRefresh} disabled={loading}>
            {loading ? "Refreshing..." : "Refresh"}
          </button>
        </div>
      </div>
    </div>
  );
}
