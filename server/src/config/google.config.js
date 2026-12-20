import { OAuth2Client } from "google-auth-library";

const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

const verifyGoogleToken = async (credential) => {
    try {
        const ticket = await googleClient.verifyIdToken({
            idToken: credential,
            audience: process.env.GOOGLE_CLIENT_ID,
        });
        const payload = ticket.getPayload();
        if (!payload?.email) {
            throw new Error("Google token did not include an email address");
        }
        if (payload.email_verified !== true) {
            const error = new Error("Google account email is not verified. Please verify it with Google and try again.");
            error.statusCode = 403;
            throw error;
        }
        return {
            googleId: payload.sub,
            email: payload.email,
            emailVerified: true,
            name: payload.name || payload.email.split("@")[0],
            picture: payload.picture || "",
        };
    }
    catch (error) {
        if (error.statusCode) {
            throw error;
        }
        const wrapped = new Error("Google sign-in could not be verified. Please try again.", { cause: error });
        wrapped.statusCode = 401;
        throw wrapped;
    }
};

export { googleClient, verifyGoogleToken };
