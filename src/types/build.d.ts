/** Build-time constants inlined by scripts/build.ts. */
declare const MACRO: Readonly<{
  VERSION: string;
  DISPLAY_VERSION: string;
  BUILD_TIME: string;
  PACKAGE_URL: string;
  NATIVE_PACKAGE_URL: string;
  ISSUES_EXPLAINER: string;
  FEEDBACK_CHANNEL: string;
}>;

declare module "*.md" {
  const text: string;
  export default text;
}
