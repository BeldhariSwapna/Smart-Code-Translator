import logger from "../utils/logger.js";

const maskEmail = (email) => {
  if (typeof email !== "string" || !email.includes("@")) return "unknown";
  const [local, domain] = email.split("@");
  return `${local.slice(0, 2)}***@${domain}`;
};

/**
 * Sends transactional email through Resend when RESEND_API_KEY is set.
 * Without a key the reset link is logged in development only (never in
 * production) and the API still responds generically, so the flow can be
 * exercised locally without an email provider.
 */
export const sendPasswordResetEmail = async ({ to, resetUrl }) => {
  const apiKey = process.env.RESEND_API_KEY;

  if (!apiKey) {
    if (process.env.NODE_ENV === "production") {
      logger.error("Password reset email not sent: RESEND_API_KEY is not configured", {
        to: maskEmail(to),
      });
    } else {
      logger.info("Password reset link (email provider not configured)", {
        to: maskEmail(to),
        resetUrl,
      });
    }
    return false;
  }

  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: process.env.EMAIL_FROM || "Smart Code Translator <no-reply@example.com>",
        to: [to],
        subject: "Reset your Smart Code Translator password",
        html: `
          <div style="font-family:system-ui,sans-serif;max-width:480px;margin:0 auto">
            <h2>Reset your password</h2>
            <p>We received a request to reset your Smart Code Translator password.</p>
            <p>
              <a href="${resetUrl}" style="display:inline-block;background:#6366f1;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">
                Choose a new password
              </a>
            </p>
            <p style="color:#666;font-size:13px">This link expires in 30 minutes. If you didn't request it, you can ignore this email.</p>
          </div>
        `,
      }),
    });

    if (!response.ok) {
      const body = await response.text();
      logger.error("Password reset email failed", {
        to: maskEmail(to),
        status: response.status,
        detail: body.slice(0, 300),
      });
      return false;
    }

    logger.info("Password reset email sent", { to: maskEmail(to) });
    return true;
  } catch (error) {
    logger.error("Password reset email error", {
      to: maskEmail(to),
      error: error.message,
    });
    return false;
  }
};

export default { sendPasswordResetEmail };
