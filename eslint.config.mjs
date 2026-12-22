import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";
import noUnusedResult from "./eslint-rules/no-unused-result.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const DRIVER = {
  group: ["kysely", "kysely/*", "pg", "pg/*"],
  message: "Only src/lib/db may use the driver. Import from @/lib/db.",
};
const DATABASE = {
  group: ["@/lib/db", "@/lib/db/*", "**/lib/db", "**/lib/db/*"],
  message: "Only src/lib/services may use the database. Call a service.",
};
const SUPABASE = {
  group: ["@supabase/*", "@/lib/supabase", "@/lib/supabase-server", "**/lib/supabase", "**/lib/supabase-server"],
  message: "Supabase is used for sign-in only, in the files listed in eslint.config.mjs.",
};
const SIGN_IN_FILES = [
  "src/middleware.ts",
  "src/lib/supabase.ts",
  "src/lib/supabase-server.ts",
  "src/lib/session/**",
  "src/app/auth/callback/route.ts",
  "src/app/login/LoginClient.tsx",
  "src/components/NavClient.tsx",
];

const restrictImports = (files, ignores, patterns) => ({
  files,
  ignores,
  rules: { "no-restricted-imports": ["error", { patterns }] },
});

const eslintConfig = [
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    ignores: [
      "node_modules/**",
      ".next/**",
      "out/**",
      "build/**",
      "next-env.d.ts",
      ".claude/**",
      "playwright-report/**",
      "test-results/**",
    ],
  },
  // Typed rules: a promise or a service/action result must not be dropped.
  {
    files: ["src/**/*.{ts,tsx}"],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: __dirname },
    },
    plugins: { local: { rules: { "no-unused-result": noUnusedResult } } },
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
      "local/no-unused-result": "error",
    },
  },
  // Who may import what. Tests may set up the database directly.
  restrictImports(["src/**"], [], [DRIVER, DATABASE, SUPABASE]),
  restrictImports(["src/lib/db/**"], [], [SUPABASE]),
  restrictImports(["src/lib/services/**", "src/**/*.test.{ts,tsx}"], ["src/lib/db/**"], [DRIVER, SUPABASE]),
  restrictImports(SIGN_IN_FILES, [], [DRIVER, DATABASE]),
];

export default eslintConfig;
