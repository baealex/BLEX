export async function captureErrors(run: () => Promise<unknown>): Promise<string[]> {
  const entries: string[] = [];
  const previous = console.error;
  console.error = (...values: unknown[]) => entries.push(values.join(' '));
  try {
    await run();
  } finally {
    console.error = previous;
  }
  return entries;
}
