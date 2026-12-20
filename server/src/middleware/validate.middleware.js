import { ZodError } from "zod";
import logger from "../utils/logger.js";

/**
 * Validates request body/query/params with Zod.
 *
 * - Body is replaced with the parsed value (trimmed/lowercased/coerced).
 * - Query and params are exposed as `req.validatedQuery` / `req.validatedParams`
 *   because Express 5 makes `req.query` read-only.
 * - Failures return 400 with field-level details and are logged (fields only,
 *   never values, so submitted code is not written to logs).
 */
export const validate = ({ body, query, params } = {}) => (req, res, next) => {
  try {
    if (body) req.body = body.parse(req.body);
    if (query) req.validatedQuery = query.parse(req.query);
    if (params) req.validatedParams = params.parse(req.params);
    next();
  } catch (error) {
    if (error instanceof ZodError) {
      const details = error.issues.map((issue) => ({
        field: issue.path.join(".") || "(root)",
        message: issue.message,
      }));

      (req.log || logger).warn("Request validation failed", {
        path: req.originalUrl,
        fields: details.map((detail) => detail.field),
      });

      return res.status(400).json({
        success: false,
        code: "VALIDATION_ERROR",
        message: details
          .map((detail) => (detail.field === "(root)" ? detail.message : `${detail.field}: ${detail.message}`))
          .join("; "),
        details,
        requestId: req.id,
      });
    }
    next(error);
  }
};

export default validate;
