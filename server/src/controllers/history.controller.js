import * as historyService from "../services/history.service.js";

export const getHistory = async (req, res, next) => {
  try {
    const { page, limit, type, language, favorite } = req.validatedQuery;
    const filters = {};
    if (type) filters.type = type;
    if (language) filters.language = language;
    if (favorite !== undefined) filters.favorite = favorite;
    const result = await historyService.getUserHistory(req.user._id, page, limit, filters);
    return res.json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
};

export const getHistoryItem = async (req, res, next) => {
  try {
    const entry = await historyService.getHistoryEntry(req.validatedParams.id, req.user._id);
    return res.json({ success: true, data: entry });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    next(error);
  }
};

export const deleteHistoryItem = async (req, res, next) => {
  try {
    await historyService.deleteHistoryEntry(req.validatedParams.id, req.user._id);
    return res.json({ success: true, data: { message: "Entry deleted" } });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    next(error);
  }
};

export const clearHistory = async (req, res, next) => {
  try {
    await historyService.clearUserHistory(req.user._id);
    return res.json({ success: true, data: { message: "All history cleared" } });
  } catch (error) {
    next(error);
  }
};

export const toggleFavorite = async (req, res, next) => {
  try {
    const entry = await historyService.toggleFavorite(req.validatedParams.id, req.user._id);
    return res.json({ success: true, data: entry });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    next(error);
  }
};
