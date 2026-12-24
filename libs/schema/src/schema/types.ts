import type { Schema } from './index.js'

export type { CompiledSchema } from './index.js'
export type Infer<Instance> = Instance extends Schema<infer Value, unknown> ? Value : never
