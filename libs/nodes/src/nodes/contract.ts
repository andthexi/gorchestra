import { Guarantee, Schema as SchemaInstance, Validator } from '@gorchestra/schema'
import type { Schema, SchemaValue } from '@gorchestra/schema-language'
import { language } from '@gorchestra/schema-language'

import type { ReferenceResolver } from '../resolution/types.js'
import type { NodeReference, PinnedNodeReference } from '../types.js'
import type { ChildRequest, ContractDefinition, ContractDefinitionSchema, NodeContractDefinition } from './types.js'

export class NodeContract<
	Input extends Schema | undefined = Schema | undefined,
	Output extends Schema | undefined = Schema | undefined,
	Error extends Schema | undefined = Schema | undefined,
> {
	readonly #resolver: ReferenceResolver
	readonly input: Input
	readonly output: Output
	readonly error: Error

	private constructor(resolver: ReferenceResolver, definition: NodeContractDefinition) {
		this.#resolver = resolver
		this.input = definition.input as Input
		this.output = definition.output as Output
		this.error = definition.error as Error
	}

	static from<Definition extends NodeContractDefinition>(resolver: ReferenceResolver, definition: Definition) {
		return new NodeContract<
			ContractDefinitionSchema<Definition, 'input'>,
			ContractDefinitionSchema<Definition, 'output'>,
			ContractDefinitionSchema<Definition, 'error'>
		>(resolver, definition)
	}

	static restore(resolver: ReferenceResolver, definition: ContractDefinition) {
		const input = definition.input ? language.restore(definition.input) : undefined
		const output = definition.output ? language.restore(definition.output) : undefined
		const error = definition.error ? language.restore(definition.error) : undefined
		return new NodeContract(resolver, { input, output, error })
	}

	schema(): Schema<PinnedNodeReference> {
		const validator = new Validator<PinnedNodeReference, [], true>(
			() => async (value, ctx) => {
				const resolution = await this.#resolver.resolve(value as NodeReference)
				if (resolution.status === 'failure') {
					switch (resolution.error.code) {
						case 'validation':
							return ctx.invalid(resolution.error.errors.map(({ messages }) => ({ path: [], messages })))
						case 'acquisition':
							return ctx.invalid([{ path: [], messages: [resolution.error.message] }])
						case 'not-found':
							return ctx.invalid([
								{ path: [], messages: [`Node reference ${resolution.error.target} not found`] },
							])
						default:
							throw new Error('Invalid Node resolution error')
					}
				}

				return ctx.valid(resolution.reference)
			},
			true,
			Guarantee.none(),
		)
		return SchemaInstance.from({ type: 'node', validator, arguments: [] })
	}

	call(
		...args: Input extends Schema
			? [node: PinnedNodeReference, input: SchemaValue<Input>]
			: [node: PinnedNodeReference]
	): ChildRequest {
		const contract = {
			...(this.input ? { input: this.input.describe() } : {}),
			...(this.output ? { output: this.output.describe() } : {}),
			...(this.error ? { error: this.error.describe() } : {}),
		}
		return this.input === undefined ? { node: args[0], contract } : { node: args[0], contract, input: args[1] }
	}
}
