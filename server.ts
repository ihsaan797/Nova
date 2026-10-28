import express from 'express';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '10mb' }));

// Server-side Google GenAI initialization with User-Agent header
const apiKey = process.env.GEMINI_API_KEY || process.env.API_KEY;
const ai = new GoogleGenAI({
  apiKey: apiKey,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    }
  }
});

// Gemini Handover Summary endpoint
app.post('/api/gemini/handover-summary', async (req, res) => {
  try {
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
        model: 'gemini-3.8-flash',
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
      model: 'gemini-3.8-flash',
      contents: prompt,
    });

    return res.json({ summary: response.text || "Unable to generate summary." });
  } catch (error: any) {
    console.error("Error generating handover summary on server:", error);
    return res.status(500).json({ 
      error: error?.message || "Handover summary generation failed.",
      summary: "Handover summary generation failed. Please try again or draft manually."
    });
  }
});

// Gemini Task Suggestion endpoint
app.post('/api/gemini/task-suggestion', async (req, res) => {
  try {
    const { weather, timeOfDay } = req.body;
    const prompt = `
Given the current weather is "${weather || 'Sunny, 29°C'}" and it is "${timeOfDay || 'Morning'}" at a luxury Maldives resort.
Suggest one specific, actionable task for a Front Desk agent to improve guest experience right now.
Keep it under 15 words.
    `;

    const response = await ai.models.generateContent({
      model: 'gemini-3.8-flash',
      contents: prompt,
    });

    return res.json({ suggestion: response.text?.trim() || "Check lobby ambiance." });
  } catch (error: any) {
    console.warn("Task suggestion error on server:", error);
    return res.json({ suggestion: "Ensure cold towels are ready." });
  }
});

// General Streaming endpoint
app.post('/api/gemini/stream', async (req, res) => {
  try {
    const { prompt, model = 'gemini-3.8-flash' } = req.body;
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
    res.write(`data: ${JSON.stringify({ error: error?.message || 'Streaming failed' })}\n\n`);
    return res.end();
  }
});

// Vite middleware in dev / static serve in production
async function startServer() {
  if (process.env.NODE_ENV === 'production') {
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  } else {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running at http://0.0.0.0:${PORT}`);
  });
}

startServer();
