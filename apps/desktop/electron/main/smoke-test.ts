export function isSmokeTestMode(args: readonly string[]): boolean {
  return args.includes('--smoke-test')
}
