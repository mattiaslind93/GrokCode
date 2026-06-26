import React, { useEffect, useState } from "react";
import type { OutputStyle, PermissionMode, ReasoningEffort, SettingsInfo, SettingsUpdate } from "./types.js";

interface Props {
  settings: SettingsInfo | null;
  saving: boolean;
  error: string;
  onClose: () => void;
  onSave: (settings: SettingsUpdate) => Promise<void>;
}

const reasoningOptions: ReasoningEffort[] = ["none", "low", "medium", "high", "xhigh"];

export function SettingsModal({ settings, saving, error, onClose, onSave }: Props) {
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [buildModel, setBuildModel] = useState("");
  const [chatModel, setChatModel] = useState("");
  const [buildReasoning, setBuildReasoning] = useState<ReasoningEffort>("low");
  const [chatReasoning, setChatReasoning] = useState<ReasoningEffort>("low");
  const [creditBudgetUsd, setCreditBudgetUsd] = useState("25");
  const [permissionMode, setPermissionMode] = useState<PermissionMode>("default");
  const [outputStyle, setOutputStyle] = useState<OutputStyle>("default");

  useEffect(() => {
    if (!settings) return;
    setApiKey("");
    setBaseUrl(settings.baseUrl);
    setBuildModel(settings.buildModel);
    setChatModel(settings.chatModel);
    setBuildReasoning(settings.buildReasoning);
    setChatReasoning(settings.chatReasoning);
    setCreditBudgetUsd(String(settings.creditBudgetUsd));
    setPermissionMode(settings.permissionMode);
    setOutputStyle(settings.outputStyle);
  }, [settings]);

  if (!settings) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const patch: SettingsUpdate = {
      baseUrl: baseUrl.trim(),
      buildModel: buildModel.trim(),
      chatModel: chatModel.trim(),
      buildReasoning,
      chatReasoning,
      creditBudgetUsd: Number(creditBudgetUsd),
      permissionMode,
      outputStyle,
    };
    if (apiKey.trim()) patch.apiKey = apiKey.trim();
    await onSave(patch);
  };

  return (
    <div className="overlay">
      <form className="settings-modal" onSubmit={submit}>
        <div className="settings-head">
          <div>
            <span className="badge">SETTINGS</span>
            <h2>Preferences</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close settings">
            ×
          </button>
        </div>

        <div className="settings-grid">
          <label className="settings-field wide">
            <span>API key</span>
            <input
              type="password"
              value={apiKey}
              placeholder={
                settings.apiKeyConfigured
                  ? `Configured (${settings.apiKeyPreview}) - leave blank to keep`
                  : "Paste an xAI API key"
              }
              onChange={(e) => setApiKey(e.target.value)}
            />
          </label>

          <label className="settings-field wide">
            <span>Base URL</span>
            <input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
          </label>

          <label className="settings-field">
            <span>Build model</span>
            <input value={buildModel} onChange={(e) => setBuildModel(e.target.value)} />
          </label>

          <label className="settings-field">
            <span>Chat model</span>
            <input value={chatModel} onChange={(e) => setChatModel(e.target.value)} />
          </label>

          <label className="settings-field">
            <span>Build reasoning</span>
            <select value={buildReasoning} onChange={(e) => setBuildReasoning(e.target.value as ReasoningEffort)}>
              {reasoningOptions.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>

          <label className="settings-field">
            <span>Chat reasoning</span>
            <select value={chatReasoning} onChange={(e) => setChatReasoning(e.target.value as ReasoningEffort)}>
              {reasoningOptions.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>

          <label className="settings-field">
            <span>Credit budget USD</span>
            <input
              type="number"
              min="0"
              step="0.01"
              value={creditBudgetUsd}
              onChange={(e) => setCreditBudgetUsd(e.target.value)}
            />
          </label>

          <label className="settings-field">
            <span>Permission mode</span>
            <select value={permissionMode} onChange={(e) => setPermissionMode(e.target.value as PermissionMode)}>
              <option value="default">Ask every time</option>
              <option value="acceptEdits">Accept edits</option>
              <option value="bypass">Full auto</option>
            </select>
          </label>

          <label className="settings-field">
            <span>Output style</span>
            <select value={outputStyle} onChange={(e) => setOutputStyle(e.target.value as OutputStyle)}>
              <option value="default">Default</option>
              <option value="concise">Concise</option>
              <option value="explanatory">Explain</option>
              <option value="review">Review</option>
            </select>
          </label>
        </div>

        {error && <div className="settings-error">{error}</div>}

        <div className="settings-foot">
          <button type="button" className="btn deny" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" className="btn approve" disabled={saving}>
            {saving ? "Saving..." : "Save"}
          </button>
        </div>
      </form>
    </div>
  );
}
