import { Alert, Button, Input, Modal, Select, Spinner } from '@kojidev-io/nirma-ui';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, type AiModel, type AiProviderName, type AiSettings, type AiTarget } from '../../shared/api';
import { errorMessage } from '../../shared/hooks';

import { PRESETS, presetOf } from './presets';

const FORM_ID = 'ai-settings-form';

/** Provider, API key and model of the signed-in user. */
export function AiSettingsDialog({ onClose, onSaved }: { onClose: () => void; onSaved?: (settings: AiSettings | null) => void }) {
  const [saved, setSaved] = useState<AiSettings | null | undefined>(undefined);
  const [provider, setProvider] = useState<AiProviderName>('anthropic');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState('');
  const [preset, setPreset] = useState('claude');
  const [models, setModels] = useState<AiModel[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState<'models' | 'save' | 'remove' | null>(null);

  const [removing, setRemoving] = useState(false);
  // Counts changes of where the models come from, so a late list for an earlier choice is dropped.
  const source = useRef(0);

  useEffect(() => {
    api.getAiSettings().then(
      (s) => {
        setSaved(s);
        if (!s) return;
        setProvider(s.provider);
        setBaseUrl(s.baseUrl);
        setModel(s.model);
        setPreset(presetOf(s.provider, s.baseUrl));
        // The saved service can be listed straight away; if it cannot, the model ID stays typeable.
        const asked = source.current;
        api.listAiModels({ provider: s.provider, baseUrl: s.baseUrl }).then(
          (list) => asked === source.current && list.some((m) => m.id === s.model) && setModels(list),
          () => undefined,
        );
      },
      (err) => {
        setSaved(null);
        setError(errorMessage(err));
      },
    );
  }, []);

  // The saved key is only reused for the provider and address it was saved with.
  const keepsKey = !!saved?.hasKey && saved.provider === provider && (provider === 'anthropic' || saved.baseUrl === baseUrl.trim().replace(/\/+$/, ''));
  const hasTarget = provider === 'anthropic' ? keepsKey || apiKey.trim() !== '' : baseUrl.trim() !== '';

  const target = (): AiTarget => ({ provider, baseUrl: provider === 'openai' ? baseUrl.trim() : '', apiKey: apiKey.trim() || undefined });

  function changePreset(id: string) {
    const next = PRESETS.find((p) => p.id === id)!;
    setPreset(next.id);
    setProvider(next.provider);
    setBaseUrl(next.baseUrl);
    // A key typed for one service must not be sent to another.
    setApiKey('');
    source.current++;
    setModels([]);
    setRemoving(false);
    setModel(saved?.provider === next.provider && saved.baseUrl === next.baseUrl ? saved.model : '');
    setError(null);
  }

  async function run(kind: 'models' | 'save' | 'remove', work: () => Promise<void>) {
    setBusy(kind);
    setError(null);
    setDone(false);
    try {
      await work();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  const loadModels = () =>
    run('models', async () => {
      const list = await api.listAiModels(target());
      setModels(list);
      if (!list.some((m) => m.id === model)) setModel('');
      if (list.length === 0) setError('The provider returned no models. Type the model ID instead.');
    });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || !hasTarget || !model.trim()) return;
    void run('save', async () => {
      const next = await api.saveAiSettings({ ...target(), model: model.trim() });
      // Stays open and says so: a dialog that just closes looks the same as one that lost the input.
      setSaved(next);
      setApiKey('');
      setDone(true);
      onSaved?.(next);
    });
  }

  const remove = () =>
    run('remove', async () => {
      await api.deleteAiSettings();
      onSaved?.(null);
      onClose();
    });

  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      title="AI settings"
      description="Used to write, explain and fix SQL. Each user has their own."
      footer={
        <div className="dialog-actions">
          {saved && (
            <Button variant="ghost" onClick={() => (removing ? void remove() : setRemoving(true))} isLoading={busy === 'remove'} disabled={busy !== null}>
              {removing ? 'Click again to remove' : 'Remove'}
            </Button>
          )}
          <span className="grow" />
          <Button variant="ghost" onClick={onClose}>
            {done ? 'Close' : 'Cancel'}
          </Button>
          <Button type="submit" form={FORM_ID} isLoading={busy === 'save'} disabled={busy !== null || !hasTarget || !model.trim()}>
            Save
          </Button>
        </div>
      }
    >
      {saved === undefined ? (
        <div className="center-inline" role="status" aria-label="Loading settings">
          <Spinner />
        </div>
      ) : (
        <form id={FORM_ID} className="form-grid" onSubmit={submit}>
          <Select
            label="Provider"
            name="ai-provider"
            value={preset}
            onValueChange={changePreset}
            options={PRESETS.map((p) => ({ value: p.id, label: p.label }))}
          />
          <p className="muted ai-note">{PRESETS.find((p) => p.id === preset)?.hint}</p>
          {provider === 'openai' && (
            <Input
              label="Base URL"
              name="ai-base-url"
              value={baseUrl}
              onValueChange={(v) => {
                setBaseUrl(v);
                source.current++;
                setModels([]);
              }}
              placeholder="https://api.openai.com/v1"
              helperText="Filled in for the service you pick. Change it if yours differs."
              maxLength={500}
              required
            />
          )}
          <Input
            label={provider === 'openai' ? 'API key (leave empty for a local server)' : 'API key'}
            name="ai-api-key"
            type="password"
            autoComplete="off"
            value={apiKey}
            onValueChange={(v) => {
              setApiKey(v);
              source.current++;
              setModels([]);
            }}
            placeholder={keepsKey ? `Saved${saved?.keyHint ? ` (ends in ${saved.keyHint})` : ''}. Type to replace it.` : ''}
            helperText="Stored in your system's credential store and never shown again."
            maxLength={500}
          />
          <div className="ai-model-row">
            {models.length > 0 ? (
              <Select
                label="Model"
                name="ai-model"
                placeholder="Choose a model"
                value={model}
                onValueChange={setModel}
                options={models.map((m) => ({ value: m.id, label: m.name }))}
              />
            ) : (
              <Input label="Model" name="ai-model" value={model} onValueChange={setModel} maxLength={200} placeholder="Load the list, or type a model ID" />
            )}
            <Button type="button" variant="outline" onClick={() => void loadModels()} isLoading={busy === 'models'} disabled={busy !== null || !hasTarget}>
              Load models
            </Button>
          </div>
          <Alert variant="info">
            Sent to the provider: table and column names with their types, your question, the SQL you ask about, and database error messages with quoted values removed. Rows are never sent.
          </Alert>
          {done && saved && (
            <Alert variant="success" role="status">
              Saved. {saved.model} is ready to use.
            </Alert>
          )}
          {error && (
            <Alert variant="danger" role="alert">
              {error}
            </Alert>
          )}
        </form>
      )}
    </Modal>
  );
}
