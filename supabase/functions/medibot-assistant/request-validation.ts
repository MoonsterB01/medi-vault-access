import { z } from "npm:zod@^4.1.11";

export const assistantRequestSchema = z.object({
  messages: z.array(z.object({
    role: z.enum(["user", "assistant"]),
    content: z.string().min(1).max(4000),
  }).strict()).min(1).max(40),
}).strict();