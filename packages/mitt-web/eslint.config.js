import tseslint from "typescript-eslint";

export default [{ ignores: [".next/**", ".next-dev/**", "next-env.d.ts"] }, ...tseslint.configs.recommended];
