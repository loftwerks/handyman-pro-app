export const ENV = {
  // VITE_APP_ID is a legacy Manus value and is unset on Vercel. The
  // fallback matters: session tokens are signed with this appId, and an
  // empty one must never make verifySession reject our own tokens
  // (Dec 14, 2026 login bounce). "handypro" is a stable non-empty id.
  appId: process.env.VITE_APP_ID || "handypro",
  cookieSecret: process.env.JWT_SECRET ?? "",
  databaseUrl: process.env.DATABASE_URL ?? "",
  oAuthServerUrl: process.env.OAUTH_SERVER_URL ?? "",
  ownerOpenId: process.env.OWNER_OPEN_ID ?? "",
  isProduction: process.env.NODE_ENV === "production",
  forgeApiUrl: process.env.BUILT_IN_FORGE_API_URL ?? "",
  forgeApiKey: process.env.BUILT_IN_FORGE_API_KEY ?? "",
};
