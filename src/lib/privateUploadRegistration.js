// Use the SDK's existing CORS header. The backend uses it only to decide if a
// new registration can carry a deadline. It never supplies file authority.
export const PRIVATE_UPLOAD_EXPIRY_CLIENT = "unionground-private-upload-expiry/1";
