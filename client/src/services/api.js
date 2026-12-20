import axios from "axios";

const API = axios.create({
  baseURL: import.meta.env.VITE_API_URL || "http://localhost:5000/api",
  // Auth uses httpOnly cookies, so every request must include credentials.
  withCredentials: true,
});

// Endpoints that must not trigger the refresh-and-retry flow (otherwise a
// wrong password or a failed refresh would loop).
const NO_REFRESH_RETRY = [
  /\/auth\/login$/,
  /\/auth\/register$/,
  /\/auth\/google$/,
  /\/auth\/refresh$/,
  /\/auth\/logout$/,
  /\/auth\/logout-all$/,
  /\/auth\/forgot-password$/,
  /\/auth\/reset-password$/,
];

let refreshPromise = null;

API.interceptors.response.use(
  (response) => response,
  async (error) => {
    const { config, response } = error;
    const status = response?.status;
    const url = config?.url || "";

    if (status === 429) {
      error.isRateLimited = true;
      error.retryAfterSeconds = response?.data?.retryAfterSeconds;
    }

    const shouldRefresh =
      status === 401 &&
      config &&
      !config._retry &&
      !NO_REFRESH_RETRY.some((pattern) => pattern.test(url));

    if (shouldRefresh) {
      config._retry = true;
      try {
        // De-duplicate concurrent refreshes (e.g. several requests on load).
        if (!refreshPromise) {
          refreshPromise = API.post("/auth/refresh").finally(() => {
            refreshPromise = null;
          });
        }
        await refreshPromise;
        return API(config);
      } catch (refreshError) {
        window.dispatchEvent(new Event("auth:logout"));
        return Promise.reject(refreshError);
      }
    }

    return Promise.reject(error);
  }
);

export default API;
