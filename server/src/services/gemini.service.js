import generateContent from "../config/gemini.config.js";

export const askGemini = async (prompt, operation = "generate") => {
  try {
    const response = await generateContent(prompt, { operation });
    if (!response) {
      throw new Error("Gemini returned an empty response");
    }
    return response;
  } catch (error) {
    throw new Error(`Gemini service error: ${error.message}`);
  }
};
