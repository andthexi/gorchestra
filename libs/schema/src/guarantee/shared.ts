import type { CompiledTypeGuarantee, TypeGuarantee } from './index.js'

export function compileTypeGuarantee<Arguments extends readonly unknown[]>(
	guarantee: TypeGuarantee<Arguments> | undefined,
): CompiledTypeGuarantee<Arguments> {
	if (guarantee === undefined) return {}
	const definition = guarantee.definition
	switch (definition.kind) {
		case 'domain':
			return { domain: definition.domain }
		case 'compare':
			return { compare: definition.compare }
		default:
			throw new Error('Invalid Guarantee definition')
	}
}
