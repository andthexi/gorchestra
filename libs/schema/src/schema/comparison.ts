import type { Schema } from './index.js'
import { schemaState } from './state.js'
import type { SchemaState } from './state.js'

function stateFor(schema: object): SchemaState {
	const state = schemaState.get(schema)
	if (state === undefined) throw new Error('Invalid Schema state')
	return state
}

function domainProved(
	required: Schema<unknown, unknown>,
	provided: Schema<unknown, unknown>,
	domain: readonly unknown[],
): boolean {
	for (const candidate of domain) {
		if (provided.validate(candidate).valid && !required.validate(candidate).valid) return false
	}
	return true
}

function requiredRulesProved(requirement: SchemaState, provision: SchemaState): boolean {
	return requirement.applications.every((requiredRule) => {
		const proof = requiredRule.definition.guarantee
		return (
			proof !== undefined &&
			provision.applications.some(
				(providedRule) =>
					providedRule.type === requiredRule.type &&
					providedRule.definition === requiredRule.definition &&
					Reflect.apply(proof, undefined, [requiredRule.arguments, providedRule.arguments]) === true,
			)
		)
	})
}

export function compareSchemas(required: Schema<unknown, unknown>, provided: Schema<unknown, unknown>): boolean {
	const active = new Map<object, Set<object>>()
	let remaining = 1024
	let unresolved = false
	const compare = (required: Schema<unknown, unknown>, provided: Schema<unknown, unknown>): boolean => {
		if (--remaining < 0 || active.get(required)?.has(provided)) {
			unresolved = true
			return false
		}
		const requirement = stateFor(required)
		const provision = stateFor(provided)
		if (provision.domain !== undefined) return domainProved(required, provided, provision.domain)
		const requiredBinding = requirement.comparison ?? requirement.binding
		const providedBinding = provision.comparison ?? provision.binding
		if (requiredBinding === undefined || providedBinding === undefined) return false
		const callback = requiredBinding.definition.guarantee
		if (callback === undefined) return false
		let pairs = active.get(required)
		if (pairs === undefined) {
			pairs = new Set()
			active.set(required, pairs)
		}
		pairs.add(provided)
		try {
			if (
				Reflect.apply(callback, undefined, [
					{ schema: required, type: requiredBinding.definition, arguments: requiredBinding.arguments },
					{ schema: provided, type: providedBinding.definition, arguments: providedBinding.arguments },
					compare,
				]) !== true
			)
				return false
			return requiredRulesProved(requirement, provision)
		} finally {
			pairs.delete(provided)
		}
	}
	const proved = compare(required, provided)
	return proved && !unresolved
}
