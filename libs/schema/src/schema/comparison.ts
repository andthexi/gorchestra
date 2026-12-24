import { runtimeRule } from '../rule/shared.js'
import type { Schema } from './index.js'
import { schemaStateForComparison } from './shared.js'
import type { SchemaState } from './state.js'

function stateFor(schema: object): SchemaState {
	return schemaStateForComparison(schema)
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
		const proof = runtimeRule(requiredRule.definition).guarantee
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
		const requiredComparison = requirement.comparison
		const providedComparison = provision.comparison
		const domain = providedComparison?.domain
		if (domain !== undefined && providedComparison !== undefined) {
			const candidates = Reflect.apply(domain, undefined, [providedComparison.arguments])
			return domainProved(required, provided, candidates)
		}
		if (
			requiredComparison === undefined ||
			providedComparison === undefined ||
			requiredComparison.compare === undefined
		)
			return false
		let pairs = active.get(required)
		if (pairs === undefined) {
			pairs = new Set()
			active.set(required, pairs)
		}
		pairs.add(provided)
		try {
			if (
				Reflect.apply(requiredComparison.compare, undefined, [
					{ schema: required, type: requiredComparison.definition, arguments: requiredComparison.arguments },
					{ schema: provided, type: providedComparison.definition, arguments: providedComparison.arguments },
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
