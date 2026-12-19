import { Router } from "express";
import {
  getHistory,
  getHistoryItem,
  deleteHistoryItem,
  clearHistory,
  toggleFavorite,
} from "../controllers/history.controller.js";
import authenticate from "../middleware/auth.middleware.js";
import { validate } from "../middleware/validate.middleware.js";
import { historyQuerySchema, idParamSchema } from "../validation/schemas.js";

const router = Router();

router.use(authenticate);

router.get("/", validate({ query: historyQuerySchema }), getHistory);
router.delete("/clear", clearHistory);
router.patch("/:id/favorite", validate({ params: idParamSchema }), toggleFavorite);
router.get("/:id", validate({ params: idParamSchema }), getHistoryItem);
router.delete("/:id", validate({ params: idParamSchema }), deleteHistoryItem);

export default router;
