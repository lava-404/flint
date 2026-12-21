import { existsSync } from "node:fs";

if (existsSync("../../.env")) process.loadEnvFile("../../.env");

export default { rewrites: async () => [{ source: "/api/:path*", destination: `${process.env.API_URL || "http://localhost:4000"}/:path*` }] };
