import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import toast from "react-hot-toast";
import { resetPassword } from "../services/authService.js";

function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const token = searchParams.get("token") || "";

  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (loading) return;
    if (password.length < 8) {
      return toast.error("Password must be at least 8 characters.");
    }
    if (password !== confirm) {
      return toast.error("Passwords do not match.");
    }

    setLoading(true);
    try {
      const data = await resetPassword(token, password);
      toast.success(data.message);
      navigate("/login");
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not reset password.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-dark-bg px-4">
      <div className="w-full max-w-[460px]">
        <div className="text-center mb-8">
          <h1 className="text-3xl font-bold text-white tracking-tight">
            Choose a new password
          </h1>
          <p className="text-gray-500 mt-2 text-sm">
            For your security, all other sessions will be signed out.
          </p>
        </div>

        <div className="bg-dark-card border border-gray-700/50 rounded-2xl p-8 shadow-xl">
          {!token ? (
            <div className="text-center space-y-4">
              <p className="text-sm text-red-400">
                This reset link is missing its token. Request a new one.
              </p>
              <Link
                to="/forgot-password"
                className="inline-block w-full py-2.5 rounded-xl bg-accent text-white font-medium text-sm
                           hover:bg-accent-hover transition-all"
              >
                Request a new link
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-sm text-gray-400 mb-1.5">New password</label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 8 characters"
                  required
                  className="w-full bg-dark-bg border border-gray-700 rounded-xl px-4 py-2.5 text-gray-200
                             placeholder-gray-600 focus:outline-none focus:ring-2 focus:ring-accent/50
                             focus:border-accent/50 transition-all text-sm"
                />
              </div>
              <div>
                <label className="block text-sm text-gray-400 mb-1.5">Confirm password</label>
                <input
                  type="password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  placeholder="Repeat your new password"
                  required
                  className="w-full bg-dark-bg border border-gray-700 rounded-xl px-4 py-2.5 text-gray-200
                             placeholder-gray-600 focus:outline-none focus:ring-2 focus:ring-accent/50
                             focus:border-accent/50 transition-all text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 rounded-xl bg-accent text-white font-medium text-sm
                           hover:bg-accent-hover disabled:opacity-50 disabled:cursor-not-allowed
                           transition-all shadow-lg shadow-accent/20"
              >
                {loading ? "Updating..." : "Update password"}
              </button>
              <Link
                to="/login"
                className="block text-center text-xs text-gray-500 hover:text-gray-300"
              >
                Back to sign in
              </Link>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

export default ResetPasswordPage;
