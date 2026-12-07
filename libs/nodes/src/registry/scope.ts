import type { NodeAST, PreparedLocalNodeAST } from '../ast'
import { bindingFromAST } from '../binding'
import type { CompiledContract } from '../contracts'
import type { JSONValue } from '../json'
import { sequenceNode, type AnyNode } from '../node'

export class Scope {
	readonly #definitions: Readonly<Record<string, PreparedLocalNodeAST>>
	readonly #imports: Readonly<Record<string, AnyNode>>
	readonly #contracts: ReadonlyMap<
		object,
		{ input: CompiledContract<JSONValue> | undefined; output: CompiledContract<JSONValue> }
	>

	constructor(
		definitions: Record<string, PreparedLocalNodeAST>,
		imports: Record<string, AnyNode>,
		contracts: ReadonlyMap<
			object,
			{ input: CompiledContract<JSONValue> | undefined; output: CompiledContract<JSONValue> }
		>,
	) {
		this.#definitions = Object.freeze({ ...definitions })
		this.#imports = Object.freeze({ ...imports })
		this.#contracts = new Map(contracts)
	}

	has(name: string): boolean {
		return Object.hasOwn(this.#definitions, name)
	}

	get(name: string): AnyNode {
		if (!this.has(name)) throw new TypeError('Definition not found')
		const definition = this.#definitions[name]!
		switch (definition.type) {
			case 'reference':
				return this.#imports[name]!
			case 'sequence':
				return this.build(definition)
			default:
				throw new TypeError('Unsupported Node AST')
		}
	}

	build(sequence: Extract<NodeAST, { type: 'sequence' }>): AnyNode {
		const contracts = this.#contracts.get(sequence)
		if (!contracts) throw new TypeError('Sequence contracts not established')
		return sequenceNode(
			contracts.input,
			contracts.output,
			(sequence.steps ?? []).map((step, index) => ({
				id: step.id,
				node: this.get(step.type),
				...(step.input === undefined
					? {}
					: {
							input: bindingFromAST(step.input),
							bindingVisibility: {
								input: contracts.input !== undefined,
								steps: (sequence.steps ?? []).slice(0, index).map((prior) => prior.id),
							},
						}),
			})),
			bindingFromAST(sequence.returns),
		)
	}
}
