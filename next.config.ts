import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // 项目用 CLAUDE.md 写给 AI 的说明，不让 next dev 生成 AGENTS.md。
  agentRules: false,
};

export default nextConfig;
