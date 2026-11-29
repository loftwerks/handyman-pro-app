const { getDefaultConfig } = require("expo/metro-config");
const { withNativeWind } = require("nativewind/metro");
const http = require("http");

const config = getDefaultConfig(__dirname);

// DEV-ONLY: proxy /api/* to the local API server (port 3000).
// On-device testing (Expo Go via --tunnel) has exactly one public URL —
// the Metro tunnel — so the phone cannot reach the API server directly.
// The app calls the API through the tunnel origin, and Metro forwards
// those requests to localhost:3000. Same-origin from the phone's view,
// so no CORS is involved. Remove this if the API ever gets its own
// public URL; it never runs in a production build.
function apiProxy(req, res, next) {
  if (!req.url.startsWith("/api/")) return next();
  const proxyReq = http.request(
    {
      host: "127.0.0.1",
      port: 3000,
      path: req.url,
      method: req.method,
      headers: { ...req.headers, host: "127.0.0.1:3000" },
    },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode, proxyRes.headers);
      proxyRes.pipe(res);
    },
  );
  proxyReq.on("error", (err) => {
    res.writeHead(502, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: `API proxy error: ${err.message}` }));
  });
  req.pipe(proxyReq);
}

config.server = {
  ...(config.server || {}),
  enhanceMiddleware: (middleware) => (req, res, next) =>
    apiProxy(req, res, () => middleware(req, res, next)),
};

module.exports = withNativeWind(config, {
  input: "./global.css",
  // Force write CSS to file system instead of virtual modules
  // This fixes iOS styling issues in development mode
  forceWriteFileSystem: true,
});
