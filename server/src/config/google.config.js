import {OAuth2Client} from "google-auth-library";
const googleClient=new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

const verifyGoogleToken=async(credential)=>{
    try{
        const ticket=await googleClient.verifyIdToken({
            idToken:credential,
            audience:process.env.GOOGLE_CLIENT_ID,
        });
        const payload=ticket.getPayload();
        if (!payload?.email) {
            throw new Error("Google token did not include an email address");
        }
        return{
            googleId:payload.sub,
            email:payload.email,
            name:payload.name || payload.email.split("@")[0],
            picture:payload.picture || "",
        };
    }
    catch(error){
        throw new Error("Invalid Google token", { cause: error });
    }
};
export {googleClient, verifyGoogleToken};