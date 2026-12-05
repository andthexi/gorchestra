import { PipeError } from 'valleyed'

import type { NodeAST, LocalNodeAST, PreparedLocalNodeAST } from '../ast'
import { compileSchema, SchemaCompilationError, type CompiledContract } from '../contracts'
import type { JSONValue } from '../json'
import type { AnyNode } from '../node'
import type { ResolveResult } from './registry'

export function validateStructure(ast: NodeAST): PipeError | undefined {
	switch (ast.type) {
		case 'reference':
			return undefined
		case 'sequence': {
			const definitions = ast.definitions ?? {}
			const errors: PipeError[] = []
			const visited = new Set<string>()
			const active = new Set<string>()
			const visit = (name: string): boolean => {
				if (active.has(name)) return false
				if (visited.has(name)) return true
				active.add(name)
				const definition = definitions[name]
				if (definition?.type === 'sequence') {
					for (const step of definition.steps ?? [])
						if (Object.hasOwn(definitions, step.type) && !visit(step.type)) return false
				}
				active.delete(name)
				visited.add(name)
				return true
			}
			const validate = (sequence: Extract<NodeAST, { type: 'sequence' }>) => {
				const ids = new Set<string>()
				const errors: PipeError[] = []
				for (const [index, step] of (sequence.steps ?? []).entries()) {
					if (ids.has(step.id))
						errors.push(
							PipeError.wrap(
								'steps',
								PipeError.wrap(index, PipeError.root('Duplicate step ID', step.id, 'id')),
							),
						)
					ids.add(step.id)
					if (!Object.hasOwn(definitions, step.type))
						errors.push(
							PipeError.wrap(
								'steps',
								PipeError.wrap(index, PipeError.root('Definition not found', step.type, 'type')),
							),
						)
				}
				return errors
			}
			errors.push(...validate(ast))
			for (const [name, definition] of Object.entries(definitions)) {
				if (definition.type === 'sequence')
					errors.push(
						...validate(definition).map((error) =>
							PipeError.wrap('definitions', PipeError.wrap(name, error)),
						),
					)
				if (!visit(name)) {
					errors.push(
						PipeError.wrap(
							'definitions',
							PipeError.wrap(name, PipeError.root('Definition cycle', definition)),
						),
					)
					active.clear()
				}
			}
			return errors.length > 0 ? PipeError.rootFrom(errors) : undefined
		}
		default:
			throw new TypeError('Unsupported Node AST')
	}
}

export function compileSequences(parsed: Extract<NodeAST, { type: 'sequence' }>, errors: PipeError[]) {
	const contracts = new Map<object, { input: CompiledContract<JSONValue>; output: CompiledContract<JSONValue> }>()
	const compile = (sequence: Extract<NodeAST, { type: 'sequence' }>) => {
		const errors: PipeError[] = []
		const compileBoundary = (schema: Parameters<typeof compileSchema>[0], boundary: string) => {
			try {
				return compileSchema<JSONValue>(schema)
			} catch (cause) {
				if (!(cause instanceof SchemaCompilationError)) throw cause
				errors.push(PipeError.root(cause.message, schema, boundary))
				return undefined
			}
		}
		const input = compileBoundary(sequence.input === undefined ? {} : sequence.input, 'input')
		const output = compileBoundary(sequence.output, 'output')
		if (input && output) contracts.set(sequence, { input, output })
		return errors
	}
	errors.push(...compile(parsed))
	for (const [name, definition] of Object.entries(parsed.definitions ?? {})) {
		if (definition.type === 'sequence')
			errors.push(
				...compile(definition).map((error) => PipeError.wrap('definitions', PipeError.wrap(name, error))),
			)
	}
	return contracts
}

export async function captureImports(
	authored: Readonly<Record<string, LocalNodeAST>>,
	acquire: (reference: Extract<LocalNodeAST, { type: 'reference' }>) => Promise<PipeError | ResolveResult>,
	definitions: Record<string, PreparedLocalNodeAST>,
	imports: Record<string, AnyNode>,
	errors: PipeError[],
): Promise<Extract<ResolveResult, { status: 'failure' }> | undefined> {
	for (const [name, definition] of Object.entries(authored)) {
		switch (definition.type) {
			case 'reference': {
				const result = await acquire(definition)
				if (result instanceof PipeError)
					errors.push(PipeError.wrap('definitions', PipeError.wrap(name, result)))
				else if (result.status === 'failure') return result
				else {
					Object.defineProperty(definitions, name, { value: result.ast, enumerable: true })
					Object.defineProperty(imports, name, { value: result.node, enumerable: true })
				}
				break
			}
			case 'sequence':
				Object.defineProperty(definitions, name, { value: definition, enumerable: true })
				break
			default:
				throw new TypeError('Unsupported Node AST')
		}
	}
	return undefined
}
