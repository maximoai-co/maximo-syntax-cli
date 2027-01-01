// Minimal types for picomatch (it ships none, and @types/picomatch is not a
// dependency). Covers the calls this code base makes.
declare module 'picomatch' {
  type Options = {
    dot?: boolean
    nocase?: boolean
    noglobstar?: boolean
    matchBase?: boolean
    basename?: boolean
    windows?: boolean
    [key: string]: unknown
  }
  type Matcher = (input: string) => boolean
  interface Picomatch {
    (glob: string | string[], options?: Options): Matcher
    isMatch(input: string, glob: string | string[], options?: Options): boolean
    makeRe(glob: string, options?: Options): RegExp
    scan(input: string, options?: Options): unknown
  }
  const picomatch: Picomatch
  export default picomatch
}
