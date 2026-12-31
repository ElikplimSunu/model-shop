import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // the agentify-website skill's browser runtime, copied unchanged (Apache 2.0)
    "public/runtime/**", "public/draco/**",
    // the cursors on How it works, somebody else's work, kept as it came
    "lib/cursor-swarm.js",
    // local, gitignored: notes (with a clone of the challenge repo) and demo recordings
    "handoff/**",
    "demo/**",
  ]),
]);

export default eslintConfig;
