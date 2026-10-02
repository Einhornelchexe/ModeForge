// Type declarations for the post-build SEO check (check-seo-build.mjs).

export interface SeoPageText {
  file: string;
  lang: string;
  textChars: number;
}

export interface SeoBuildResult {
  ok: boolean;
  failures: string[];
  pages: SeoPageText[];
}

export function checkSeoBuild(dir?: string): SeoBuildResult;
