import { z } from "zod";
import { SUPPORTED_LANGUAGES } from "../constants/languages.js";

const languageIds = SUPPORTED_LANGUAGES.map((language) => language.id);

export const languageSchema = z.enum(languageIds);
export const objectIdSchema = z
  .string()
  .regex(/^[a-f0-9]{24}$/i, "Invalid identifier");

const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email("Invalid email address")
  .max(254);

const passwordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .max(128, "Password is too long");

const codeSchema = z
  .string()
  .min(1, "Code is required")
  .max(100_000, "Code is too large (max 100,000 characters)");

// ─── Auth ───
export const registerSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(80),
  email: emailSchema,
  password: passwordSchema,
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Password is required").max(128),
});

export const googleSchema = z.object({
  credential: z.string().min(20).max(5000),
});

export const forgotPasswordSchema = z.object({
  email: emailSchema,
});

export const resetPasswordSchema = z.object({
  token: z.string().min(20).max(200),
  password: passwordSchema,
});

// ─── Code operations ───
export const translateSchema = z.object({
  code: codeSchema,
  sourceLanguage: languageSchema,
  targetLanguage: languageSchema,
});

export const analyzeSchema = z.object({
  code: codeSchema,
  language: languageSchema,
});

export const optimizeSchema = analyzeSchema;
export const explainSchema = analyzeSchema;

export const chatSchema = z.object({
  code: z.string().max(100_000, "Code is too large (max 100,000 characters)").default(""),
  // "text" is used by the mentor when the editor is empty.
  language: z.union([languageSchema, z.literal("text")]),
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().min(1).max(8000),
      })
    )
    .min(1, "At least one message is required")
    .max(50, "Conversation is too long"),
});

// ─── History ───
export const historyQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
  type: z.enum(["translate", "analyze", "optimize", "explain"]).optional(),
  language: languageSchema.optional(),
  favorite: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .optional(),
});

export const idParamSchema = z.object({
  id: objectIdSchema,
});
