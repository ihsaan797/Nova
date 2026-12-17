import express from 'express';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

const rawPostgrestUrl = process.env.POSTGREST_URL || 'http://167.86.89.188:4001';
const postgrestBaseUrl = (() => {
  const parsed = new URL(rawPostgrestUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Invalid POSTGREST_URL protocol');
  }
  return parsed.toString().replace(/\/$/, '');
})();

const ALLOWED_TABLES = new Set([
  'users',
  'task_templates',
  'task_categories',
  'completed_shifts',
  'guest_requests',
  'repeater_guests',
  'guest_follow_ups',
  'settings',
  'announcements',
]);

app.use(express.json({ limit: '10mb' }));

// Health check for Supabase Lite PostgREST connection
app.get('/api/health/db', async (_req, res) => {
  try {
    const upstream = await fetch(`${postgrestBaseUrl}/`, { method: 'GET' });
    return res.status(upstream.ok ? 200 : 502).json({
      ok: upstream.ok,
      status: upstream.status,
    });
  } catch (error: any) {
    console.error('Database health check failed:', error);
    return res.status(502).json({ ok: false, error: 'Database unreachable' });
  }
});

// Same-origin PostgREST proxy for Supabase Lite (avoids browser Mixed Content & strips dummy client auth headers)
app.all('/api/supabase/rest/v1/{*splat}', async (req, res) => {
  try {
    const rawSplat = (req.params as { splat?: string | string[] }).splat;
    const tablePath = (Array.isArray(rawSplat) ? rawSplat.join('/') : String(rawSplat || '')).replace(/^\/+|\/+$/g, '');

    if (!ALLOWED_TABLES.has(tablePath)) {
      return res.status(403).json({ error: 'Table access not permitted' });
    }

    const qIdx = req.originalUrl.indexOf('?');
    const queryStr = qIdx >= 0 ? req.originalUrl.slice(qIdx) : '';
    const targetUrl = new URL(`${postgrestBaseUrl}/${tablePath}${queryStr}`);

    const headers: Record<string, string> = {};
    const safeForwardHeaders = ['accept', 'content-type', 'prefer', 'range', 'range-unit', 'accept-profile', 'content-profile'];
    for (const h of safeForwardHeaders) {
      const val = req.headers[h];
      if (typeof val === 'string' && val.length > 0) {
        headers[h] = val;
      }
    }

    if (process.env.POSTGREST_API_KEY) {
      headers['apikey'] = process.env.POSTGREST_API_KEY;
      headers['authorization'] = `Bearer ${process.env.POSTGREST_API_KEY}`;
    }

    const hasBody = req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH';
    const fetchOptions: RequestInit = {
      method: req.method,
      headers,
      body: hasBody && req.body !== undefined ? JSON.stringify(req.body) : undefined,
    };

    const isIdempotent = req.method === 'GET' || req.method === 'HEAD';
    let upstreamResponse: Response | null = null;
    let lastError: unknown = null;

    for (let attempt = 0; attempt < (isIdempotent ? 2 : 1); attempt++) {
      try {
        upstreamResponse = await fetch(targetUrl.toString(), {
          ...fetchOptions,
          signal: AbortSignal.timeout(15000),
        });
        break;
      } catch (err) {
        lastError = err;
        if (!isIdempotent || attempt === 1) throw err;
        await new Promise((r) => setTimeout(r, 300));
      }
    }

    if (!upstreamResponse) {
      throw lastError || new Error('Upstream request failed');
    }

    const passResponseHeaders = ['content-type', 'content-range', 'location', 'preference-applied', 'content-profile'];
    for (const h of passResponseHeaders) {
      const val = upstreamResponse.headers.get(h);
      if (val) res.setHeader(h, val);
    }
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Pragma', 'no-cache');

    if (upstreamResponse.status === 204 || upstreamResponse.status === 304) {
      return res.status(upstreamResponse.status).end();
    }

    const responseBuffer = Buffer.from(await upstreamResponse.arrayBuffer());
    if (!upstreamResponse.ok) {
      console.warn(`PostgREST ${req.method} /${tablePath} -> ${upstreamResponse.status}:`, responseBuffer.toString('utf8'));
    }
    return res.status(upstreamResponse.status).send(responseBuffer);
  } catch (error: any) {
    console.error('PostgREST proxy error:', error);
    return res.status(502).json({ error: 'Failed to reach database service' });
  }
});

async function getGeminiClient() {
  const apiKey = (process.env.GEMINI_API_KEY || process.env.API_KEY || '').trim();
  if (!apiKey) return null;
  const { GoogleGenAI } = await import('@google/genai');
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      }
    }
  });
}

function getGeminiErrorStatusAndMessage(error: any, fallbackMessage: string) {
  const status = Number(error?.status) || 500;
  const rawMessage = error?.message || fallbackMessage;
  if (status === 403 || status === 400 || rawMessage.includes('PERMISSION_DENIED') || rawMessage.includes('API_KEY_INVALID')) {
    return {
      status: status === 400 ? 400 : 403,
      message: 'Gemini API authentication failed. Please check or select GEMINI_API_KEY in Settings > Secrets.'
    };
  }
  return { status, message: rawMessage };
}

// Gemini Handover Summary endpoint
app.post('/api/gemini/handover-summary', async (req, res) => {
  try {
    const ai = await getGeminiClient();
    if (!ai) {
      return res.status(503).json({
        error: 'Gemini API key is not configured. Please add GEMINI_API_KEY in Settings > Secrets.'
      });
    }

    const { shift } = req.body;
    if (!shift) {
      return res.status(400).json({ error: 'Missing shift data' });
    }

    const completedCount = shift.tasks?.filter((t: any) => t.isCompleted).length || 0;
    const totalCount = shift.tasks?.length || 0;
    const pendingTasks = shift.tasks?.filter((t: any) => !t.isCompleted).map((t: any) => `- ${t.label} (${t.category})`).join('\n') || 'None';
    const agentNotes = shift.notes || "No specific agent notes provided.";

    const prompt = `
You are an AI assistant for a luxury resort in the Maldives called "Nova Maldives".
Your task is to generate a professional, concise, and clear Shift Handover Report for the next GSA (Guest Service Agent).

Shift Details:
- Shift Type: ${shift.type}
- Date: ${shift.date}
- Agent: ${shift.agentName}
- Occupancy: ${shift.occupancy}%
- Task Completion: ${completedCount}/${totalCount}

Pending Tasks (High Priority to Mention):
${pendingTasks}

Agent's Log/Notes:
${agentNotes}

Please format the report with these sections:
1. **Shift Overview**: Brief summary of the shift status.
2. **Pending Actions**: Bullet points of what the next shift MUST do immediately.
3. **Operational Notes**: Summary of the agent's notes or general observations.
4. **Guest Delight**: A generated suggestion for a guest delight activity based on the current occupancy (if high, suggest efficiency; if low, suggest personalized touches).

Tone: Professional, warm, resort-hospitality style.
    `;

    // Optional SSE streaming if requested
    if (req.query.stream === 'true') {
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');

      const responseStream = await ai.models.generateContentStream({
        model: 'gemini-4-hydrogen',
        contents: prompt,
      });

      for await (const chunk of responseStream) {
        if (chunk.text) {
          res.write(`data: ${JSON.stringify({ text: chunk.text })}\n\n`);
        }
      }
      res.write('data: [DONE]\n\n');
      return res.end();
    }

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
    });

    return res.json({ summary: response.text || "Unable to generate summary." });
  } catch (error: any) {
    console.error("Error generating handover summary on server:", error);
    const { status, message } = getGeminiErrorStatusAndMessage(error, "Handover summary generation failed.");
    return res.status(status).json({ error: message });
  }
});

// Gemini Task Suggestion endpoint
app.post('/api/gemini/task-suggestion', async (req, res) => {
  try {
    const ai = await getGeminiClient();
    if (!ai) {
      return res.status(503).json({
        error: 'Gemini API key is not configured. Please add GEMINI_API_KEY in Settings > Secrets.'
      });
    }

    const { weather, timeOfDay } = req.body;
    const prompt = `
Given the current weather is "${weather || 'Sunny, 29°C'}" and it is "${timeOfDay || 'Morning'}" at a luxury Maldives resort.
Suggest one specific, actionable task for a Front Desk agent to improve guest experience right now.
Keep it under 15 words.
    `;

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
    });

    return res.json({ suggestion: response.text?.trim() || "Check lobby ambiance." });
  } catch (error: any) {
    console.error("Task suggestion error on server:", error);
    const { status, message } = getGeminiErrorStatusAndMessage(error, "Task suggestion generation failed.");
    return res.status(status).json({ error: message });
  }
});

// General Streaming endpoint
app.post('/api/gemini/stream', async (req, res) => {
  try {
    const ai = await getGeminiClient();
    if (!ai) {
      return res.status(503).json({
        error: 'Gemini API key is not configured. Please add GEMINI_API_KEY in Settings > Secrets.'
      });
    }

    const { prompt, model = 'gemini-4-hydrogen' } = req.body;
    if (!prompt) {
      return res.status(400).json({ error: 'Missing prompt' });
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    const responseStream = await ai.models.generateContentStream({
      model,
      contents: prompt,
    });

    for await (const chunk of responseStream) {
      if (chunk.text) {
        res.write(`data: ${JSON.stringify({ text: chunk.text })}\n\n`);
      }
    }
    res.write('data: [DONE]\n\n');
    return res.end();
  } catch (error: any) {
    console.error("Streaming error on server:", error);
    const { message } = getGeminiErrorStatusAndMessage(error, "Streaming failed.");
    res.write(`data: ${JSON.stringify({ error: message })}\n\n`);
    return res.end();
  }
});

// Vite middleware in dev / static serve in production
async function startServer() {
  if (process.env.NODE_ENV === 'production') {
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  } else {
    const vitePromise = (async () => {
      const { createServer } = await import('vite');
      return createServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
    })();

    vitePromise.catch((err) => {
      console.error('Failed to initialize Vite middleware:', err);
    });

    app.use(async (req, res, next) => {
      try {
        const vite = await vitePromise;
        return vite.middlewares(req, res, next);
      } catch (err) {
        return next(err);
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running at http://0.0.0.0:${PORT}`);
  });
}

startServer();
