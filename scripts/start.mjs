process.env.NODE_ENV = 'production'
const { start } = await import('../server/index.ts')
try {
  await start()
} catch (err) {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
}
