import type { Schema } from '../schema/index.js'

export type GuaranteeView<Arguments extends readonly unknown[] = readonly unknown[]> = {
	readonly schema: Schema<unknown, unknown>
	readonly type: object
	readonly arguments: Arguments
}
export type SchemaComparison = (required: Schema<unknown, unknown>, provided: Schema<unknown, unknown>) => boolean
export type DomainDefinition<Arguments extends readonly unknown[]> = {
	readonly kind: 'domain'
	readonly domain: (arguments_: Arguments) => readonly unknown[]
}
export type CompareDefinition<Parameters extends readonly unknown[]> = {
	readonly kind: 'compare'
	readonly compare: (...parameters: Parameters) => boolean
}
export type Definition = { readonly kind: 'domain' | 'compare' }
export type TypeComparisonParameters<Arguments extends readonly unknown[]> = [
	required: GuaranteeView<Readonly<Arguments>>,
	provided: GuaranteeView,
	compare: SchemaComparison,
]
export type TypeGuarantee<Arguments extends readonly unknown[]> = Guarantee<
	DomainDefinition<Arguments> | CompareDefinition<TypeComparisonParameters<Arguments>>
>
export type CompiledTypeGuarantee<Arguments extends readonly unknown[]> = {
	readonly domain?: (arguments_: Arguments) => readonly unknown[]
	readonly compare?: (...parameters: TypeComparisonParameters<Arguments>) => boolean
}
export class Guarantee<Variant extends Definition = Definition> {
	readonly definition: Variant
	protected constructor(definition: Variant) {
		this.definition = definition
	}
	static domain<Arguments extends readonly unknown[]>(
		domain: (arguments_: Arguments) => readonly unknown[],
	): Guarantee<DomainDefinition<Arguments>> {
		return new Guarantee<DomainDefinition<Arguments>>({ kind: 'domain', domain })
	}
	static compare<Parameters extends readonly unknown[]>(
		compare: (...parameters: Parameters) => boolean,
	): Guarantee<CompareDefinition<Parameters>> {
		return new Guarantee<CompareDefinition<Parameters>>({ kind: 'compare', compare })
	}
}
