import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Self-host di VPS (Dockerfile + deploy/): build menghasilkan .next/standalone
  // berisi server.js + node_modules minimal. Pola sama dengan /opt/rachel.
  output: "standalone",
  images: {
    // Supabase dipertahankan sampai migrasi URL gambar selesai dan masa rollback lewat
    // (lihat docs/superpowers/plans/2026-12-18-vps-image-storage.md, Task 8).
    remotePatterns: [
      {
        protocol: "https",
        hostname: "pntnyljcwkjztwucjznw.supabase.co",
        port: "",
        pathname: "/**",
      },
    ]
  }
};

export default nextConfig;
