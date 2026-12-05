import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" }
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  serverExternalPackages: ["better-sqlite3", "mammoth", "unpdf", "pg", "@electric-sql/pglite", "read-excel-file", "unzipper", "nodemailer"],
  async headers() {
    // The website chat page (/embed) must be allowed inside other sites' pages; everything else may not be framed.
    return [
      { source: "/((?!embed).*)", headers: securityHeaders },
      { source: "/embed/:path*", headers: securityHeaders.filter(h => h.key !== "X-Frame-Options") }
    ];
  }
};

export default nextConfig;
