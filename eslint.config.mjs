import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";
import noUnusedResult from "./eslint-rules/no-unused-result.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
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
  {
    files: ["src/**"],
    ignores: ["src/lib/db/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["kysely", "kysely/*", "pg", "pg/*"],
              message: "Only src/lib/db may use the driver. Import from @/lib/db.",
            },
          ],
        },
      ],
    },
  },
];

export default eslintConfig;
