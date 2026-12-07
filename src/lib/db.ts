import * as SQLite from 'expo-sqlite';

export type ProviderId = 'openai' | 'gemini' | 'claude' | 'ollama';

export const DEFAULT_OLLAMA_ENDPOINT = 'https://education-hastily-jolt.ngrok-free.dev';

export interface ModelOption {
  id: string;
  label: string;
}

export interface ProviderInfo {
  id: ProviderId;
  label: string;
  has_key: boolean;
  masked_key: string | null;
  updated_at: string | null;
  models: ModelOption[];
}

export interface AvailableModel {
  provider: ProviderId;
  provider_label: string;
  model: string;
  label: string;
}

export interface ExpenseItem {
  id: number;
  amount: number;
  description: string;
  category: string;
  date: string;
}

export type CloudProviderId = 'openai' | 'gemini' | 'claude';

export const PROVIDER_CATALOG: Record<
  CloudProviderId,
  { label: string; models: ModelOption[] }
> = {
  openai: {
    label: 'OpenAI',
    models: [
      { id: 'gpt-4o-mini', label: 'GPT-4o mini' },
      { id: 'gpt-4o', label: 'GPT-4o' },
      { id: 'gpt-4.1-mini', label: 'GPT-4.1 mini' },
      { id: 'gpt-4.1', label: 'GPT-4.1' },
    ],
  },
  gemini: {
    label: 'Google Gemini',
    models: [
      { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
      { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
      { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash' },
    ],
  },
  claude: {
    label: 'Anthropic Claude',
    models: [
      { id: 'claude-sonnet-4-20250514', label: 'Claude Sonnet 4' },
      { id: 'claude-3-5-haiku-latest', label: 'Claude 3.5 Haiku' },
      { id: 'claude-3-7-sonnet-latest', label: 'Claude 3.7 Sonnet' },
    ],
  },
};

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

async function initDb(): Promise<SQLite.SQLiteDatabase> {
  const db = await SQLite.openDatabaseAsync('expense_tracker.db');
  await db.execAsync(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      amount REAL NOT NULL,
      description TEXT,
      category TEXT DEFAULT 'General',
      date TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS api_keys (
      provider TEXT PRIMARY KEY,
      api_key TEXT NOT NULL,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
  return db;
}

export function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = initDb();
  }
  return dbPromise;
}

function maskKey(key: string): string {
  if (key.length <= 8) return '****';
  return `${key.slice(0, 4)}...${key.slice(-4)}`;
}

// ---------- Settings & API Keys ----------

export async function getSetting(key: string): Promise<string | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ value: string }>(
    'SELECT value FROM app_settings WHERE key = ?',
    [key]
  );
  return row?.value ?? null;
}

export async function setSetting(key: string, value: string): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT INTO app_settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [key, value]
  );
}

export async function getSavedApiKey(provider: ProviderId): Promise<string | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ api_key: string }>(
    'SELECT api_key FROM api_keys WHERE provider = ?',
    [provider]
  );
  return row?.api_key ?? null;
}

export function normalizeEndpoint(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  return withProtocol.replace(/\/+$/, '');
}

export async function getOllamaEndpoint(): Promise<string> {
  const saved = await getSetting('ollama_endpoint');
  if (saved === null) {
    // Seed with user's configured ngrok endpoint on first run
    await setSetting('ollama_endpoint', DEFAULT_OLLAMA_ENDPOINT);
    return DEFAULT_OLLAMA_ENDPOINT;
  }
  return normalizeEndpoint(saved);
}

export async function setOllamaEndpoint(rawEndpoint: string): Promise<string> {
  const normalized = normalizeEndpoint(rawEndpoint);
  await setSetting('ollama_endpoint', normalized);
  if (!normalized) {
    const currentProvider = await getSetting('selected_provider');
    if (currentProvider === 'ollama') {
      const db = await getDb();
      await db.runAsync(
        "DELETE FROM app_settings WHERE key IN ('selected_provider', 'selected_model')"
      );
    }
  }
  return normalized;
}

export interface OllamaModelInfo {
  name: string;
  size?: number;
  details?: {
    parameter_size?: string;
    quantization_level?: string;
  };
}

export async function fetchOllamaModels(endpoint: string): Promise<OllamaModelInfo[]> {
  const baseUrl = normalizeEndpoint(endpoint);
  if (!baseUrl) return [];

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 12000);

  try {
    const res = await fetch(`${baseUrl}/api/tags`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'ngrok-skip-browser-warning': 'true',
      },
      signal: controller.signal,
    });
    const text = await res.text();
    const contentType = res.headers.get('content-type') ?? '';
    if (!res.ok) {
      throw new Error(`Ollama returned HTTP ${res.status}`);
    }
    if (contentType.includes('text/html') || text.trimStart().startsWith('<')) {
      throw new Error('Received HTML instead of Ollama JSON. Check ngrok tunnel.');
    }
    const data = JSON.parse(text) as { models?: OllamaModelInfo[] };
    return Array.isArray(data.models) ? data.models : [];
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Timed out connecting to Ollama ngrok endpoint.');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function listProviders(): Promise<ProviderInfo[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{
    provider: string;
    api_key: string;
    updated_at: string;
  }>('SELECT provider, api_key, updated_at FROM api_keys');

  const savedMap = new Map(rows.map((r) => [r.provider, r]));

  return (Object.keys(PROVIDER_CATALOG) as CloudProviderId[]).map((providerId) => {
    const meta = PROVIDER_CATALOG[providerId];
    const saved = savedMap.get(providerId);
    return {
      id: providerId,
      label: meta.label,
      has_key: Boolean(saved),
      masked_key: saved ? maskKey(saved.api_key) : null,
      updated_at: saved?.updated_at ?? null,
      models: meta.models,
    };
  });
}

export async function saveProviderKey(provider: CloudProviderId, apiKey: string): Promise<void> {
  const cleaned = apiKey.trim();
  if (!cleaned) {
    throw new Error('API key cannot be empty.');
  }

  const db = await getDb();
  await db.runAsync(
    `INSERT INTO api_keys (provider, api_key, updated_at)
     VALUES (?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(provider) DO UPDATE SET
       api_key = excluded.api_key,
       updated_at = CURRENT_TIMESTAMP`,
    [provider, cleaned]
  );

  // Auto-select the provider's default model if none is selected yet
  const currentProvider = await getSetting('selected_provider');
  const currentModel = await getSetting('selected_model');
  if (!currentProvider || !currentModel) {
    await setSetting('selected_provider', provider);
    await setSetting('selected_model', PROVIDER_CATALOG[provider].models[0].id);
  }
}

export async function deleteProviderKey(provider: CloudProviderId): Promise<void> {
  const db = await getDb();
  await db.runAsync('DELETE FROM api_keys WHERE provider = ?', [provider]);

  const currentProvider = await getSetting('selected_provider');
  if (currentProvider === provider) {
    await db.runAsync(
      "DELETE FROM app_settings WHERE key IN ('selected_provider', 'selected_model')"
    );
  }
}

export async function listAvailableModels(): Promise<{
  models: AvailableModel[];
  selected_provider: ProviderId | null;
  selected_model: string | null;
  ollama_error: string | null;
}> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ provider: string }>('SELECT provider FROM api_keys');
  const configuredCloudProviders = rows.map((r) => r.provider as CloudProviderId);

  const models: AvailableModel[] = [];

  // 1. Fetch Ollama models from configured ngrok endpoint
  let ollamaError: string | null = null;
  const ollamaEndpoint = await getOllamaEndpoint();
  if (ollamaEndpoint) {
    try {
      const ollamaModels = await fetchOllamaModels(ollamaEndpoint);
      for (const m of ollamaModels) {
        models.push({
          provider: 'ollama',
          provider_label: 'Ollama (PC)',
          model: m.name,
          label: m.name,
        });
      }
    } catch (err) {
      ollamaError = err instanceof Error ? err.message : 'Failed to reach Ollama endpoint.';
    }
  }

  // 2. Add cloud provider models for any saved API keys
  for (const providerId of configuredCloudProviders) {
    const meta = PROVIDER_CATALOG[providerId];
    if (!meta) continue;
    for (const model of meta.models) {
      models.push({
        provider: providerId,
        provider_label: meta.label,
        model: model.id,
        label: model.label,
      });
    }
  }

  let selectedProvider = (await getSetting('selected_provider')) as ProviderId | null;
  let selectedModel = await getSetting('selected_model');

  const stillAvailable =
    selectedProvider &&
    selectedModel &&
    models.some((m) => m.provider === selectedProvider && m.model === selectedModel);

  if (!stillAvailable) {
    selectedProvider = models[0]?.provider ?? null;
    selectedModel = models[0]?.model ?? null;
  }

  return {
    models,
    selected_provider: selectedProvider,
    selected_model: selectedModel,
    ollama_error: ollamaError,
  };
}

export async function selectActiveModel(provider: ProviderId, model: string): Promise<void> {
  if (provider === 'ollama') {
    const endpoint = await getOllamaEndpoint();
    if (!endpoint) {
      throw new Error('Please configure your Ollama ngrok endpoint in Settings first.');
    }
  } else {
    const key = await getSavedApiKey(provider);
    if (!key) {
      throw new Error(`Please save an API key for ${PROVIDER_CATALOG[provider].label} first.`);
    }
  }
  await setSetting('selected_provider', provider);
  await setSetting('selected_model', model);
}

// ---------- Local SQLite Expense Functions (called by UI & Agent Tools) ----------

export async function addExpense(params: {
  amount: number;
  description: string;
  expense_date: string;
  category?: string;
}) {
  const db = await getDb();
  const category = params.category?.trim() || 'General';
  const result = await db.runAsync(
    'INSERT INTO expenses (amount, description, category, date) VALUES (?, ?, ?, ?)',
    [params.amount, params.description, category, params.expense_date]
  );
  return {
    status: 'success',
    id: result.lastInsertRowId,
    amount: params.amount,
    description: params.description,
    category,
    date: params.expense_date,
  };
}

export async function getExpenses(expenseDate: string): Promise<ExpenseItem[]> {
  const db = await getDb();
  return db.getAllAsync<ExpenseItem>(
    'SELECT id, amount, description, category, date FROM expenses WHERE date = ? ORDER BY id DESC',
    [expenseDate]
  );
}

export async function getExpensesByRange(
  startDate: string,
  endDate: string
): Promise<ExpenseItem[]> {
  const db = await getDb();
  return db.getAllAsync<ExpenseItem>(
    'SELECT id, amount, description, category, date FROM expenses WHERE date BETWEEN ? AND ? ORDER BY date DESC, id DESC',
    [startDate, endDate]
  );
}

export async function getTotalExpense(expenseDate: string): Promise<{ date: string; total: number }> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ total: number }>(
    'SELECT COALESCE(SUM(amount), 0) AS total FROM expenses WHERE date = ?',
    [expenseDate]
  );
  return { date: expenseDate, total: Number(row?.total ?? 0) };
}

export async function getTotalExpenseByRange(
  startDate: string,
  endDate: string
): Promise<{ start_date: string; end_date: string; total: number }> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ total: number }>(
    'SELECT COALESCE(SUM(amount), 0) AS total FROM expenses WHERE date BETWEEN ? AND ?',
    [startDate, endDate]
  );
  return {
    start_date: startDate,
    end_date: endDate,
    total: Number(row?.total ?? 0),
  };
}

export async function deleteExpense(expenseId: number): Promise<{ status: string; id: number }> {
  const db = await getDb();
  const res = await db.runAsync('DELETE FROM expenses WHERE id = ?', [expenseId]);
  return { status: res.changes > 0 ? 'deleted' : 'not_found', id: expenseId };
}
