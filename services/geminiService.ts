import { ShiftData } from '../types';

export const generateHandoverSummary = async (shift: ShiftData): Promise<string> => {
  try {
    const response = await fetch('/api/gemini/handover-summary', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ shift })
    });

    if (!response.ok) {
      const errData = await response.json().catch(() => null);
      throw new Error(errData?.error || `Server error: ${response.status}`);
    }

    const data = await response.json();
    return data.summary || "Unable to generate summary.";
  } catch (error) {
    console.error("Error generating handover summary via server:", error);
    return "Handover summary generation failed. Please try again or draft manually.";
  }
};

export const getSmartTaskSuggestion = async (weather: string, timeOfDay: string): Promise<string> => {
  try {
    const response = await fetch('/api/gemini/task-suggestion', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ weather, timeOfDay })
    });

    if (!response.ok) {
      return "Ensure cold towels are ready.";
    }

    const data = await response.json();
    return data.suggestion || "Check lobby ambiance.";
  } catch (e) {
    console.warn("Suggestion error via server:", e);
    return "Ensure cold towels are ready.";
  }
};

export const streamGeminiResponse = async (
  prompt: string,
  onChunk: (text: string) => void,
  onComplete?: () => void,
  onError?: (err: any) => void
): Promise<void> => {
  try {
    const response = await fetch('/api/gemini/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt })
    });

    if (!response.ok || !response.body) {
      throw new Error(`Failed to stream from server: ${response.status}`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        if (line.startsWith('data: ')) {
          const raw = line.slice(6).trim();
          if (raw === '[DONE]') {
            onComplete?.();
            return;
          }
          try {
            const parsed = JSON.parse(raw);
            if (parsed.text) onChunk(parsed.text);
            if (parsed.error) onError?.(new Error(parsed.error));
          } catch {
            // Ignore non-json chunk
          }
        }
      }
    }
    onComplete?.();
  } catch (err) {
    console.error("Client streaming error:", err);
    onError?.(err);
  }
};