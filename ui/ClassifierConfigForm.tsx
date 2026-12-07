/**
 * @file ui/ClassifierConfigForm.tsx
 * @stamp 2026-11-13
 * @architectural-role Pure Presentation — the email classifier's prompt and model form
 * @description
 * Draws the classifier card: the decision-model select, the editable prompt, and the save/reset
 * actions. It receives the already-loaded config and the form draft with its setters; it saves
 * nothing itself and owns no state. The JSX is the view's original classifier section moved here
 * unchanged, props being the values and setters the view used inline.
 *
 * @api-declaration
 * ClassifierConfigForm — props are the loaded config, the prompt/model draft, and the save action.
 * @contract
 *   assertions:
 *     purity:          pure (props in, JSX out)
 *     state_ownership: []
 *     external_io:     []
 */

import type { EmailClassifierConfig } from './api-types';

interface ClassifierConfigFormProps {
  config: EmailClassifierConfig | null;
  modelId: string;
  setModelId: (value: string) => void;
  prompt: string;
  setPrompt: (value: string) => void;
  saveSettings: (overrides?: { resetPrompt?: boolean; resetModel?: boolean }) => void;
  saving: boolean;
}

export default function ClassifierConfigForm({
  config,
  modelId,
  setModelId,
  prompt,
  setPrompt,
  saveSettings,
  saving,
}: ClassifierConfigFormProps) {
  return (
    <section className="email-card">
      <div className="email-card-head">
        <div>
          <h2>Classifier</h2>
          <p className="email-hint">
            This prompt and model are yours. The four buckets and their criteria are fixed so stored
            results stay consistent.
          </p>
        </div>
        <label className="email-model">
          Decision model
          <select value={modelId} onChange={(event) => setModelId(event.target.value)} disabled={!config?.models.length}>
            {!config?.models.length && <option value="">No model configured</option>}
            {config?.models.map((model) => (
              <option key={model.id} value={model.id}>
                {model.name} — {model.model}
              </option>
            ))}
          </select>
        </label>
      </div>

      <label className="email-prompt-label">
        Prompt
        <textarea
          className="email-prompt"
          rows={11}
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          spellCheck={false}
        />
      </label>

      <div className="email-actions">
        <button className="email-btn primary" onClick={() => saveSettings()} disabled={saving || !prompt.trim()}>
          {saving ? 'Saving…' : 'Save settings'}
        </button>
        <button
          className="email-btn"
          onClick={() => saveSettings({ resetPrompt: true })}
          disabled={saving || !config?.promptIsCustom}
        >
          Use default prompt
        </button>
        <button
          className="email-btn"
          onClick={() => saveSettings({ resetModel: true })}
          disabled={saving || !config?.modelIsCustom}
        >
          Use default model
        </button>
        <span className="email-hint">
          {config?.promptIsCustom
            ? 'Saving your own prompt. “Use default prompt” returns to the deployment default.'
            : 'Using the deployment default prompt. Editing and saving creates your own copy.'}
        </span>
      </div>
    </section>
  );
}
