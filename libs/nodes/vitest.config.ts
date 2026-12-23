import { defineConfig } from 'vitest/config'

export default defineConfig({
	resolve: {
		extensions: ['.ts', '.tsx', '.mjs', '.js', '.mts', '.cts', '.json'],
		alias: [{ find: /^(\.\.?\/.*)\.js$/, replacement: '$1.ts' }],
	},
	envDir: false,
	test: {
		include: ['src/**/*.{test,spec}.ts'],
		includeSource: ['src/**/*.ts'],
		exclude: ['node_modules/**', 'dist/**', 'coverage/**'],
		pool: 'threads',
	},
})
