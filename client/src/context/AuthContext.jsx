import { createContext, useState, useEffect } from "react";
import { getMe, logout as logoutAPI } from "../services/authService.js";

const AuthContext = createContext(null);

function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;

    const checkAuth = async () => {
      try {
        // Cookies carry the session; the API client transparently refreshes
        // an expired access token before retrying.
        const userData = await getMe();
        if (active) setUser(userData);
      } catch {
        if (active) setUser(null);
      } finally {
        if (active) setLoading(false);
      }
    };

    // Raised by the API client when a refresh fails (session revoked/expired).
    const handleForcedLogout = () => setUser(null);
    window.addEventListener("auth:logout", handleForcedLogout);

    checkAuth();

    return () => {
      active = false;
      window.removeEventListener("auth:logout", handleForcedLogout);
    };
  }, []);

  const login = (userData) => {
    setUser(userData);
  };

  const logoutUser = async () => {
    try {
      await logoutAPI();
    } catch {
      // Even if the request fails, drop the local session state.
    } finally {
      setUser(null);
    }
  };

  return (
    <AuthContext.Provider value={{ user, loading, login, logout: logoutUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export { AuthContext, AuthProvider };
