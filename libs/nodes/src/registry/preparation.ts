import { PipeError } from 'valleyed'

import type { NodeAST, LocalNodeAST, PreparedLocalNodeAST } from '../ast'
import { qualifyBinding } from '../binding'
import { compileSchema, SchemaCompilationError, type CompiledContract } from '../contracts'
import type { JSONValue } from '../json'
import { nodeDefinition, type AnyNode } from '../node'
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

export function compileSequences(
	parsed: Extract<NodeAST, { type: 'sequence' }>,
	imports: Readonly<Record<string, AnyNode>>,
	errors: PipeError[],
) {
	const contracts = new Map<
		object,
		{ input: CompiledContract<JSONValue> | undefined; output: CompiledContract<JSONValue> }
	>()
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
		const input = sequence.input === undefined ? undefined : compileBoundary(sequence.input, 'input')
		const output = compileBoundary(sequence.output, 'output')
		if (errors.length === 0 && output) contracts.set(sequence, { input, output })
		return errors
	}
	errors.push(...compile(parsed))
	for (const [name, definition] of Object.entries(parsed.definitions ?? {})) {
		if (definition.type === 'sequence')
			errors.push(
				...compile(definition).map((error) => PipeError.wrap('definitions', PipeError.wrap(name, error))),
			)
	}
	const inputCapability = (name: string) => {
		const definition = parsed.definitions?.[name]
		if (definition === undefined) throw new TypeError('Definition not found')
		switch (definition.type) {
			case 'reference': {
				const imported = imports[name]
				return imported === undefined ? undefined : nodeDefinition(imported)
			}
			case 'sequence':
				return contracts.get(definition)
			default:
				throw new TypeError('Unsupported Node AST')
		}
	}
	const qualify = (sequence: Extract<NodeAST, { type: 'sequence' }>) => {
		const failures: PipeError[] = []
		const visible = new Map<string, boolean | undefined>()
		for (const [index, step] of (sequence.steps ?? []).entries()) {
			const capability = inputCapability(step.type)
			const input = capability?.input
			if (capability !== undefined && Object.hasOwn(step, 'input') !== (input !== undefined))
				failures.push(
					PipeError.wrap(
						'steps',
						PipeError.wrap(
							index,
							PipeError.root(
								input === undefined ? 'Child forbids input Binding' : 'Child requires input Binding',
								step.input,
								'input',
							),
						),
					),
				)
			if (step.input !== undefined)
				failures.push(
					...qualifyBinding(step.input, sequence.input !== undefined, visible).map((error) =>
						PipeError.wrap('steps', PipeError.wrap(index, PipeError.wrap('input', error))),
					),
				)
			visible.set(step.id, capability === undefined ? undefined : input !== undefined)
		}
		failures.push(
			...qualifyBinding(sequence.returns, sequence.input !== undefined, visible).map((error) =>
				PipeError.wrap('returns', error),
			),
		)
		return failures
	}
	errors.push(...qualify(parsed))
	for (const [name, definition] of Object.entries(parsed.definitions ?? {})) {
		if (definition.type === 'sequence')
			errors.push(
				...qualify(definition).map((error) => PipeError.wrap('definitions', PipeError.wrap(name, error))),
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
