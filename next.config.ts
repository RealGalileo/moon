import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // 项目用 CLAUDE.md 写给 AI 的说明，不让 next dev 生成 AGENTS.md。
  agentRules: false,
  // 开发模式默认会把 Server Action 的参数打进终端，其中就有用户的心事。
  logging: { serverFunctions: false },
  // 危机援助资源和标签词表在运行时读取，要一起打进函数包。
  outputFileTracingIncludes: {
    "/": ["./content/crisis-resources.csv", "./content/tags.md"],
    "/*": ["./content/crisis-resources.csv", "./content/tags.md"],
  },
};

export default nextConfig;
