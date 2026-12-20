import { useState } from "react";
import { Link } from "react-router-dom";
import toast from "react-hot-toast";
import { forgotPassword } from "../services/authService.js";

function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (loading) return;
    setLoading(true);
    try {
      const data = await forgotPassword(email);
      setSent(true);
      toast.success(data.message);
    } catch (err) {
      toast.error(err.response?.data?.message || "Something went wrong.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-dark-bg px-4">
      <div className="w-full max-w-[460px]">
        <div className="text-center mb-8">
          <h1 className="text-3xl font-bold text-white tracking-tight">
            Reset your password
          </h1>
          <p className="text-gray-500 mt-2 text-sm">
            We'll email you a secure link to choose a new password.
          </p>
        </div>

        <div className="bg-dark-card border border-gray-700/50 rounded-2xl p-8 shadow-xl">
          {sent ? (
            <div className="text-center space-y-4">
              <p className="text-sm text-gray-300">
                If <span className="text-white">{email}</span> is registered, a reset link
                is on its way. The link expires in 30 minutes.
              </p>
              <p className="text-xs text-gray-500">
                Check your spam folder if you don't see it.
              </p>
              <Link
                to="/login"
                className="inline-block w-full py-2.5 rounded-xl bg-accent text-white font-medium text-sm
                           hover:bg-accent-hover transition-all"
              >
                Back to sign in
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-sm text-gray-400 mb-1.5">Email</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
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
                {loading ? "Sending..." : "Send reset link"}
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

export default ForgotPasswordPage;
