import { GoogleGenAI } from '@google/genai';

function getClient() {
  const apiKey = (process.env.GEMINI_API_KEY || process.env.API_KEY || '').trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export const handler = async (event) => {
  if ((event.httpMethod || 'GET').toUpperCase() !== 'POST') {
    return {
      statusCode: 405,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ error: 'Method not allowed' }),
    };
  }

  const routePath = String(event.path || '')
    .replace(/^\/api\/gemini\/?/, '')
    .replace(/^\/\.netlify\/functions\/gemini-proxy\/?/, '')
    .replace(/^\/+|\/+$/g, '');

  let body = {};
  try {
    const raw = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : (event.body || '{}');
    body = JSON.parse(raw);
  } catch {
    return {
      statusCode: 400,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ error: 'Invalid JSON body' }),
    };
  }

  const ai = getClient();
  if (!ai) {
    return {
      statusCode: 503,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        error: 'Gemini API key is not configured. Please set GEMINI_API_KEY in your environment variables.',
      }),
    };
  }

  if (routePath === 'handover-summary') {
    try {
      const { shift } = body;
      if (!shift) {
        return {
          statusCode: 400,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ error: 'Missing shift data' }),
        };
      }

      const completedCount = shift.tasks?.filter((t) => t.isCompleted).length || 0;
      const totalCount = shift.tasks?.length || 0;
      const pendingTasks =
        shift.tasks
          ?.filter((t) => !t.isCompleted)
          .map((t) => `- ${t.label} (${t.category})`)
          .join('\n') || 'None';
      const agentNotes = shift.notes || 'No specific agent notes provided.';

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

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
      });

      return {
        statusCode: 200,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ summary: response.text || 'Unable to generate summary.' }),
      };
    } catch (error) {
      console.error('Error generating handover summary on Netlify:', error);
      return {
        statusCode: Number(error?.status) || 500,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          error: error?.message || 'Handover summary generation failed.',
        }),
      };
    }
  }

  if (routePath === 'task-suggestion') {
    try {
      const { weather, timeOfDay } = body;
      const prompt = `
Given the current weather is "${weather || 'Sunny, 29°C'}" and it is "${timeOfDay || 'Morning'}" at a luxury Maldives resort.
Suggest one specific, actionable task for a Front Desk agent to improve guest experience right now.
Keep it under 15 words.
      `;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
      });

      return {
        statusCode: 200,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ suggestion: response.text?.trim() || 'Check lobby ambiance.' }),
      };
    } catch (error) {
      console.error('Task suggestion error on Netlify:', error);
      return {
        statusCode: Number(error?.status) || 500,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ error: error?.message || 'Task suggestion generation failed.' }),
      };
    }
  }

  return {
    statusCode: 404,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ error: 'Unknown Gemini route' }),
  };
};
