import {
  addExpense,
  deleteExpense,
  getExpenses,
  getExpensesByRange,
  getOllamaEndpoint,
  getSavedApiKey,
  getTotalExpense,
  getTotalExpenseByRange,
  ProviderId,
} from './db';

export interface AgentHistoryItem {
  role: 'user' | 'assistant';
  text: string;
}

interface ToolDefinition {
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, { type: string; description: string }>;
    required: string[];
  };
}

const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: 'add_expense',
    description: 'Add a new expense to the local SQLite database.',
    parameters: {
      type: 'object',
      properties: {
        amount: { type: 'number', description: 'Expense amount (e.g. 12.50).' },
        description: { type: 'string', description: 'Short description of the expense.' },
        expense_date: { type: 'string', description: 'Date in YYYY-MM-DD format.' },
        category: {
          type: 'string',
          description: 'Category such as Food, Transport, Groceries, Shopping, Utilities, Entertainment, General.',
        },
      },
      required: ['amount', 'description', 'expense_date'],
    },
  },
  {
    name: 'get_expenses',
    description: 'Get all expenses for a specific date (YYYY-MM-DD).',
    parameters: {
      type: 'object',
      properties: {
        expense_date: { type: 'string', description: 'Date in YYYY-MM-DD format.' },
      },
      required: ['expense_date'],
    },
  },
  {
    name: 'get_expenses_by_range',
    description: 'Get all expenses between start_date and end_date inclusive (YYYY-MM-DD).',
    parameters: {
      type: 'object',
      properties: {
        start_date: { type: 'string', description: 'Start date in YYYY-MM-DD format.' },
        end_date: { type: 'string', description: 'End date in YYYY-MM-DD format.' },
      },
      required: ['start_date', 'end_date'],
    },
  },
  {
    name: 'get_total_expense',
    description: 'Get total amount spent on a particular date (YYYY-MM-DD).',
    parameters: {
      type: 'object',
      properties: {
        expense_date: { type: 'string', description: 'Date in YYYY-MM-DD format.' },
      },
      required: ['expense_date'],
    },
  },
  {
    name: 'get_total_expense_by_range',
    description: 'Get total amount spent between start_date and end_date inclusive (YYYY-MM-DD).',
    parameters: {
      type: 'object',
      properties: {
        start_date: { type: 'string', description: 'Start date in YYYY-MM-DD format.' },
        end_date: { type: 'string', description: 'End date in YYYY-MM-DD format.' },
      },
      required: ['start_date', 'end_date'],
    },
  },
  {
    name: 'delete_expense',
    description: 'Delete an expense by its numeric ID.',
    parameters: {
      type: 'object',
      properties: {
        expense_id: { type: 'number', description: 'Numeric ID of the expense to delete.' },
      },
      required: ['expense_id'],
    },
  },
];

async function executeLocalTool(
  name: string,
  args: Record<string, unknown>
): Promise<unknown> {
  switch (name) {
    case 'add_expense':
      return addExpense({
        amount: Number(args.amount),
        description: String(args.description ?? ''),
        expense_date: String(args.expense_date ?? getTodayIso()),
        category: args.category ? String(args.category) : 'General',
      });
    case 'get_expenses':
      return getExpenses(String(args.expense_date ?? getTodayIso()));
    case 'get_expenses_by_range':
      return getExpensesByRange(
        String(args.start_date ?? getTodayIso()),
        String(args.end_date ?? getTodayIso())
      );
    case 'get_total_expense':
      return getTotalExpense(String(args.expense_date ?? getTodayIso()));
    case 'get_total_expense_by_range':
      return getTotalExpenseByRange(
        String(args.start_date ?? getTodayIso()),
        String(args.end_date ?? getTodayIso())
      );
    case 'delete_expense':
      return deleteExpense(Number(args.expense_id));
    default:
      return { error: `Unknown tool: ${name}` };
  }
}

export function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function buildSystemPrompt(): string {
  const today = getTodayIso();
  return `You are a helpful personal expense tracker assistant.
You have tools to add, query, summarize, or delete expenses in the user's local SQLite database.

Database table:
expenses(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  amount REAL NOT NULL,
  description TEXT,
  category TEXT,
  date TEXT (YYYY-MM-DD)
)

Guidelines:
1. Always infer dates relative to today's date: ${today}. Format all dates as YYYY-MM-DD.
2. When adding an expense, infer a short category (Food, Transport, Groceries, Shopping, Utilities, Entertainment, General) if not specified.
3. After tools return results, give a clear, concise answer to the user.`;
}

const MAX_TOOL_STEPS = 8;

async function runOpenAILoop(
  apiKey: string,
  model: string,
  systemPrompt: string,
  history: AgentHistoryItem[],
  userMessage: string
): Promise<string> {
  const messages: Record<string, unknown>[] = [
    { role: 'system', content: systemPrompt },
    ...history.map((m) => ({ role: m.role, content: m.text })),
    { role: 'user', content: userMessage },
  ];

  const tools = TOOL_DEFINITIONS.map((t) => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    },
  }));

  let step = 0;
  while (step < MAX_TOOL_STEPS) {
    step += 1;
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages,
        tools,
        temperature: 0.1,
      }),
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error?.message || `OpenAI error (${res.status})`);
    }

    const msg = data?.choices?.[0]?.message;
    if (!msg) throw new Error('Empty response from OpenAI.');

    const toolCalls = msg.tool_calls;
    if (Array.isArray(toolCalls) && toolCalls.length > 0) {
      messages.push(msg);
      for (const tc of toolCalls) {
        let parsedArgs: Record<string, unknown> = {};
        try {
          parsedArgs = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {};
        } catch {
          parsedArgs = {};
        }
        const toolResult = await executeLocalTool(tc.function?.name, parsedArgs);
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: JSON.stringify(toolResult),
        });
      }
      continue;
    }

    return String(msg.content ?? '').trim();
  }

  throw new Error('Agent exceeded maximum tool-calling steps.');
}

async function runGeminiLoop(
  apiKey: string,
  model: string,
  systemPrompt: string,
  history: AgentHistoryItem[],
  userMessage: string
): Promise<string> {
  const contents: Record<string, unknown>[] = [
    ...history.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.text }],
    })),
    { role: 'user', parts: [{ text: userMessage }] },
  ];

  const functionDeclarations = TOOL_DEFINITIONS.map((t) => ({
    name: t.name,
    description: t.description,
    parameters: t.parameters,
  }));

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  let step = 0;
  while (step < MAX_TOOL_STEPS) {
    step += 1;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents,
        tools: [{ functionDeclarations }],
        generationConfig: { temperature: 0.1 },
      }),
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error?.message || `Gemini error (${res.status})`);
    }

    const candidateContent = data?.candidates?.[0]?.content;
    const parts: Record<string, unknown>[] = candidateContent?.parts ?? [];
    if (parts.length === 0) {
      throw new Error('Empty response from Gemini.');
    }

    const functionCalls = parts
      .map((p) => p.functionCall as { name: string; args?: Record<string, unknown> } | undefined)
      .filter((fc): fc is { name: string; args?: Record<string, unknown> } => Boolean(fc));

    if (functionCalls.length > 0) {
      contents.push({ role: 'model', parts });
      const responseParts: Record<string, unknown>[] = [];
      for (const fc of functionCalls) {
        const toolResult = await executeLocalTool(fc.name, fc.args ?? {});
        responseParts.push({
          functionResponse: {
            name: fc.name,
            response: { result: toolResult },
          },
        });
      }
      contents.push({ role: 'user', parts: responseParts });
      continue;
    }

    const text = parts
      .map((p) => (typeof p.text === 'string' ? p.text : ''))
      .filter(Boolean)
      .join('\n')
      .trim();
    return text;
  }

  throw new Error('Agent exceeded maximum tool-calling steps.');
}

async function runClaudeLoop(
  apiKey: string,
  model: string,
  systemPrompt: string,
  history: AgentHistoryItem[],
  userMessage: string
): Promise<string> {
  const messages: Record<string, unknown>[] = [
    ...history.map((m) => ({ role: m.role, content: m.text })),
    { role: 'user', content: userMessage },
  ];

  const tools = TOOL_DEFINITIONS.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.parameters,
  }));

  let step = 0;
  while (step < MAX_TOOL_STEPS) {
    step += 1;
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model,
        max_tokens: 1024,
        system: systemPrompt,
        messages,
        tools,
        temperature: 0.1,
      }),
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error?.message || `Claude error (${res.status})`);
    }

    const contentBlocks: Record<string, unknown>[] = data?.content ?? [];
    const toolUses = contentBlocks.filter((b) => b.type === 'tool_use') as Array<{
      id: string;
      name: string;
      input?: Record<string, unknown>;
    }>;

    if (toolUses.length > 0) {
      messages.push({ role: 'assistant', content: contentBlocks });
      const toolResults: Record<string, unknown>[] = [];
      for (const tu of toolUses) {
        const toolResult = await executeLocalTool(tu.name, tu.input ?? {});
        toolResults.push({
          type: 'tool_result',
          tool_use_id: tu.id,
          content: JSON.stringify(toolResult),
        });
      }
      messages.push({ role: 'user', content: toolResults });
      continue;
    }

    const text = contentBlocks
      .filter((b) => b.type === 'text')
      .map((b) => String(b.text ?? ''))
      .filter(Boolean)
      .join('\n')
      .trim();
    return text;
  }

  throw new Error('Agent exceeded maximum tool-calling steps.');
}

async function runOllamaLoop(
  endpoint: string,
  model: string,
  systemPrompt: string,
  history: AgentHistoryItem[],
  userMessage: string
): Promise<string> {
  const messages: Record<string, unknown>[] = [
    { role: 'system', content: systemPrompt },
    ...history.map((m) => ({ role: m.role, content: m.text })),
    { role: 'user', content: userMessage },
  ];

  const tools = TOOL_DEFINITIONS.map((t) => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    },
  }));

  let useTools = true;
  let step = 0;

  while (step < MAX_TOOL_STEPS) {
    step += 1;
    const body: Record<string, unknown> = {
      model,
      messages,
      stream: false,
      options: { temperature: 0.1 },
    };
    if (useTools) {
      body.tools = tools;
    }

    const res = await fetch(`${endpoint}/api/chat`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'ngrok-skip-browser-warning': 'true',
      },
      body: JSON.stringify(body),
    });

    const text = await res.text();
    const contentType = res.headers.get('content-type') ?? '';
    if (contentType.includes('text/html') || text.trimStart().startsWith('<')) {
      throw new Error(
        'Received HTML instead of Ollama JSON. Check that ngrok is forwarding to Ollama.'
      );
    }

    let data: Record<string, any> = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      throw new Error('Invalid JSON response from Ollama endpoint.');
    }

    if (!res.ok) {
      const errMsg = String(data?.error ?? `Ollama error (${res.status})`);
      // Retry once without tools if the selected Ollama model does not support tool calling
      if (useTools && /does not support tools/i.test(errMsg)) {
        useTools = false;
        step -= 1;
        continue;
      }
      throw new Error(errMsg);
    }

    const msg = data?.message;
    const toolCalls = msg?.tool_calls;
    if (Array.isArray(toolCalls) && toolCalls.length > 0) {
      messages.push(msg);
      for (const tc of toolCalls) {
        const rawArgs = tc?.function?.arguments;
        let parsedArgs: Record<string, unknown> = {};
        if (typeof rawArgs === 'string') {
          try {
            parsedArgs = JSON.parse(rawArgs);
          } catch {
            parsedArgs = {};
          }
        } else if (rawArgs && typeof rawArgs === 'object') {
          parsedArgs = rawArgs as Record<string, unknown>;
        }
        const toolResult = await executeLocalTool(tc?.function?.name, parsedArgs);
        messages.push({
          role: 'tool',
          content: JSON.stringify(toolResult),
        });
      }
      continue;
    }

    const content = String(msg?.content ?? data?.response ?? '').trim();
    if (!content) {
      throw new Error('Ollama returned an empty response.');
    }
    return content;
  }

  throw new Error('Agent exceeded maximum tool-calling steps.');
}

export async function runExpenseAgent(params: {
  provider: ProviderId;
  model: string;
  history: AgentHistoryItem[];
  message: string;
}): Promise<string> {
  const systemPrompt = buildSystemPrompt();

  if (params.provider === 'ollama') {
    const endpoint = await getOllamaEndpoint();
    if (!endpoint) {
      throw new Error('No Ollama ngrok endpoint configured. Please set it in Settings.');
    }
    return runOllamaLoop(endpoint, params.model, systemPrompt, params.history, params.message);
  }

  const apiKey = await getSavedApiKey(params.provider);
  if (!apiKey) {
    throw new Error(`No API key saved for ${params.provider}. Please add one in Settings.`);
  }

  switch (params.provider) {
    case 'openai':
      return runOpenAILoop(apiKey, params.model, systemPrompt, params.history, params.message);
    case 'gemini':
      return runGeminiLoop(apiKey, params.model, systemPrompt, params.history, params.message);
    case 'claude':
      return runClaudeLoop(apiKey, params.model, systemPrompt, params.history, params.message);
  }
}
