import { Router } from "express";
import {
  translate,
  analyze,
  optimize,
  explain,
  chat,
} from "../controllers/code.controller.js";
import authenticate from "../middleware/auth.middleware.js";
import { validate } from "../middleware/validate.middleware.js";
import { aiLimiter } from "../middleware/rateLimit.middleware.js";
import {
  translateSchema,
  analyzeSchema,
  optimizeSchema,
  explainSchema,
  chatSchema,
} from "../validation/schemas.js";

const router = Router();

router.use(authenticate);

router.post("/translate", aiLimiter, validate({ body: translateSchema }), translate);
router.post("/analyze", aiLimiter, validate({ body: analyzeSchema }), analyze);
router.post("/optimize", aiLimiter, validate({ body: optimizeSchema }), optimize);
router.post("/explain", aiLimiter, validate({ body: explainSchema }), explain);
router.post("/chat", aiLimiter, validate({ body: chatSchema }), chat);

export default router;
